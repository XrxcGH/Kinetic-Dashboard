// The Wheel vectors widget's pure part: which topics hold the commanded and the
// measured wheel values, each wheel's vector, the chassis resultant, the scaling rules, and the reversed-wheel hint.
//   Topics: the KineticDrive leaves by ROLE: role wheelPower = commanded, role wheelVelocity =
//   measured, one topic per meta.wheel in one meta.group, read with mecanumTopics.ts's helpers (the Mecanum card's
//   rules, imported read-only).  Only when neither role is published does the widget read the hardware monitor's
//   HW/<motor>/power and HW/<motor>/velocity topics, matched by motor name, the same fallback the Mecanum card uses.
//   Drive type: four wheels are a mecanum drive unless the robot code declares another type (declaredDriveType).
//   Mode: a robot that sends wheel powers but no wheel speed gets the power mode (vectorMode): the commanded power
//   alone, labeled as such, until a measured value arrives.
//   Frame: robot-relative, x forward, y to the left, turn counterclockwise positive (the KineticDrive chassis frame).
// Pure: runtime imports are relative and .ts-suffixed, so node tests can load this file; WheelVectorsWidget.tsx imports it.
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol.ts';
import { builtInWheelTopics, declaredDriveType, hwSides, hwWheelTopics, mecanumRoleTopics, WHEELS, type Wheel, type WheelSource } from './mecanumTopics.ts';
import { fixed } from '../../lib/num.ts';

type TopicMap = Record<string, TopicInfo>;

/** A tank drive's two sides (meta.wheel l and r). */
export type Side = 'l' | 'r';
export const SIDES: readonly Side[] = ['l', 'r'];
/** One wheel of either drive. */
export type WheelId = Wheel | Side;
/** 'tank' = one value per side; 'fourTank' = a tank drive that sends four wheels. */
export type DriveKind = 'mecanum' | 'xDrive' | 'tank' | 'fourTank' | 'swerve';
export type WheelValues = Partial<Record<WheelId, number>>;

/** The wheels a drive of each kind has, in drawing order. */
export function wheelsOf(kind: DriveKind): readonly WheelId[] {
  return kind === 'tank' ? SIDES : WHEELS;
}

const NAMES: Record<WheelId, string> = {
  fl: 'front left',
  fr: 'front right',
  bl: 'back left',
  br: 'back right',
  l: 'left side',
  r: 'right side',
};

/** "front left", "left side", ... (lower case, for use inside a sentence). */
export function wheelName(id: WheelId): string {
  return NAMES[id];
}

// ------------------------------------------------------------------------------------------------ topics

export interface WheelVectorTopics {
  kind: DriveKind;
  /** 'role' = the KineticDrive leaves; 'monitor' = the hardware monitor's HW/ topics. */
  via: 'role' | 'monitor';
  /** The drive group the topics came from (meta.group), when they have one. */
  group: string | undefined;
  /** Role wheelPower (or HW/<motor>/power): what the code asks each wheel for, -1..1. */
  commanded: Partial<Record<WheelId, string>>;
  /** Role wheelVelocity (or HW/<motor>/velocity): what each wheel really does, in its units. */
  measured: Partial<Record<WheelId, string>>;
}

function sameGroup(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

/** Only the topics in one drive group (undefined = the topics with no group), so both roles come from one drive. */
function inGroup(topics: TopicMap, group: string | undefined): TopicMap {
  const out: TopicMap = {};
  for (const name in topics) {
    const g = roleMetaOf(topics[name]).group;
    const ungrouped = !(typeof g === 'string' && g.trim());
    if (group === undefined ? ungrouped : sameGroup(g, group)) out[name] = topics[name];
  }
  return out;
}

type RoleFound = NonNullable<ReturnType<typeof mecanumRoleTopics>>;

/** The kind of a drive with four wheel topics. */
function fourWheelKind(topics: TopicMap, ids: Partial<Record<WheelId, string>>): DriveKind {
  const type = declaredDriveType(topics, Object.values(ids));
  return type === 'tank' ? 'fourTank' : (type ?? 'mecanum');
}

function roleWheels(topics: TopicMap, found: RoleFound): { kind: DriveKind; ids: Partial<Record<WheelId, string>> } {
  return found.kind === 'mecanum' ? { kind: fourWheelKind(topics, found.topics), ids: { ...found.topics } } : { kind: 'tank', ids: { l: found.left, r: found.right } };
}

/**
 * The drive's commanded and measured wheel topics.  By role first: the commanded drive (wheelPower) as the Mecanum card
 * finds it, then the measured one (wheelVelocity) from the same group and kind (any group only when that group sends
 * none); a robot that sends only one of the two roles gets the other side empty.  With neither role, the hardware
 * monitor's topics for the four mecanum wheels, or for a left and right pair (hwSides) (`hwNames` are the published HW/ names, `hwGroups` maps each motor to
 * its published properties); only topics the robot publishes are kept.  null = nothing found either way.
 */
export function wheelVectorTopics(
  topics: TopicMap,
  hwNames: readonly string[] = [],
  hwGroups: ReadonlyMap<string, readonly string[]> = new Map(),
): WheelVectorTopics | null {
  const cmd = mecanumRoleTopics(topics, 'power');
  if (cmd) {
    const c = roleWheels(topics, cmd);
    const want = cmd.kind;
    const sameDrive = mecanumRoleTopics(inGroup(topics, cmd.group), 'velocity');
    const anyDrive = mecanumRoleTopics(topics, 'velocity');
    const meas = sameDrive?.kind === want ? sameDrive : anyDrive?.kind === want ? anyDrive : null;
    return { kind: c.kind, via: 'role', group: cmd.group, commanded: c.ids, measured: meas ? roleWheels(topics, meas).ids : {} };
  }
  const vel = mecanumRoleTopics(topics, 'velocity');
  if (vel) {
    const m = roleWheels(topics, vel);
    return { kind: m.kind, via: 'role', group: vel.group, commanded: {}, measured: m.ids };
  }
  const fromHw = (source: WheelSource): Partial<Record<WheelId, string>> => {
    const t = hwWheelTopics(builtInWheelTopics(source), source, hwNames, hwGroups);
    const out: Partial<Record<WheelId, string>> = {};
    for (const w of WHEELS) if (hwNames.includes(t[w])) out[w] = t[w];
    return out;
  };
  const commanded = fromHw('power');
  const measured = fromHw('velocity');
  if (!Object.keys(commanded).length && !Object.keys(measured).length) {
    const sides = hwSides(hwGroups);
    if (!sides) return null;
    const pair = (source: WheelSource): Partial<Record<WheelId, string>> => {
      const out: Partial<Record<WheelId, string>> = {};
      for (const [id, dev] of [['l', sides.left], ['r', sides.right]] as const) if (hwGroups.get(dev)?.includes(source)) out[id] = `HW/${dev}/${source}`;
      return out;
    };
    return { kind: 'tank', via: 'monitor', group: undefined, commanded: pair('power'), measured: pair('velocity') };
  }
  return { kind: fourWheelKind(topics, { ...measured, ...commanded }), via: 'monitor', group: undefined, commanded, measured };
}

// ------------------------------------------------------------------------------------------------ mode

/**
 * What the card draws.  'speed': commanded power against measured speed (the robot sends wheel speeds).  'power':
 * commanded power alone, for a robot that sends each wheel's power (role wheelPower, or the hardware monitor's power)
 * but no wheel speed.
 */
export type VectorMode = 'speed' | 'power';

/**
 * The card's mode.  'speed' as soon as any measured wheel value arrives (so a robot that starts sending speeds switches
 * back at once), and whenever no commanded topic was found (the speed card's empty states then apply).  Otherwise
 * 'power': commanded topics, and no measured topic or none with a value yet.
 */
export function vectorMode(found: WheelVectorTopics | null, hasMeasuredValue: boolean): VectorMode {
  if (!found || hasMeasuredValue) return 'speed';
  return Object.values(found.commanded).some((t) => !!t) ? 'power' : 'speed';
}

/** The note of the power mode: why there is no measured arrow... */
export const POWER_ONLY_NOTE = 'Commanded power only: the robot sends no wheel speed.';
/** ...and how to get one (shown after the note when the card has room, and as its tooltip otherwise). */
export const POWER_ONLY_ADVICE = 'Send the wheel velocities too, to see what each wheel really does.';

// ------------------------------------------------------------------------------------------------ vectors

export interface Vec {
  /** Robot forward. */
  x: number;
  /** Robot left. */
  y: number;
}

const S = Math.SQRT1_2;

/**
 * The direction a mecanum wheel pushes the robot at positive power (rollers at 45 degrees, the usual X pattern seen from
 * above): front left and back right push forward and to the right, front right and back left forward and to the left.
 * These are the same signs as the resultant below (front left adds forward and takes away left).
 */
export const MECANUM_FORCE: Record<Wheel, Vec> = {
  fl: { x: S, y: -S },
  fr: { x: S, y: S },
  bl: { x: S, y: S },
  br: { x: S, y: -S },
};

/** The note of a swerve drive: its arrows are not directions on the field or the robot. */
export const SWERVE_NOTE = 'Each arrow is along its wheel: the robot does not send the module angles.';

/**
 * One wheel's vector: its force direction times its value.  An X-drive's wheels push as a mecanum drive's do, a tank
 * wheel or side pushes straight ahead, and a swerve wheel's value is drawn along the wheel (its angle is not known).
 */
export function wheelVector(kind: DriveKind, id: WheelId, value: number): Vec {
  if ((kind !== 'mecanum' && kind !== 'xDrive') || id === 'l' || id === 'r') return { x: value, y: 0 };
  const f = MECANUM_FORCE[id as Wheel];
  return { x: f.x * value, y: f.y * value };
}

/**
 * The chassis resultant from the wheels, in the wheels' own units (power for commanded, scaled velocity for measured):
 * vx forward, vy to the left, omega counterclockwise.  No track width is known here, so omega is the wheels' turning
 * share in the same units, not radians per second.  Mecanum (standard inverse of the 45 degree roller kinematics):
 *   vx = (fl + fr + bl + br) / 4,  vy = (-fl + fr + bl - br) / 4,  omega = (-fl + fr - bl + br) / 4.
 * An X-drive uses the same sums.
 * Tank: vx = (l + r) / 2, vy = 0, omega = (r - l) / 2, with each side the mean of its wheels.
 * null while any wheel's value is missing, and always for a swerve drive (it needs the module angles).
 */
export function chassisResultant(kind: DriveKind, v: WheelValues): { vx: number; vy: number; omega: number } | null {
  const ok = (id: WheelId) => typeof v[id] === 'number' && Number.isFinite(v[id]);
  if (kind === 'swerve' || !wheelsOf(kind).every(ok)) return null;
  if (kind === 'tank') {
    const l = v.l!;
    const r = v.r!;
    return { vx: (l + r) / 2, vy: 0, omega: (r - l) / 2 };
  }
  const { fl, fr, bl, br } = v as Record<Wheel, number>;
  return { vx: (fl + fr + bl + br) / 4, vy: kind === 'fourTank' ? 0 : (-fl + fr + bl - br) / 4, omega: (-fl + fr - bl + br) / 4 };
}

// ------------------------------------------------------------------------------------------------ scaling

/**
 * Scaling.  Commanded values are motor powers, drawn against -1..1 (clamped).  Measured velocities are drawn against a
 * full-length value chosen by this rule:
 *   1. the units' max: when every measured topic states a positive meta.max, the largest of them;
 *   2. otherwise the largest speed seen: the largest |velocity| of any wheel since the widget started reading these
 *      topics (it only grows, so a wheel that slows down draws shorter instead of the picture rescaling every frame).
 * Until any wheel has moved (largest seen 0), the measured arrows have no length.
 */
export function velocityScale(metaMax: readonly (number | undefined)[], largestSeen: number): { scale: number; rule: 'unitsMax' | 'largestSeen' } {
  const maxes = metaMax.filter((m): m is number => typeof m === 'number' && Number.isFinite(m) && m > 0);
  if (metaMax.length > 0 && maxes.length === metaMax.length) return { scale: Math.max(...maxes), rule: 'unitsMax' };
  return { scale: Number.isFinite(largestSeen) && largestSeen > 0 ? largestSeen : 0, rule: 'largestSeen' };
}

/** The new largest speed seen: the old one or any wheel's |value|, whichever is larger. */
export function growLargest(prev: number, values: WheelValues): number {
  let out = Number.isFinite(prev) && prev > 0 ? prev : 0;
  for (const v of Object.values(values)) if (typeof v === 'number' && Number.isFinite(v)) out = Math.max(out, Math.abs(v));
  return out;
}

/** Each value divided by `scale` and clamped to -1..1 (scale 0: every value 0; missing values stay missing). */
export function scaleValues(values: WheelValues, scale: number): WheelValues {
  const out: WheelValues = {};
  for (const [id, v] of Object.entries(values) as [WheelId, number | undefined][]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[id] = scale > 0 ? Math.max(-1, Math.min(1, v / scale)) : 0;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ hint

/** A wheel is judged only while its command is at least this power (smaller commands may not overcome friction). */
export const COMMAND_MIN = 0.15;
/** ...and its measured velocity is at least this share of full length (noise and a stopped wheel never count). */
export const MEASURED_MIN = 0.1;
/** How long (ms) a wheel must keep turning against its command before the hint shows (a command that just reversed
 * takes a moment to reverse the wheel). */
export const HINT_HOLD_MS = 400;

/** The wheels whose measured velocity (scaled, -1..1) turns against their command (power). */
export function reversedWheels(kind: DriveKind, commanded: WheelValues, measuredScaled: WheelValues): WheelId[] {
  const out: WheelId[] = [];
  for (const id of wheelsOf(kind)) {
    const c = commanded[id];
    const m = measuredScaled[id];
    if (typeof c !== 'number' || typeof m !== 'number' || !Number.isFinite(c) || !Number.isFinite(m)) continue;
    if (Math.abs(c) >= COMMAND_MIN && Math.abs(m) >= MEASURED_MIN && Math.sign(c) !== Math.sign(m)) out.push(id);
  }
  return out;
}

/**
 * Hold the hint: `since` maps each wheel to when it started turning against its command; returns the new map, the
 * wheels that have done so for at least `holdMs` (a wheel that agrees again leaves the map at once), and `dueIn`, the
 * ms until the next held wheel reaches `holdMs` (null when none is waiting), so the widget can redraw then even when
 * the values stop changing.
 */
export function sustain(
  since: ReadonlyMap<WheelId, number>,
  flagged: readonly WheelId[],
  now: number,
  holdMs = HINT_HOLD_MS,
): { since: Map<WheelId, number>; shown: WheelId[]; dueIn: number | null } {
  const next = new Map<WheelId, number>();
  const shown: WheelId[] = [];
  let dueIn: number | null = null;
  for (const id of flagged) {
    const t = since.get(id) ?? now;
    next.set(id, t);
    const wait = holdMs - (now - t);
    if (wait <= 0) shown.push(id);
    else dueIn = dueIn == null ? wait : Math.min(dueIn, wait);
  }
  return { since: next, shown, dueIn };
}

function listText(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' and ');
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The hint for wheels turning against their commands (a risk to check, never a verdict), or '' for none. */
export function reversedHint(ids: readonly WheelId[]): string {
  if (!ids.length) return '';
  const names = capital(listText(ids.map(wheelName)));
  return ids.length === 1 ? `${names} turns against its command: risk of a reversed motor.` : `${names} turn against their commands: risk of a reversed motor.`;
}

/** What to check, shown after the hint when the card has room (and as its tooltip otherwise). */
export function reversedAdvice(count: number): string {
  return count === 1 ? "Check that motor's and its encoder's direction." : "Check those motors' and their encoders' directions.";
}

/**
 * The note naming the wheels whose topics are missing ('' for none): the whole commanded or measured side, or up to
 * three wheel topics by name ("Some wheels are not sent: front left power, back right velocity, and more.").
 */
export function missingNote(kind: DriveKind, missingCmd: readonly WheelId[], missingMeas: readonly WheelId[]): string {
  const all = wheelsOf(kind).length;
  if (!missingCmd.length && !missingMeas.length) return '';
  if (missingMeas.length === all && !missingCmd.length) return 'No measured velocity: the robot sends no wheel velocities.';
  if (missingCmd.length === all && !missingMeas.length) return 'No commanded power: the robot sends no wheel powers.';
  const items = [...missingCmd.map((w) => `${wheelName(w)} power`), ...missingMeas.map((w) => `${wheelName(w)} velocity`)];
  const named = items.length > 3 ? `${items.slice(0, 3).join(', ')}, and more` : listText(items);
  return `Some wheels are not sent: ${named}.`;
}

/** The resultant in words for screen readers: "forward 0.50, left 0.00, turning left 0.10". */
export function resultantText(r: { vx: number; vy: number; omega: number } | null, digits = 2): string {
  if (!r) return 'not known';
  return `forward ${fixed(r.vx, digits)}, left ${fixed(r.vy, digits)}, turning left ${fixed(r.omega, digits)}`;
}
