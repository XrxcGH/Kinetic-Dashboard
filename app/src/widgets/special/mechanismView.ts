// Mechanism view widget, the pure part: which mechanisms a card shows, and what each one reads.  MechanismViewWidget.tsx
// draws them and holds the React state; the other pure parts are mechanismDrawing.ts (shapes), mechanismTree.ts (a
// KineticMechanismView tree), mechanismStatus.ts, mechanismStats.ts (error statistics), mechanismCells.ts (the card's
// layout), and mechanismJava.ts ("Copy as Java").
//
// Three sources, all read from ordinary topics (so a replayed recording draws the same way):
//   group  a mechanism the robot sends with Kinetic.mechanism(...): role setpoint / measured / atTarget / error in one
//          meta.group, and meta.mech on its Setpoint topic (type, units, soft limits).  Lift = vertical bar, arm = bar at
//          the measured angle, turret = top-down pointer, flywheel = wheel with a speed arc, roller = direction arrow,
//          servo = commanded position.  A group with no meta.mech is drawn as a bar (a flywheel when its units are a
//          speed).
//   view   a KineticMechanismView State topic (role mechanismView, meta.kind "mechanism2d"): the tree in meta.mech and
//          four slots per ligament or wheel in the value ([len, ang, targetLen, targetAng], wheels [speed, NaN,
//          targetSpeed, NaN]).  A null, NaN, or missing slot is "not set" and never an error.
//   bind   an app-only bar: any numeric topic, times scale plus offset, drawn as the chosen kind.  Nothing is sent.
//
// These files are pure: runtime imports are relative and .ts-suffixed, so node tests load them directly.
import { ROLE_FALLBACK_NAMES, findTopicByRole, roleMetaOf, type MechMeta, type MechanismViewMeta, type MechanismViewNode, type RoleName, type TopicInfo } from '../../../shared/protocol.ts';
import { leafName } from '../../lib/format.ts';

type TopicMap = Record<string, TopicInfo>;

// ------------------------------------------------------------------------------------------------ config

export type ViewKind = 'lift' | 'arm' | 'turret' | 'flywheel' | 'roller' | 'servo';
export const VIEW_KINDS: readonly ViewKind[] = ['lift', 'arm', 'turret', 'flywheel', 'roller', 'servo'];
/** The kind's name in the settings (sentence case). */
export const KIND_LABELS: Record<ViewKind, string> = { lift: 'Lift bar', arm: 'Arm', turret: 'Turret', flywheel: 'Flywheel', roller: 'Roller', servo: 'Servo' };

/** The window the details strip's error statistics cover. */
export type StatsWindow = 'visible' | 'auto' | 'teleop' | 'last10' | 'last30';
export const STATS_WINDOWS: readonly { value: StatsWindow; label: string; title: string }[] = [
  { value: 'visible', label: 'Visible', title: 'Since this card came on screen' },
  { value: 'auto', label: 'AUTO', title: 'The last autonomous OpMode run' },
  { value: 'teleop', label: 'TELEOP', title: 'The last driver OpMode run' },
  { value: 'last10', label: '10 s', title: 'The last 10 seconds' },
  { value: 'last30', label: '30 s', title: 'The last 30 seconds' },
];

export interface ViewItem {
  /** Stable key in the card's list. */
  id: string;
  source: 'group' | 'view' | 'bind';
  /** group: the mechanism group; view: the State topic; bind: the numeric topic. */
  ref: string;
  /** Eye toggle: kept in the list but not drawn. */
  hidden?: boolean;
  /** bind only: how the bar is drawn. */
  kind?: ViewKind;
  /** bind only: the name shown (default: the topic's last part). */
  label?: string;
  /** bind only: shown value = raw x scale + offset (defaults 1 and 0). */
  scale?: number;
  offset?: number;
  /** bind only: units of the shown value, and its soft limits (both optional). */
  units?: string;
  min?: number;
  max?: number;
  /** bind only: a second numeric topic drawn as the ghost target (same scale and offset). */
  target?: string;
}

export interface MechanismViewConfig {
  /** The mechanisms drawn, in order; null = every mechanism and view the robot sends (follows the robot). */
  items: ViewItem[] | null;
  window: StatsWindow;
  /** Show the details strip when the card has room. */
  details: boolean;
  /** The mechanism the details strip describes (an item id); empty = the first one shown. */
  selected?: string;
}

export const MECHANISM_VIEW_DEFAULTS: MechanismViewConfig = { items: null, window: 'last30', details: true, selected: '' };

/** The saved config with defaults and bad values repaired. */
export function viewConfig(raw: Partial<MechanismViewConfig> | null | undefined): MechanismViewConfig {
  const c = { ...MECHANISM_VIEW_DEFAULTS, ...(raw ?? {}) };
  const items = Array.isArray(c.items) ? c.items.filter(isViewItem) : null;
  const window = STATS_WINDOWS.some((w) => w.value === c.window) ? c.window : MECHANISM_VIEW_DEFAULTS.window;
  return { items, window, details: c.details !== false, selected: typeof c.selected === 'string' ? c.selected : '' };
}

function isViewItem(x: unknown): x is ViewItem {
  if (!x || typeof x !== 'object') return false;
  const o = x as ViewItem;
  return typeof o.id === 'string' && (o.source === 'group' || o.source === 'view' || o.source === 'bind') && typeof o.ref === 'string' && o.ref !== '';
}

export const groupItemId = (group: string) => `group:${group.toLowerCase()}`;
export const viewItemId = (topic: string) => `view:${topic}`;

/** A new app-only bar's id, unique in `items`. */
export function bindItemId(topic: string, items: readonly ViewItem[]): string {
  let n = 1;
  while (items.some((i) => i.id === `bind:${topic}:${n}`)) n++;
  return `bind:${topic}:${n}`;
}

// ------------------------------------------------------------------------------------------------ meta

/** meta.mech of a mechanism's Setpoint topic, when it is well formed (type and units strings, min and max numbers). */
export function parseMechMeta(x: unknown): MechMeta | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const m = x as Record<string, unknown>;
  if (typeof m.type !== 'string' || !m.type) return null;
  const min = typeof m.min === 'number' && Number.isFinite(m.min) ? m.min : NaN;
  const max = typeof m.max === 'number' && Number.isFinite(m.max) ? m.max : NaN;
  const out: MechMeta = { type: m.type, units: typeof m.units === 'string' ? m.units : '', min, max };
  for (const k of ['len', 'px', 'py'] as const) if (typeof m[k] === 'number' && Number.isFinite(m[k])) out[k] = m[k] as number;
  if (m.feedback === 'analog') out.feedback = 'analog';
  return out;
}

/** meta.mech of a mechanismView State topic (MechanismViewMeta), with bad nodes dropped; null when it is not one. */
export function parseViewMeta(x: unknown): MechanismViewMeta | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const m = x as Record<string, unknown>;
  if (!Array.isArray(m.nodes)) return null;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const nodes: MechanismViewNode[] = [];
  for (const raw of m.nodes) {
    if (!raw || typeof raw !== 'object') continue;
    const n = raw as Record<string, unknown>;
    const type = n.type === 'root' || n.type === 'ligament' || n.type === 'wheel' ? n.type : null;
    if (!type || typeof n.name !== 'string' || !n.name) continue;
    const node: MechanismViewNode = { name: n.name, parent: typeof n.parent === 'string' ? n.parent : null, len: num(n.len, 0), ang: num(n.ang, 0), type };
    if (typeof n.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(n.color)) node.color = n.color;
    if (typeof n.weight === 'number' && n.weight > 0 && Number.isFinite(n.weight)) node.weight = n.weight;
    if (type === 'root') {
      node.x = num(n.x, 0);
      node.y = num(n.y, 0);
    }
    nodes.push(node);
  }
  const w = num(m.w, 0);
  const h = num(m.h, 0);
  return { w: w > 0 ? w : 0, h: h > 0 ? h : 0, units: typeof m.units === 'string' && m.units ? m.units : 'in', nodes };
}

/** The view kind for a meta.mech type, or null for a type this app does not know (it is then drawn from its units). */
export function kindOfType(type: string | undefined): ViewKind | null {
  return type && (VIEW_KINDS as readonly string[]).includes(type) ? (type as ViewKind) : null;
}

/** True for units of a speed (ticks/s, rpm, rad/s, ...). */
export function isSpeedUnits(units: string | undefined): boolean {
  return !!units && /(\/\s*(s|sec|min)\b)|\brp[ms]\b|^rp[ms]$/i.test(units.trim());
}

/** A number, or null for anything else (null, NaN, a string, a missing slot). */
export function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A boolean topic value as yes, no, or not known (numbers: nonzero = yes). */
export function truthy(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return v !== 0;
  return null;
}

// ------------------------------------------------------------------------------------------------ discovery

/** The first part of a topic name ("Shooter" of Shooter/TargetTps); '' when it has none. */
export function folderOf(name: string): string {
  const i = name.indexOf('/');
  return i > 0 ? name.slice(0, i) : '';
}

function byName(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The meta.mech of a group: on its Setpoint topic, else on any topic of the group (null when none or malformed). */
export function groupMech(topics: TopicMap, group: string): MechMeta | null {
  const sp = findTopicByRole(topics, 'setpoint', group);
  const fromSp = sp ? parseMechMeta(roleMetaOf(topics[sp]).mech) : null;
  if (fromSp) return fromSp;
  for (const name in topics) {
    const m = roleMetaOf(topics[name]);
    if (m.role === 'mechanismView' || typeof m.group !== 'string' || m.group.toLowerCase() !== group.toLowerCase()) continue;
    const mech = parseMechMeta(m.mech);
    if (mech) return mech;
  }
  return null;
}

/**
 * The fixed range of a mechanism group for a dial or a drawing: the measured topic's meta.min and meta.max, else the
 * soft limits in meta.mech for a lift, arm, turret, or servo (Kinetic.mechanism sends them), with the units of the same
 * meta; null without either (the range then grows from the values).
 */
export function groupRange(topics: TopicMap, group: string): { min: number; max: number; units: string } | null {
  const mech = groupMech(topics, group);
  const measured = findTopicByRole(topics, 'measured', group);
  const m = roleMetaOf(topics[measured ?? '']);
  const unitsOf = (u: unknown) => (typeof u === 'string' ? u : '');
  if (typeof m.min === 'number' && typeof m.max === 'number' && Number.isFinite(m.min) && Number.isFinite(m.max) && m.max > m.min) {
    return { min: m.min, max: m.max, units: unitsOf(m.units) || unitsOf(mech?.units) };
  }
  // a wheel's meta.mech min and max are position limits, not a speed range
  const spins = kindOfType(mech?.type) === 'flywheel' || kindOfType(mech?.type) === 'roller';
  if (mech && !spins && Number.isFinite(mech.min) && Number.isFinite(mech.max) && mech.max > mech.min) return { min: mech.min, max: mech.max, units: unitsOf(mech.units) || unitsOf(m.units) };
  return null;
}

/** Every mechanismView State topic the robot sends (A-Z). */
export function viewTopics(topics: TopicMap): string[] {
  const out: string[] = [];
  for (const name in topics) {
    const t = topics[name];
    const m = roleMetaOf(t);
    if (m.role === 'mechanismView' || (t.meta as Record<string, unknown> | undefined)?.kind === 'mechanism2d') out.push(name);
  }
  return out.sort(byName);
}

/**
 * The automatic list (items null): every mechanism with meta.mech (A-Z), every mechanism view (A-Z), then every other
 * mechanism group with a setpoint or measured topic, and the older Shooter/... names when no role group has that name.
 */
export function discoverItems(topics: TopicMap): ViewItem[] {
  const withMech: string[] = [];
  const plain: string[] = [];
  const seen = new Set<string>();
  for (const name in topics) {
    const m = roleMetaOf(topics[name]);
    if ((m.role !== 'setpoint' && m.role !== 'measured') || typeof m.group !== 'string' || !m.group.trim()) continue;
    const key = m.group.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    (groupMech(topics, m.group) ? withMech : plain).push(m.group);
  }
  for (const n of ROLE_FALLBACK_NAMES.measured ?? []) {
    const g = folderOf(n);
    if (topics[n] && g && !seen.has(g.toLowerCase())) {
      seen.add(g.toLowerCase());
      plain.push(g);
    }
  }
  return [
    ...withMech.sort(byName).map((g): ViewItem => ({ id: groupItemId(g), source: 'group', ref: g })),
    ...viewTopics(topics).map((t): ViewItem => ({ id: viewItemId(t), source: 'view', ref: t })),
    ...plain.sort(byName).map((g): ViewItem => ({ id: groupItemId(g), source: 'group', ref: g })),
  ];
}

/** The list a card draws from: its own (hidden ones kept, for the eye toggle), else the automatic one. */
export function listedItems(config: MechanismViewConfig, topics: TopicMap): ViewItem[] {
  return config.items ?? discoverItems(topics);
}

/**
 * Numeric topics for an app-only bar, role-discovered first: topics with a mechanism role (measured, position,
 * setpoint, goal, velocity, error, then the rest with any role), then every other double topic, each part A-Z.
 */
export function bindingCandidates(topics: TopicMap): string[] {
  const order = ['measured', 'position', 'setpoint', 'goal', 'velocity', 'error'];
  const rank = (t: TopicInfo) => {
    const r = roleMetaOf(t).role;
    if (typeof r !== 'string') return order.length + 1;
    const i = order.indexOf(r);
    return i >= 0 ? i : order.length;
  };
  return Object.values(topics)
    .filter((t) => t.type === 'double' && roleMetaOf(t).role !== 'gain')
    .sort((a, b) => rank(a) - rank(b) || byName(a.name, b.name))
    .map((t) => t.name);
}

// ------------------------------------------------------------------------------------------------ resolve

/** What one item reads and how it is drawn. */
export interface ResolvedItem {
  item: ViewItem;
  label: string;
  /** 'tree' = a mechanism view (KineticMechanismView). */
  kind: ViewKind | 'tree';
  units: string;
  /** Soft limits (min < max), when known. */
  limits: { min: number; max: number } | null;
  value?: string;
  target?: string;
  atTarget?: string;
  error?: string;
  /** bind: shown = raw x scale + offset. */
  scale: number;
  offset: number;
  /** view: the parsed tree (null while its meta has not arrived or is malformed). */
  tree?: MechanismViewMeta | null;
  /** The mechanism group a simulator drag moves (group items of a lift, arm, or turret). */
  dragGroup?: string;
  /** A servo with no position feedback: the value is the commanded position. */
  commanded: boolean;
  /** The mechanism's meta.len (in), when sent. */
  len?: number;
  /** The robot sends nothing for this item (yet). */
  missing: boolean;
}

/** An older name for a mechanism role (Shooter/VelocityTps, ...) in this group's name folder, when published. */
export function legacyTopic(topics: TopicMap, role: RoleName, group: string): string | undefined {
  const names = (ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>)[role] ?? [];
  return names.find((n) => !!topics[n] && folderOf(n).toLowerCase() === group.toLowerCase());
}

function limitsOf(min: unknown, max: unknown): { min: number; max: number } | null {
  return typeof min === 'number' && typeof max === 'number' && Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : null;
}

/** Resolves an item against the robot's topics (topics it does not send stay undefined). */
export function resolveItem(topics: TopicMap, item: ViewItem): ResolvedItem {
  if (item.source === 'view') {
    const t = topics[item.ref];
    const m = roleMetaOf(t);
    const group = typeof m.group === 'string' && m.group ? m.group : folderOf(item.ref) || item.ref;
    const tree = parseViewMeta(m.mech);
    return {
      item,
      label: group,
      kind: 'tree',
      units: tree?.units ?? 'in',
      limits: null,
      value: t ? item.ref : undefined,
      atTarget: findTopicByRole(topics, 'atTarget', group),
      scale: 1,
      offset: 0,
      tree,
      commanded: false,
      missing: !t,
    };
  }
  if (item.source === 'bind') {
    const t = topics[item.ref];
    const kind = item.kind && VIEW_KINDS.includes(item.kind) ? item.kind : 'lift';
    const scale = typeof item.scale === 'number' && Number.isFinite(item.scale) && item.scale !== 0 ? item.scale : 1;
    const offset = typeof item.offset === 'number' && Number.isFinite(item.offset) ? item.offset : 0;
    const units = typeof item.units === 'string' ? item.units : roleMetaOf(t).units ?? '';
    return {
      item,
      label: item.label?.trim() || leafName(item.ref),
      kind,
      units: typeof units === 'string' ? units : '',
      limits: limitsOf(item.min, item.max),
      value: item.ref,
      target: item.target || undefined,
      scale,
      offset,
      commanded: false,
      missing: !t,
    };
  }
  const group = item.ref;
  const find = (role: RoleName) => findTopicByRole(topics, role, group) ?? legacyTopic(topics, role, group);
  const measured = find('measured');
  const setpoint = find('setpoint');
  const mech = groupMech(topics, group);
  const metaOf = roleMetaOf(topics[measured ?? setpoint ?? '']);
  const metaUnits = typeof metaOf.units === 'string' ? metaOf.units : '';
  let units = mech?.units || metaUnits;
  let kind = kindOfType(mech?.type);
  if (!kind) kind = isSpeedUnits(units) ? 'flywheel' : 'lift';
  // A speed mechanism's meta.mech units are its position unit ("ticks"), but its value is a speed ("ticks/s").
  if ((kind === 'flywheel' || kind === 'roller') && units && !isSpeedUnits(units)) units = isSpeedUnits(metaUnits) ? metaUnits : `${units}/s`;
  const commanded = kind === 'servo' && mech?.feedback !== 'analog';
  const limits = mech ? limitsOf(mech.min, mech.max) : limitsOf(metaOf.min, metaOf.max);
  return {
    item,
    label: group,
    kind,
    units,
    limits,
    // A servo with no feedback reports only what it was told (getPosition() is the commanded position).
    value: commanded ? (setpoint ?? measured) : (measured ?? undefined),
    target: commanded ? undefined : setpoint,
    atTarget: find('atTarget'),
    error: find('error'),
    scale: 1,
    offset: 0,
    dragGroup: mech && (kind === 'lift' || kind === 'arm' || kind === 'turret') ? group : undefined,
    commanded,
    len: mech?.len,
    missing: !measured && !setpoint,
  };
}

/** A raw topic value as the shown number (scale and offset applied); null when it is not a number. */
export function shown(r: Pick<ResolvedItem, 'scale' | 'offset'>, raw: unknown): number | null {
  const v = num(raw);
  return v == null ? null : v * r.scale + r.offset;
}
