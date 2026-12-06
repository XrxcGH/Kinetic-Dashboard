// Mechanism view widget, the pure part (MECHANISM-TOOLS-SPEC §4.9.1; plan item 10 S32): which mechanisms a card shows,
// the drawing of each one as plain shapes in a pixel box, error statistics over a time window, and "Copy as Java"
// (KineticMechanismView builder code).  MechanismViewWidget.tsx draws the shapes and holds the React state.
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
// Pure: runtime imports are relative and .ts-suffixed, so node tests load this file directly.
import { ROLE_FALLBACK_NAMES, findTopicByRole, roleMetaOf, type MechMeta, type MechanismViewMeta, type MechanismViewNode, type RoleName, type TopicInfo } from '../../../shared/protocol.ts';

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

function folderOf(name: string): string {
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

function legacyTopic(topics: TopicMap, role: RoleName, group: string): string | undefined {
  const names = (ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>)[role] ?? [];
  return names.find((n) => !!topics[n] && folderOf(n).toLowerCase() === group.toLowerCase());
}

function leaf(name: string): string {
  const i = name.lastIndexOf('/');
  return i >= 0 ? name.slice(i + 1) : name;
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
      label: item.label?.trim() || leaf(item.ref),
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

// ------------------------------------------------------------------------------------------------ ranges

/** The smallest 1-2-5 step multiple at or above x (x > 0); 0 for anything else. */
export function niceUp(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x - 1e-12) return m * p;
  return 10 * p;
}

export interface Range {
  lo: number;
  hi: number;
}

/** A range that only grows to hold the values (1.1 x the largest, rounded up to a nice number); starts at 0 to 1. */
export function growRange(prev: Range | null, values: readonly (number | null | undefined)[]): Range {
  let lo = prev?.lo ?? 0;
  let hi = prev?.hi ?? 1;
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) continue;
    if (v > hi) hi = niceUp(v * 1.1);
    if (v < lo) lo = -niceUp(-v * 1.1);
  }
  return prev && prev.lo === lo && prev.hi === hi ? prev : { lo, hi };
}

/** Degrees for an angle in `units` (deg, rad, rev); other units map the range lo..hi onto `span` degrees. */
export function toDegrees(v: number, units: string, range: Range, span: [number, number]): number {
  const u = units.trim().toLowerCase();
  if (u === 'deg' || u === '°' || u === 'degrees') return v;
  if (u === 'rad' || u === 'radians') return (v * 180) / Math.PI;
  if (u === 'rev' || u === 'revolutions') return v * 360;
  const f = range.hi > range.lo ? (v - range.lo) / (range.hi - range.lo) : 0;
  return span[0] + f * (span[1] - span[0]);
}

/** The inverse of toDegrees. */
export function fromDegrees(deg: number, units: string, range: Range, span: [number, number]): number {
  const u = units.trim().toLowerCase();
  if (u === 'deg' || u === '°' || u === 'degrees') return deg;
  if (u === 'rad' || u === 'radians') return (deg * Math.PI) / 180;
  if (u === 'rev' || u === 'revolutions') return deg / 360;
  const f = span[1] !== span[0] ? (deg - span[0]) / (span[1] - span[0]) : 0;
  return range.lo + f * (range.hi - range.lo);
}

const isAngleUnits = (u: string) => ['deg', '°', 'degrees', 'rad', 'radians', 'rev', 'revolutions'].includes(u.trim().toLowerCase());

// ------------------------------------------------------------------------------------------------ shapes

/** How a shape is colored: theme parts, or a node's own "#RRGGBB". */
export type Tone = 'main' | 'ghost' | 'track' | 'hatch' | 'at' | `#${string}`;

export type Shape =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; tone: Tone; dash?: boolean; arrow?: boolean }
  | { t: 'rect'; x: number; y: number; w: number; h: number; tone: Tone; fill?: boolean; hatch?: boolean; dash?: boolean }
  | { t: 'circle'; cx: number; cy: number; r: number; tone: Tone; w: number; fill?: boolean; dash?: boolean }
  /** a0 to a1 counterclockwise (degrees); arrow 'end' points counterclockwise at a1, 'start' clockwise at a0. */
  | { t: 'arc'; cx: number; cy: number; r: number; a0: number; a1: number; w: number; tone: Tone; dash?: boolean; arrow?: 'start' | 'end' }
  /** A ring sector from radius r0 to r, a0 to a1 counterclockwise (degrees). */
  | { t: 'wedge'; cx: number; cy: number; r0: number; r: number; a0: number; a1: number; tone: Tone };

/** How a pointer position becomes a value while dragging (simulator only). */
export type DragMap =
  | { t: 'y'; pxLo: number; pxHi: number; lo: number; hi: number; clamp: { min: number; max: number } | null }
  | { t: 'angle'; cx: number; cy: number; zero: number; units: string; range: Range; span: [number, number]; clamp: { min: number; max: number } | null };

export interface Drawing {
  shapes: Shape[];
  drag?: DragMap;
}

/** Screen point at `deg` (counterclockwise from +x, y down) and radius r around (cx, cy). */
export function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The value at a pointer position for a drag map, inside the soft limits. */
export function dragValue(d: DragMap, x: number, y: number): number {
  let v: number;
  if (d.t === 'y') {
    const f = d.pxLo !== d.pxHi ? (y - d.pxLo) / (d.pxHi - d.pxLo) : 0;
    v = d.lo + f * (d.hi - d.lo);
  } else {
    let deg = (Math.atan2(d.cy - y, x - d.cx) * 180) / Math.PI - d.zero;
    // the nearest turn to the middle of the drawn span
    const mid = (d.span[0] + d.span[1]) / 2;
    while (deg - mid > 180) deg -= 360;
    while (deg - mid < -180) deg += 360;
    v = fromDegrees(deg, d.units, d.range, d.span);
  }
  return d.clamp ? clamp(v, d.clamp.min, d.clamp.max) : v;
}

interface Box {
  w: number;
  h: number;
}

/**
 * The drawing of a mechanism (not a tree) in a w x h pixel box: measured solid, target dashed (ghost), soft limits as
 * hatched end stops.  `auto` is the range used when the item has no soft limits (the widget grows it per item).
 */
export function drawMechanism(r: ResolvedItem, value: number | null, target: number | null, box: Box, auto: Range): Drawing {
  const W = Math.max(1, box.w);
  const H = Math.max(1, box.h);
  const pad = 6;
  const lim = r.limits;
  const shapes: Shape[] = [];
  const kind = r.kind === 'tree' ? 'lift' : r.kind;
  if (kind === 'lift' || kind === 'servo') {
    const span = lim ? lim.max - lim.min : auto.hi - auto.lo;
    let lo = lim ? lim.min - span * 0.1 : auto.lo;
    let hi = lim ? lim.max + span * 0.1 : auto.hi;
    for (const v of [value, target]) if (v != null) (lo = Math.min(lo, v), hi = Math.max(hi, v));
    if (!(hi > lo)) hi = lo + 1;
    if (kind === 'lift') {
      const tw = Math.min(28, Math.max(12, W * 0.22));
      const x = W / 2 - tw / 2;
      const y = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
      shapes.push({ t: 'rect', x, y: y(hi), w: tw, h: y(lo) - y(hi), tone: 'track' });
      if (lim) {
        shapes.push({ t: 'rect', x, y: y(lim.min), w: tw, h: y(lo) - y(lim.min), tone: 'hatch', hatch: true });
        shapes.push({ t: 'rect', x, y: y(hi), w: tw, h: y(lim.max) - y(hi), tone: 'hatch', hatch: true });
      }
      if (value != null) {
        const base = lim ? Math.max(lo, Math.min(lim.min, value)) : lo;
        shapes.push({ t: 'rect', x: x + 3, y: y(Math.max(value, base)), w: tw - 6, h: Math.abs(y(base) - y(value)), tone: 'main', fill: true });
        shapes.push({ t: 'line', x1: x - 6, y1: y(value), x2: x + tw + 6, y2: y(value), w: 4, tone: 'main' });
      }
      if (target != null) {
        shapes.push({ t: 'line', x1: x - 12, y1: y(target), x2: x + tw + 12, y2: y(target), w: 2.5, tone: 'ghost', dash: true });
      }
      return { shapes, drag: { t: 'y', pxLo: y(lo), pxHi: y(hi), lo, hi, clamp: lim } };
    }
    // servo: a horizontal track, the commanded position as a marker
    const th = Math.min(24, Math.max(10, H * 0.2));
    const yc = H / 2;
    const x = (v: number) => pad + ((v - lo) / (hi - lo)) * (W - 2 * pad);
    shapes.push({ t: 'rect', x: x(lo), y: yc - th / 2, w: x(hi) - x(lo), h: th, tone: 'track' });
    if (lim) {
      shapes.push({ t: 'rect', x: x(lo), y: yc - th / 2, w: x(lim.min) - x(lo), h: th, tone: 'hatch', hatch: true });
      shapes.push({ t: 'rect', x: x(lim.max), y: yc - th / 2, w: x(hi) - x(lim.max), h: th, tone: 'hatch', hatch: true });
    }
    if (value != null) {
      shapes.push({ t: 'line', x1: x(value), y1: yc - th, x2: x(value), y2: yc + th, w: 4, tone: 'main' });
      shapes.push({ t: 'circle', cx: x(value), cy: yc, r: th * 0.35, tone: 'main', w: 2, fill: true });
    }
    if (target != null) shapes.push({ t: 'line', x1: x(target), y1: yc - th * 1.3, x2: x(target), y2: yc + th * 1.3, w: 2.5, tone: 'ghost', dash: true });
    return { shapes };
  }
  const R = Math.max(4, Math.min(W, H) / 2 - pad);
  const cx = W / 2;
  const cy = H / 2;
  if (kind === 'arm' || kind === 'turret') {
    const range = lim ? { lo: lim.min, hi: lim.max } : auto;
    // turret: top-down, 0 = forward (up); arm: side view, 0 = horizontal forward (right)
    const zero = kind === 'turret' ? 90 : 0;
    const span: [number, number] = kind === 'turret' ? [-135, 135] : [0, 90];
    const deg = (v: number) => zero + toDegrees(v, r.units, range, span);
    if (kind === 'turret') shapes.push({ t: 'circle', cx, cy, r: R, tone: 'track', w: 2 });
    if (lim) {
      const a = deg(lim.min);
      const b = deg(lim.max);
      if (Math.abs(b - a) < 360) {
        // the travel as a thin arc, everything outside it hatched
        shapes.push({ t: 'arc', cx, cy, r: R, a0: a, a1: b, w: 3, tone: 'track' });
        shapes.push({ t: 'wedge', cx, cy, r0: R * 0.78, r: R, a0: b, a1: a + 360, tone: 'hatch' });
      }
    } else if (kind === 'arm') {
      shapes.push({ t: 'circle', cx, cy, r: R, tone: 'track', w: 1.5, dash: true });
    }
    if (target != null) {
      const [x2, y2] = polar(cx, cy, R * 0.92, deg(target));
      shapes.push({ t: 'line', x1: cx, y1: cy, x2, y2, w: 3, tone: 'ghost', dash: true });
    }
    if (value != null) {
      const [x2, y2] = polar(cx, cy, R * (kind === 'turret' ? 0.85 : 0.92), deg(value));
      shapes.push({ t: 'line', x1: cx, y1: cy, x2, y2, w: kind === 'turret' ? 5 : 7, tone: 'main', arrow: kind === 'turret' });
    }
    shapes.push({ t: 'circle', cx, cy, r: Math.max(3, R * 0.08), tone: 'main', w: 2, fill: true });
    return { shapes, drag: { t: 'angle', cx, cy, zero, units: r.units, range, span, clamp: lim } };
  }
  // flywheel and roller
  const hi = Math.max(Math.abs(lim?.max ?? 0), Math.abs(lim?.min ?? 0), Math.abs(auto.hi), Math.abs(auto.lo)) || 1;
  const frac = (v: number) => clamp(Math.abs(v) / hi, 0, 1);
  if (kind === 'flywheel') {
    const START = 225;
    const SWEEP = 270;
    shapes.push({ t: 'arc', cx, cy, r: R, a0: START - SWEEP, a1: START, w: 6, tone: 'track' });
    shapes.push({ t: 'circle', cx, cy, r: R * 0.62, tone: 'track', w: 2 });
    shapes.push({ t: 'circle', cx, cy, r: Math.max(3, R * 0.1), tone: 'track', w: 2, fill: true });
    if (value != null && frac(value) > 0) shapes.push({ t: 'arc', cx, cy, r: R, a0: START - SWEEP * frac(value), a1: START, w: 6, tone: 'main' });
    if (target != null) {
      const a = START - SWEEP * frac(target);
      const [x1, y1] = polar(cx, cy, R - 9, a);
      const [x2, y2] = polar(cx, cy, R + 4, a);
      shapes.push({ t: 'line', x1, y1, x2, y2, w: 3, tone: 'ghost' });
      shapes.push({ t: 'arc', cx, cy, r: R * 0.8, a0: a, a1: START, w: 2, tone: 'ghost', dash: true });
    }
    return { shapes };
  }
  // roller: the direction as a curved arrow (positive = counterclockwise), none when stopped
  shapes.push({ t: 'circle', cx, cy, r: R * 0.55, tone: 'track', w: 3 });
  const dir = rollerDirection(value, hi);
  if (dir !== 0) {
    const a0 = 120;
    const sweep = 60 + 220 * frac(value ?? 0);
    shapes.push(dir > 0 ? { t: 'arc', cx, cy, r: R * 0.8, a0, a1: a0 + sweep, w: 5, tone: 'main', arrow: 'end' } : { t: 'arc', cx, cy, r: R * 0.8, a0: a0 - sweep, a1: a0, w: 5, tone: 'main', arrow: 'start' });
  }
  if (target != null && rollerDirection(target, hi) !== 0) {
    const s = rollerDirection(target, hi);
    shapes.push({ t: 'arc', cx, cy, r: R * 0.95, a0: s > 0 ? 300 : 240, a1: s > 0 ? 360 : 300, w: 2, tone: 'ghost', dash: true, arrow: s > 0 ? 'end' : 'start' });
  }
  return { shapes };
}

/** A roller's direction: 1 forward (counterclockwise), -1 reverse, 0 stopped (under 2% of the range, or no value). */
export function rollerDirection(v: number | null, hi: number): -1 | 0 | 1 {
  if (v == null || !(Math.abs(v) > Math.max(1e-9, Math.abs(hi) * 0.02))) return 0;
  return v > 0 ? 1 : -1;
}

// ------------------------------------------------------------------------------------------------ status

/**
 * A mechanism whose values claimed motion (a wheel turning, or Moving toward a target) and then did not change for
 * this long (s) is stale: the robot stopped sending it (a test ended, an OpMode stopped calling update).  The robot
 * sends a value only when it changes, so a lift or an arm resting at its target, or a stopped wheel, is never stale; a
 * spinning wheel's speed reading always jitters, so a turning wheel whose speed stops changing is.
 */
export const STALE_AFTER_S = 3;

export type MechStatusKind = 'at' | 'moving' | 'idle' | 'stale';

/** A mechanism's status as an icon plus words (never color alone). */
export interface MechStatus {
  kind: MechStatusKind;
  icon: string;
  text: string;
}

/** A duration in words: "4 s", "2 min 5 s", "12 min", "1 h 3 min". */
export function ageWords(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'a while';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const min = Math.floor(seconds / 60);
  if (min < 60) {
    const s = Math.floor(seconds - min * 60);
    return min < 10 && s > 0 ? `${min} min ${s} s` : `${min} min`;
  }
  const h = Math.floor(min / 60);
  const m = min - h * 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

/**
 * The status of one mechanism (not a tree), in this order:
 *   stale: its values claimed motion and have not changed for STALE_AFTER_S ("No new values for 12 s");
 *   idle: no target, or a wheel with a zero target that is stopped (under 2% of `hi`, the roller rule), whatever AtTarget
 *     says (many robots send AtTarget false while idle);
 *   at target or moving: from AtTarget; null when the robot sends no AtTarget and there is no target.
 * `ageS` is the seconds since any of its topics last changed (null: not known); `hi` the largest speed seen.
 */
export function mechStatus(o: { kind: ViewKind | 'tree'; at: boolean | null; value: number | null; target: number | null; hi: number; ageS: number | null }): MechStatus | null {
  const speed = o.kind === 'flywheel' || o.kind === 'roller';
  const stopped = speed && rollerDirection(o.value, o.hi) === 0;
  const claimsMotion = o.value != null && (speed ? !stopped : o.at === false && o.target != null);
  if (claimsMotion && o.ageS != null && o.ageS >= STALE_AFTER_S) return { kind: 'stale', icon: '⏸', text: `No new values for ${ageWords(o.ageS)}` };
  if (o.target == null) return o.at == null ? null : { kind: 'idle', icon: '–', text: 'Idle' };
  if (speed && stopped && rollerDirection(o.target, o.hi) === 0) return { kind: 'idle', icon: '–', text: 'Idle' };
  if (o.at == null) return null;
  return o.at ? { kind: 'at', icon: '✓', text: 'At target' } : { kind: 'moving', icon: '…', text: 'Moving' };
}

/**
 * The seconds since any of `names` last changed, against `now` (both robot seconds); null when none has a time.
 * (`valueTs` is the robot store's ms per topic.)
 */
export function ageOf(valueTs: Readonly<Record<string, number>>, names: readonly (string | undefined)[], now: number): number | null {
  let last = -Infinity;
  for (const n of names) {
    const t = n ? valueTs[n] : undefined;
    if (typeof t === 'number' && Number.isFinite(t) && t / 1000 > last) last = t / 1000;
  }
  return Number.isFinite(last) && now > 0 ? Math.max(0, now - last) : null;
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

// ------------------------------------------------------------------------------------------------ trees

export interface TreePart {
  name: string;
  type: 'ligament' | 'wheel';
  /** Measured, canvas units (origin bottom left, y up). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** wheels: the radius; ligaments: the drawn length. */
  len: number;
  /** ligaments: the angle relative to the parent (deg). */
  ang: number;
  color?: string;
  weight?: number;
  /** The ghost (a target set on this part or a part above it), canvas units; null when none. */
  ghost: { x1: number; y1: number; x2: number; y2: number } | null;
  targetLen: number | null;
  targetAng: number | null;
  /** wheels: speed and target speed (null = not set). */
  speed: number | null;
  targetSpeed: number | null;
}

export interface TreeLayout {
  parts: TreePart[];
  roots: { name: string; x: number; y: number }[];
  /** The canvas (meta w and h, else the drawing's extent). */
  w: number;
  h: number;
  units: string;
}

/**
 * Lays out a KineticMechanismView tree: four State slots per ligament and wheel in node order (roots have none);
 * a missing, null, or NaN slot means "not set": the node's own length and angle are drawn and no target.  Angles chain
 * (a ligament on a ligament is relative to its parent's direction; on a root, to +x).  A node whose parent is unknown
 * or comes after it is skipped, so a malformed tree never throws.
 */
export function layoutTree(meta: MechanismViewMeta, state: unknown): TreeLayout {
  const s = Array.isArray(state) ? state : [];
  const at = new Map<string, { x: number; y: number; dir: number; gx: number; gy: number; gdir: number; ghost: boolean }>();
  const parts: TreePart[] = [];
  const roots: TreeLayout['roots'] = [];
  let slot = 0;
  let maxX = 0;
  let maxY = 0;
  const see = (x: number, y: number) => {
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const n of meta.nodes) {
    if (n.type === 'root') {
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      at.set(n.name, { x, y, dir: 0, gx: x, gy: y, gdir: 0, ghost: false });
      roots.push({ name: n.name, x, y });
      see(x, y);
      continue;
    }
    const base = slot;
    slot += 4;
    const p = n.parent != null ? at.get(n.parent) : undefined;
    if (!p) continue;
    const v = (i: number) => num(s[base + i]);
    if (n.type === 'wheel') {
      const r = Math.abs(n.len);
      parts.push({ name: n.name, type: 'wheel', x1: p.x, y1: p.y, x2: p.x, y2: p.y, len: r, ang: 0, color: n.color, weight: n.weight, ghost: null, targetLen: null, targetAng: null, speed: v(0), targetSpeed: v(2) });
      at.set(n.name, { ...p });
      see(p.x + r, p.y + r);
      continue;
    }
    const len = v(0) ?? n.len;
    const ang = v(1) ?? n.ang;
    const tLen = v(2);
    const tAng = v(3);
    const dir = p.dir + ang;
    const x2 = p.x + len * Math.cos((dir * Math.PI) / 180);
    const y2 = p.y + len * Math.sin((dir * Math.PI) / 180);
    const ghostOn = p.ghost || tLen != null || tAng != null;
    const gl = tLen ?? len;
    const gdir = p.gdir + (tAng ?? ang);
    const gx2 = p.gx + gl * Math.cos((gdir * Math.PI) / 180);
    const gy2 = p.gy + gl * Math.sin((gdir * Math.PI) / 180);
    parts.push({
      name: n.name,
      type: 'ligament',
      x1: p.x,
      y1: p.y,
      x2,
      y2,
      len,
      ang,
      color: n.color,
      weight: n.weight,
      ghost: ghostOn ? { x1: p.gx, y1: p.gy, x2: gx2, y2: gy2 } : null,
      targetLen: tLen,
      targetAng: tAng,
      speed: null,
      targetSpeed: null,
    });
    at.set(n.name, { x: x2, y: y2, dir, gx: gx2, gy: gy2, gdir, ghost: ghostOn });
    see(x2, y2);
    if (ghostOn) see(gx2, gy2);
  }
  return { parts, roots, w: meta.w > 0 ? meta.w : Math.max(1, maxX * 1.1), h: meta.h > 0 ? meta.h : Math.max(1, maxY * 1.1), units: meta.units };
}

/** A tree's shapes in a pixel box: the canvas fitted inside it (aspect kept, centered), y flipped. */
export function drawTree(layout: TreeLayout, box: Box, auto: Range): Drawing {
  const pad = 6;
  const W = Math.max(1, box.w);
  const H = Math.max(1, box.h);
  const k = Math.max(1e-6, Math.min((W - 2 * pad) / layout.w, (H - 2 * pad) / layout.h));
  const ox = (W - layout.w * k) / 2;
  const oy = (H + layout.h * k) / 2;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy - y * k;
  const shapes: Shape[] = [{ t: 'rect', x: X(0), y: Y(layout.h), w: layout.w * k, h: layout.h * k, tone: 'track', dash: true }];
  for (const p of layout.parts) {
    const tone: Tone = (p.color as Tone | undefined) ?? 'main';
    const w = p.weight ?? (p.type === 'wheel' ? 3 : 6);
    if (p.type === 'wheel') {
      const R = Math.max(3, p.len * k);
      shapes.push({ t: 'circle', cx: X(p.x1), cy: Y(p.y1), r: R, tone, w });
      const hi = Math.max(Math.abs(auto.hi), Math.abs(auto.lo)) || 1;
      if (p.speed != null && rollerDirection(p.speed, hi) !== 0) {
        const sweep = 40 + 260 * clamp(Math.abs(p.speed) / hi, 0, 1);
        shapes.push(p.speed > 0 ? { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 5, a0: 90, a1: 90 + sweep, w: 3, tone, arrow: 'end' } : { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 5, a0: 90 - sweep, a1: 90, w: 3, tone, arrow: 'start' });
      }
      if (p.targetSpeed != null) {
        const sweep = 40 + 260 * clamp(Math.abs(p.targetSpeed) / hi, 0, 1);
        shapes.push(p.targetSpeed >= 0 ? { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 10, a0: 90, a1: 90 + sweep, w: 2, tone: 'ghost', dash: true } : { t: 'arc', cx: X(p.x1), cy: Y(p.y1), r: R + 10, a0: 90 - sweep, a1: 90, w: 2, tone: 'ghost', dash: true });
      }
      continue;
    }
    if (p.ghost) shapes.push({ t: 'line', x1: X(p.ghost.x1), y1: Y(p.ghost.y1), x2: X(p.ghost.x2), y2: Y(p.ghost.y2), w: Math.max(2, w * 0.6), tone: 'ghost', dash: true });
    shapes.push({ t: 'line', x1: X(p.x1), y1: Y(p.y1), x2: X(p.x2), y2: Y(p.y2), w, tone });
  }
  for (const r of layout.roots) shapes.push({ t: 'circle', cx: X(r.x), cy: Y(r.y), r: 4, tone: 'main', w: 2, fill: true });
  return { shapes };
}

/** One line per part with a target: "Stage 12 in, target 15" and its error, for the margin and the details strip. */
export interface PartError {
  name: string;
  value: number;
  target: number;
  error: number;
  units: string;
}

/** The parts of a tree with a target set (length first, then angle; wheels by speed), in node order. */
export function treeErrors(layout: TreeLayout): PartError[] {
  const out: PartError[] = [];
  for (const p of layout.parts) {
    if (p.type === 'wheel') {
      if (p.speed != null && p.targetSpeed != null) out.push({ name: p.name, value: p.speed, target: p.targetSpeed, error: p.targetSpeed - p.speed, units: '' });
      continue;
    }
    if (p.targetLen != null) out.push({ name: p.name, value: p.len, target: p.targetLen, error: p.targetLen - p.len, units: layout.units });
    if (p.targetAng != null) out.push({ name: p.name, value: p.ang, target: p.targetAng, error: p.targetAng - p.ang, units: '°' });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ error statistics

export interface Series {
  t: number[];
  v: number[];
}

/**
 * Error = target - measured at every sample time of either series, each held from its last sample at or before (times
 * before both have a sample are skipped).  Same sign as the robot's Error topic.  The robot sends a value only when it
 * changes, so holding is what the robot had.
 */
export function errorSeries(target: Series | undefined, measured: Series | undefined): Series {
  const out: Series = { t: [], v: [] };
  if (!target || !measured || !target.t.length || !measured.t.length) return out;
  let i = 0;
  let j = 0;
  let tv: number | null = null;
  let mv: number | null = null;
  while (i < target.t.length || j < measured.t.length) {
    const ti = i < target.t.length ? target.t[i] : Infinity;
    const tj = j < measured.t.length ? measured.t[j] : Infinity;
    const t = Math.min(ti, tj);
    while (i < target.t.length && target.t[i] === t) tv = target.v[i++];
    while (j < measured.t.length && measured.t[j] === t) mv = measured.v[j++];
    if (tv == null || mv == null) continue;
    out.t.push(t);
    out.v.push(tv - mv);
  }
  return out;
}

export interface ErrorStats {
  /** Points used: the error held every `dt` seconds through the window. */
  n: number;
  /** Seconds of the window that had an error to hold. */
  seconds: number;
  mean: number;
  rms: number;
  /** Largest |error|. */
  max: number;
  /** Histogram counts over [-edge, edge] in equal bins. */
  bins: number[];
  edge: number;
}

/** Resampling step of errorStats (s): 20 points a second, so the statistics weigh time, not how often values changed. */
export const STATS_DT = 0.05;

/**
 * Mean, RMS, max |error|, and a symmetric histogram over t0..t1, time weighted: the error is held from each sample
 * (the robot sends a value when it changes) and read every `dt` seconds, starting at the first sample at or before
 * t0 (or the first one inside the window).  Null when the window has no error to hold.
 */
export function errorStats(s: Series | undefined, t0: number, t1: number, nBins = 9, dt = STATS_DT): ErrorStats | null {
  if (!s || !s.t.length || !(t1 >= t0)) return null;
  // the last sample at or before t0, else the first after it
  let k = 0;
  while (k + 1 < s.t.length && s.t[k + 1] <= t0) k++;
  if (s.t[k] > t1) return null;
  const start = Math.max(t0, s.t[k]);
  const steps = Math.min(200000, Math.floor((t1 - start) / dt + 1e-9));
  let n = 0;
  let sum = 0;
  let sq = 0;
  let max = 0;
  const vals: number[] = [];
  for (let q = 0; q <= steps; q++) {
    const t = start + q * dt;
    while (k + 1 < s.t.length && s.t[k + 1] <= t) k++;
    const v = s.v[k];
    if (!Number.isFinite(v)) continue;
    n++;
    sum += v;
    sq += v * v;
    max = Math.max(max, Math.abs(v));
    vals.push(v);
  }
  if (!n) return null;
  const edge = max > 0 ? max : 1;
  const bins = new Array<number>(nBins).fill(0);
  for (const v of vals) bins[Math.min(nBins - 1, Math.max(0, Math.floor(((v + edge) / (2 * edge)) * nBins)))]++;
  return { n, seconds: steps * dt, mean: sum / n, rms: Math.sqrt(sq / n), max, bins, edge };
}

/** An OpMode run seen while the app was open (robot seconds; t1 null while it runs). */
export interface Phase {
  kind: 'auto' | 'teleop';
  t0: number;
  t1: number | null;
}

/** The phase list after the running OpMode's kind is `kind` (null = none) at robot time `now`; at most 20 kept. */
export function trackPhase(phases: readonly Phase[], kind: 'auto' | 'teleop' | null, now: number): Phase[] {
  const last = phases[phases.length - 1];
  if (last && last.t1 == null && last.kind === kind) return phases as Phase[];
  const out = phases.map((p) => (p.t1 == null ? { ...p, t1: now } : p));
  if (kind) out.push({ kind, t0: now, t1: null });
  return out.slice(-20);
}

/** The time range [t0, t1] (robot seconds) a window covers, or null when it has no data yet (no AUTO run seen). */
export function windowRange(win: StatsWindow, now: number, visibleSince: number, phases: readonly Phase[]): [number, number] | null {
  if (win === 'last10') return [now - 10, now];
  if (win === 'last30') return [now - 30, now];
  if (win === 'visible') return [Math.min(visibleSince, now), now];
  for (let i = phases.length - 1; i >= 0; i--) {
    const p = phases[i];
    if (p.kind === win) return [p.t0, p.t1 ?? now];
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ layout

const CELL_W = 170;
const CELL_H = 170;
const GAP = 8;
export const PAGER_H = 32;

/** How `n` mechanism cells sit in a W x H box: columns, rows, cells per page, and whether a pager is needed. */
export function cellLayout(n: number, W: number, H: number): { cols: number; rows: number; perPage: number; pager: boolean } {
  const fitCols = Math.max(1, Math.floor((W + GAP) / (CELL_W + GAP)));
  const fitRows = Math.max(1, Math.floor((H + GAP) / (CELL_H + GAP)));
  const count = Math.max(1, n);
  if (count <= fitCols * fitRows) {
    // the column count whose cells come out closest to square (the biggest smaller side)
    let best = Math.min(count, fitCols);
    let bestSide = -1;
    for (let c = Math.max(1, Math.ceil(count / fitRows)); c <= Math.min(count, fitCols); c++) {
      const r = Math.ceil(count / c);
      const side = Math.min((W - GAP * (c - 1)) / c, (H - GAP * (r - 1)) / r);
      if (side > bestSide + 1e-9) {
        bestSide = side;
        best = c;
      }
    }
    return { cols: best, rows: Math.max(1, Math.ceil(count / best)), perPage: count, pager: false };
  }
  const rows = Math.max(1, Math.floor((H - PAGER_H + GAP) / (CELL_H + GAP)));
  return { cols: fitCols, rows, perPage: fitCols * rows, pager: true };
}

/** Height of one row of the details strip's header (the window switch, the mechanism choice, and Copy as Java). */
export const STRIP_HEADER_H = 34;
/** Height of one row of the details strip's numbers. */
export const STRIP_ROW_H = 38;

/** The cells keep at least this much height (s) before the details strip takes any: their words and a drawing, plus a pager row when several mechanisms share the card. */
export const MIN_CELLS_H = 150;
export const MIN_CELLS_H_MULTI = 190;
/** The details strip's numbers, in the order they are shown (a short strip shows the first ones). */
export const STRIP_STATS = 8;

/**
 * The details strip in a card of this size: hidden when too small, else its height, its header rows (two when the
 * window switch, the mechanism choice, and Copy as Java do not fit on one line), whether the histogram fits, how many of
 * its eight numbers sit on a row, its rows, and how many numbers it shows.  The drawing gets its space first: in a card
 * where the full strip would leave the cells less than MIN_CELLS_H (MIN_CELLS_H_MULTI with several mechanisms), the
 * strip keeps only the rows of numbers that fit, and hides when not one row fits.
 */
export function stripLayout(
  W: number,
  H: number,
  multi = false,
): { show: boolean; h: number; histogram: boolean; cols: number; headerRows: number; rows: number; count: number } {
  const hidden = { show: false, h: 0, histogram: false, cols: 0, headerRows: 1, rows: 0, count: 0 };
  if (H < 300 || W < 300) return hidden;
  const headerRows = W < (multi ? 600 : 420) ? 2 : 1;
  const histogram = W >= 600;
  // about 100 px a number, so "✓ At target" and "-1500 ticks/s" fit their column
  const cols = Math.max(2, Math.min(8, Math.floor((W - (histogram ? 132 : 0)) / 100)));
  const fixed = headerRows * STRIP_HEADER_H + 12;
  const room = H - (multi ? MIN_CELLS_H_MULTI : MIN_CELLS_H) - fixed;
  const rows = Math.min(Math.ceil(STRIP_STATS / cols), Math.floor(room / STRIP_ROW_H));
  if (rows < 1) return hidden;
  return { show: true, h: fixed + rows * STRIP_ROW_H, histogram, cols, headerRows, rows, count: Math.min(STRIP_STATS, rows * cols) };
}

// ------------------------------------------------------------------------------------------------ Copy as Java

/** A Java string literal. */
export function javaString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

/** A Java number literal for a double parameter (up to 4 decimals, no trailing zeros). */
export function javaNumber(x: number): string {
  if (!Number.isFinite(x)) return '0';
  const r = Math.round(x * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
}

const JAVA_RESERVED = new Set(
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var'.split(' '),
);

/** A lower camelCase Java identifier from a name, unique among `used` (which it joins). */
export function javaIdent(name: string, used: Set<string>, suffix = ''): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  let id = words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('') || 'part';
  if (/^[0-9]/.test(id)) id = `m${id}`;
  if (suffix) id += suffix;
  if (JAVA_RESERVED.has(id)) id += 'Part';
  let out = id;
  let i = 2;
  while (used.has(out)) out = `${id}${i++}`;
  used.add(out);
  return out;
}

const CANVAS_UNITS = new Set(['in', 'cm', 'mm']);

/**
 * KineticMechanismView builder code for the drawn items: one view per item, built once in init(), with the loop()
 * lines that set the live values (as comments to fill in, since only the team's code knows its variables).  A view's
 * tree is copied node for node; a mechanism, or an app-only bar, becomes the equivalent small tree.
 */
export function copyAsJava(items: readonly { r: ResolvedItem; layout?: TreeLayout | null }[]): string {
  const used = new Set<string>();
  const init: string[] = [];
  const loop: string[] = [];
  for (const { r, layout } of items) {
    const view = javaIdent(`${r.label} view`, used);
    const viewName = javaString(`${r.label.replace(/\s+/g, '')}View`);
    if (r.kind === 'tree') {
      const tree = r.tree;
      if (!tree || !layout) continue;
      init.push(`// ${r.label}: a copy of the view the robot sends`);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, ${javaNumber(layout.w)}, ${javaNumber(layout.h)});`);
      if (tree.units !== 'in') init.push(`${view}.units(${javaString(tree.units)});`);
      const vars = new Map<string, string>();
      for (const n of tree.nodes) {
        if (n.type === 'root') {
          const v = javaIdent(n.name, used);
          vars.set(n.name, v);
          init.push(`KineticMechanismView.Root ${v} = ${view}.root(${javaString(n.name)}, ${javaNumber(n.x ?? 0)}, ${javaNumber(n.y ?? 0)});`);
          continue;
        }
        const parent = n.parent != null ? vars.get(n.parent) : undefined;
        if (!parent) continue;
        const v = javaIdent(n.name, used);
        const style = `${n.color ? `.color(${javaString(n.color)})` : ''}${n.weight ? `.weight(${javaNumber(n.weight)})` : ''}`;
        if (n.type === 'wheel') {
          init.push(`KineticMechanismView.Wheel ${v} = ${parent}.wheel(${javaString(n.name)}, ${javaNumber(n.len)})${style};`);
          loop.push(`// ${v}.speed(measuredSpeed).targetSpeed(targetSpeed);`);
        } else {
          vars.set(n.name, v);
          init.push(`KineticMechanismView.Ligament ${v} = ${parent}.ligament(${javaString(n.name)}, ${javaNumber(n.len)}, ${javaNumber(n.ang)})${style};`);
          loop.push(`// ${v}.length(measured).targetLength(target).angle(measuredDeg).targetAngle(targetDeg);`);
        }
      }
      loop.push(`${view}.send();`);
      init.push('');
      continue;
    }
    const source = r.item.source === 'bind' ? ` (the app draws it from ${r.item.ref}${r.scale !== 1 || r.offset !== 0 ? `, times ${javaNumber(r.scale)} plus ${javaNumber(r.offset)}` : ''})` : '';
    const u = r.units || 'its units';
    const lim = r.limits;
    const part = javaIdent(r.label, used);
    const name = javaString(r.label);
    init.push(`// ${r.label}: ${r.kind}${r.units ? `, units ${r.units}` : ''}${source}`);
    if (r.kind === 'lift') {
      const linear = CANVAS_UNITS.has(r.units);
      const top = lim ? Math.max(lim.max, 1) : 24;
      const h = Math.ceil(top + 6);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, 12, ${h});`);
      if (linear && r.units !== 'in') init.push(`${view}.units(${javaString(r.units)});`);
      const frame = javaIdent(`${r.label} frame`, used);
      init.push(`KineticMechanismView.Ligament ${frame} = ${view}.root("Base", 6, 1).ligament("Frame", 3, 90).weight(10);`);
      init.push(`KineticMechanismView.Ligament ${part} = ${frame}.ligament(${name}, 0, 0).weight(6);`);
      loop.push(`// ${part}.length(measured).targetLength(target);${linear ? '' : ` // ${r.label} is in ${u}: scale it to inches first`}`);
    } else if (r.kind === 'arm' || r.kind === 'turret' || r.kind === 'servo') {
      const len = r.len && r.len > 0 ? r.len : 12;
      const size = Math.ceil(len * 2 + 4);
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, ${size}, ${size});`);
      init.push(`KineticMechanismView.Ligament ${part} = ${view}.root("Pivot", ${javaNumber(size / 2)}, ${javaNumber(size / 2)}).ligament(${name}, ${javaNumber(len)}, ${r.kind === 'turret' ? 90 : 0}).weight(6);`);
      const deg = isAngleUnits(r.units) ? (/^rad/i.test(r.units) ? 'Math.toDegrees(measured)' : /^rev/i.test(r.units) ? 'measured * 360' : 'measured') : 'measuredDeg';
      const tdeg = deg.replace('measured', 'target');
      if (r.kind === 'turret') loop.push(`// ${part}.angle(90 + ${deg}).targetAngle(90 + ${tdeg}); // top-down: forward is up`);
      else if (r.kind === 'servo') loop.push(`// ${part}.angle(position * 180); // the commanded position, 0 to 1, drawn as 0 to 180 degrees`);
      else loop.push(`// ${part}.angle(${deg}).targetAngle(${tdeg}); // 0 = horizontal, forward`);
    } else {
      init.push(`KineticMechanismView ${view} = Kinetic.mechanismView(${viewName}, 10, 10);`);
      init.push(`KineticMechanismView.Wheel ${part} = ${view}.root("Hub", 5, 5).wheel(${name}, 3);`);
      loop.push(`// ${part}.speed(measured)${r.kind === 'flywheel' ? '.targetSpeed(target)' : ''}; // in ${u}`);
    }
    loop.push(`${view}.send();`);
    init.push('');
  }
  if (!init.length) return '';
  while (init.length && init[init.length - 1] === '') init.pop();
  return [
    '// Mechanism views for the Kinetic dashboard, made by Kinetic\'s mechanism view card.',
    '// import com.kinetic.Kinetic;',
    '// import com.kinetic.KineticMechanismView;',
    '',
    '// In init(): build each view once.',
    ...init,
    '',
    '// In loop(): set the live values (fill in your own variables), then send.',
    ...loop,
    '',
  ].join('\n');
}
