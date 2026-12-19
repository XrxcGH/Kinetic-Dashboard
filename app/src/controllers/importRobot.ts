// Labels declared by the robot with Kinetic.controls (CONTROLLERS-SPEC sections 3.4 and 6.2): find the controlMap
// topics, turn a ControlMapValue into bindings, match a map to the running OpMode, build the merged view the page shows
// (user > robot > guesses), and "Copy robot labels into this profile".  Pure: node --test loads it.
import type { ControlMapValue, TopicInfo } from '@shared/protocol';
import type { Binding, ControlMap } from './types';
import { GAMEPAD_TOPICS } from '../../shared/protocol.ts';
import { bindingKey } from './controlIds.ts';
import { ACTION_MAX, ALL_TELEOPS, NOTE_MAX, newId, normalizeBinding } from './bindingsModel.ts';

export const CONTROL_MAP_ROLE = 'controlMap';

/** Topics with role controlMap, falling back to the Kinetic/Controls/ name prefix; sorted by name. */
export function controlMapTopics(topics: Readonly<Record<string, Pick<TopicInfo, 'meta'>>>): string[] {
  return Object.keys(topics)
    .filter((n) => topics[n]?.meta?.role === CONTROL_MAP_ROLE || n.startsWith(GAMEPAD_TOPICS.controlsPrefix))
    .sort();
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A topic value (an object, or its JSON text) as a ControlMapValue; null when it is not one. */
export function parseControlMapValue(v: unknown): ControlMapValue | null {
  let raw = v;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isObj(raw) || raw.v !== 1 || typeof raw.name !== 'string' || !Array.isArray(raw.bindings)) return null;
  const bindings: ControlMapValue['bindings'] = [];
  for (const b of raw.bindings) {
    if (!isObj(b) || (b.pad !== 1 && b.pad !== 2) || typeof b.control !== 'string' || typeof b.action !== 'string') continue;
    bindings.push({
      pad: b.pad,
      control: b.control,
      ...(Array.isArray(b.with) ? { with: b.with.filter((w): w is string => typeof w === 'string') } : {}),
      action: b.action.slice(0, ACTION_MAX),
      mode: (['press', 'hold', 'toggle', 'axis', 'other'] as const).includes(b.mode as never) ? (b.mode as ControlMapValue['bindings'][number]['mode']) : 'press',
      ...(b.initOnly === true ? { initOnly: true } : {}),
      ...(typeof b.note === 'string' && b.note ? { note: b.note.slice(0, NOTE_MAX) } : {}),
    });
  }
  return { v: 1, name: raw.name, ...(typeof raw.opMode === 'string' && raw.opMode ? { opMode: raw.opMode } : {}), bindings };
}

export interface RobotMap {
  topic: string;
  value: ControlMapValue;
}

/** Every valid control map the robot publishes. */
export function robotMaps(topics: Readonly<Record<string, Pick<TopicInfo, 'meta'>>>, values: Readonly<Record<string, unknown>>): RobotMap[] {
  const out: RobotMap[] = [];
  for (const topic of controlMapTopics(topics)) {
    const value = parseControlMapValue(values[topic]);
    if (value) out.push({ topic, value });
  }
  return out;
}

/** The robot's bindings as source robot, confirmed, with stable ids (topic + index) and ref.topic. */
export function robotBindings(m: RobotMap): Binding[] {
  const out: Binding[] = [];
  m.value.bindings.forEach((b, i) => {
    const n = normalizeBinding({ ...b, id: `robot:${m.topic}#${i}`, source: 'robot', confirmed: true }, b.pad);
    if (n) out.push({ ...n, ref: { topic: m.topic } });
  });
  return out;
}

/** The name Kinetic.controls() publishes (KineticControls.DEFAULT_NAME): labels for every OpMode without a map of its own. */
export const ROBOT_DEFAULT_MAP = 'Default';

/**
 * The map for the running OpMode: by opMode (a map without one is for the OpMode of its name), then by name, then the
 * robot's map for every OpMode (Kinetic.controls(), "Default", or one named "All TeleOps"), also when no OpMode runs.
 */
export function matchRobotMap(maps: readonly RobotMap[], opMode: string | null | undefined, mapName?: string | null): RobotMap | null {
  if (opMode) {
    const byOp = maps.find((m) => (m.value.opMode ?? m.value.name) === opMode);
    if (byOp) return byOp;
  }
  const name = mapName ?? opMode;
  if (name) {
    const byName = maps.find((m) => m.value.name === name);
    if (byName) return byName;
  }
  const everyOpMode = (m: RobotMap) => [ROBOT_DEFAULT_MAP, ALL_TELEOPS].includes(m.value.opMode ?? m.value.name);
  return maps.find(everyOpMode) ?? null;
}

/** The OpMode a robot map is for (a map without opMode is for the OpMode of its name). */
const mapOpMode = (m: RobotMap) => m.value.opMode ?? m.value.name;

/** The OpModes the robot labels, each once, without its map for every OpMode. */
export function robotLabeledOpModes(maps: readonly RobotMap[]): string[] {
  return [...new Set(maps.map(mapOpMode).filter((n) => n !== ROBOT_DEFAULT_MAP && n !== ALL_TELEOPS))];
}

export interface RobotFallback {
  opMode: string;
  /** last: the last OpMode run on this robot; first: the first TeleOp (Driver Station order) the robot labels. */
  why: 'last' | 'first';
}

/**
 * No OpMode running and no robot map for every OpMode: the OpMode whose labels the page shows, so it does not open on
 * an empty map.  The last one run on this robot, else the first TeleOp (in Driver Station order) the robot labels.
 * null when the robot sends a map for every OpMode (it shows that one) or labels none of these.
 */
export function fallbackRobotOpMode(maps: readonly RobotMap[], lastRun: string | null | undefined, teleOps: readonly string[]): RobotFallback | null {
  if (!maps.length || matchRobotMap(maps, null)) return null;
  const labeled = new Set(robotLabeledOpModes(maps));
  if (lastRun && labeled.has(lastRun)) return { opMode: lastRun, why: 'last' };
  const first = teleOps.find((n) => labeled.has(n));
  return first ? { opMode: first, why: 'first' } : null;
}

export interface ViewRow {
  binding: Binding;
  /** map = saved in the profile; robot = declared by the robot right now ("From robot"). */
  origin: 'map' | 'robot';
}

/**
 * The merged view (section 3.4): the map's confirmed bindings; then the robot's, where the map has no confirmed binding
 * with the same pad, control, and modifiers; then unconfirmed guesses where neither has one.
 */
export function mergedView(map: ControlMap | null | undefined, robot: readonly Binding[]): ViewRow[] {
  const own = map ? [...map.pads[1].bindings, ...map.pads[2].bindings] : [];
  const confirmed = own.filter((b) => b.confirmed);
  const taken = new Set(confirmed.map(bindingKey));
  const fromRobot = robot.filter((b) => !taken.has(bindingKey(b)));
  for (const b of fromRobot) taken.add(bindingKey(b));
  const guesses = own.filter((b) => !b.confirmed && !taken.has(bindingKey(b)));
  return [
    ...confirmed.map((binding) => ({ binding, origin: 'map' as const })),
    ...fromRobot.map((binding) => ({ binding, origin: 'robot' as const })),
    ...guesses.map((binding) => ({ binding, origin: 'map' as const })),
  ];
}

/** "Copy robot labels into this profile": robot bindings the map does not already have become source robot entries. */
export function copyRobotLabels(map: ControlMap, robot: readonly Binding[], now: number): { map: ControlMap; added: number } {
  const taken = new Set([...map.pads[1].bindings, ...map.pads[2].bindings].filter((b) => b.confirmed).map(bindingKey));
  const pads = { 1: { ...map.pads[1], bindings: map.pads[1].bindings.slice() }, 2: { ...map.pads[2], bindings: map.pads[2].bindings.slice() } };
  let added = 0;
  for (const b of robot) {
    const k = bindingKey(b);
    if (taken.has(k)) continue;
    taken.add(k);
    // an unconfirmed guess for the same slot gives way to the robot's label
    pads[b.pad].bindings = pads[b.pad].bindings.filter((x) => x.confirmed || bindingKey(x) !== k);
    pads[b.pad].bindings.push({ ...b, id: newId('b'), source: 'robot', confirmed: true });
    added++;
  }
  return added ? { map: { ...map, pads, updated: now }, added } : { map, added };
}
