// Role binding for dashboard cards (DEFAULT-TABS-SPEC §2.1-§2.3).  A card that should find its data by itself saves
// its topic keys EMPTY and carries `config.roles`: one bind per key, naming a BIND_CATALOG entry.  At render the host
// (WidgetFrame) calls effectiveConfig(), which fills each empty key from the robot's topics (by role, then by the
// older names, then by a narrow name pattern or the robot's main pose) and returns a NEW config.  Nothing resolved is
// ever written to the store, so a layout file stays portable to any team's robot and layoutSignature() does not move
// when topics arrive.  A non-empty key is the user's choice and always wins.
//
// Also here: the edit lifecycle (pruneRoles, settleRoles, carryRoles) and configTopics(), the generic "which topics
// does this config name" reader behind widgetTopics().
//
// Pure (no React, no store, no DOM), so tests/roleBind.test.mjs and tests/roleEdit.test.mjs run it in node: keep the
// runtime imports relative, with the .ts suffix.  The type-only import of binding.tsx is erased at run time.
import {
  ROLE_FALLBACK_NAMES,
  roleGroups,
  roleMetaOf,
  topicsByRole,
  type TopicInfo,
  type TopicKind,
  type TopicType,
  type TunableField,
} from '../../shared/protocol.ts';
import { VISION_ROLES, topicGroup } from '../robot/roles.ts';
import { mainPoseTopic } from '../robot/poseRank.ts';
import type { Binding as WidgetBinding } from '../widgets/basic/binding.tsx';

/** Camera roles (one group per camera); the one copy lives in robot/roles.ts. */
export { VISION_ROLES };

// ------------------------------------------------------------------------------------------------ types

/** Config path that receives the result. */
export type RoleKey = 'topic' | 'binding' | `series.${number}.topic` | `items.${number}.topic`;

export type BindId =
  | 'battery'
  | 'loopTime'
  | 'status'
  | 'heading'
  | 'speed'
  | 'gamePiece'
  | 'vision'
  | 'tagCount'
  | 'position'
  | 'mechanism';

export interface RoleBind {
  key: RoleKey;
  /** BIND_CATALOG entry: roles, fallback names, last-resort steps. */
  bind: BindId;
  /** Picks one role of a multi-role entry: mechanism 'measured' | 'setpoint' | 'atTarget'; status 'status' | 'statusLevel'. */
  role?: string;
  /** meta.group to match (case-insensitive); '$first' = the first group (sorted) that has the bind's roles. */
  group?: string;
  /** Use the group of the topic found (or chosen) for that key; resolved after the key it names. */
  sameGroupAs?: RoleKey;
  /** 'tunable' (key 'binding' only): a declared, finite-range, writable TunableField with the role. */
  from?: 'topic' | 'tunable';
  /** Keep only writable topics (sliders and inputs). */
  writable?: boolean;
  /** Unresolved does not make the card unresolved (a graph line, a readout row). */
  optional?: boolean;
}

/** The same shape as Binding in widgets/basic/binding.tsx (this module cannot import a .tsx file at run time). */
export type Binding = { kind: 'topic'; name: string } | { kind: 'tunable'; id: string };

// `npm run typecheck` fails here if the two Binding types stop being assignable both ways.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const BINDING_TYPES_MATCH: Same<Binding, WidgetBinding> = true;
void BINDING_TYPES_MATCH;

export interface Resolution {
  /** A topic name; a Binding for the key 'binding'. */
  value: string | Binding;
  via: 'role' | 'name' | 'match' | 'pose' | 'tunable';
  /** The role that matched (via 'role' or 'tunable'), for the settings dialog's "found by role ..." line. */
  role?: string;
  /**
   * Extra settings for the object that holds the key (the config for 'topic' and 'binding', else the series or items
   * entry), e.g. { fromPose: true, units: 'rad' } for a heading read from a pose.
   */
  patch?: Record<string, unknown>;
  /**
   * Set by effectiveConfig() when it applied `patch`: the values those settings had before (undefined = absent), so
   * settleRoles() can put them back and a Save never bakes a patch into the layout.
   */
  unpatch?: Record<string, unknown>;
}

export interface RoleSource {
  topics: Record<string, TopicInfo>;
  /** By id (the store's tunableById); only binds with from: 'tunable' read it. */
  tunables?: Record<string, TunableField>;
}

export interface EffectiveConfig {
  /** A new object; the input is never changed. */
  config: Record<string, unknown>;
  /** 'user': every bound key is set (or there are no binds); 'unresolved': a required bind found nothing. */
  state: 'user' | 'resolved' | 'unresolved';
  /** The automatic (empty) keys and what each resolved to (null = nothing yet). */
  resolved: Map<RoleKey, Resolution | null>;
}

// ------------------------------------------------------------------------------------------------ catalog

/** How one kind of data is found (DEFAULT-TABS-SPEC §5).  The words for each entry live in slotHelp.ts. */
export interface BindEntry {
  id: BindId;
  /** Roles tried in order (a bind's `role` picks one). */
  roles: readonly string[];
  /** Names tried per role before ROLE_FALLBACK_NAMES[role]. */
  fallback?: Readonly<Record<string, readonly string[]>>;
  /** Value types accepted at every step. */
  types: readonly TopicType[];
  /** Topic kinds accepted at every step (absent = any). */
  kinds?: readonly TopicKind[];
  /** Last resort, step 3: a narrow name pattern ("Found automatically"). */
  match?: (name: string, t: TopicInfo) => boolean;
  /**
   * Last resort, step 4: the robot's main pose (robot/poseRank.ts), with these extra settings.  A main pose listed in
   * `names` is reported via 'name' (a known name, not a guess).
   */
  pose?: { patch?: Readonly<Record<string, unknown>>; names?: readonly string[] };
  /** Extra settings when found by role (from the topic's meta). */
  rolePatch?: (t: TopicInfo) => Record<string, unknown> | undefined;
  /** Extra settings when found by an older name. */
  namePatch?: Readonly<Record<string, unknown>>;
}

/** A topic name split into lowercase words at "/", "_", "-", ".", spaces, and camelCase ("Intake/hasSample" = "intake has sample"). */
export function nameWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s/_.\-]+/)
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

const GAME_PIECE_WORDS =
  /\b(?:has|holding|got|loaded|have) (?:game ?piece|piece|sample|specimen|artifact|ball|ring|pixel|cone|cube|element)s?\b|\bgame ?pieces?\b|\bbeam ?break\b/;

/** An unlabeled boolean that most likely says "the robot holds a game piece". */
export function looksLikeGamePiece(name: string): boolean {
  return GAME_PIECE_WORDS.test(nameWords(name));
}

/** A double whose last name part is heading, headingDeg, yaw, or yawDeg (any case; never a radian name). */
export function looksLikeHeading(name: string): boolean {
  const leaf = name.slice(name.lastIndexOf('/') + 1);
  return /^(?:heading|yaw)(?:deg)?$/i.test(leaf);
}

function headingUnits(t: TopicInfo): Record<string, unknown> | undefined {
  const u = roleMetaOf(t).units;
  if (typeof u !== 'string') return undefined;
  if (/^rad/i.test(u.trim())) return { units: 'rad' };
  if (/^(?:deg|°)/i.test(u.trim())) return { units: 'deg' };
  return undefined;
}

export const BIND_CATALOG: Readonly<Record<BindId, BindEntry>> = {
  battery: {
    id: 'battery',
    roles: ['batteryVolts'],
    fallback: { batteryVolts: ['Robot/Battery'] },
    types: ['double'],
  },
  loopTime: {
    id: 'loopTime',
    roles: ['loopTime'],
    fallback: { loopTime: ['Robot/LoopMs'] },
    types: ['double'],
  },
  status: {
    id: 'status',
    roles: ['status', 'statusLevel'],
    fallback: { status: ['Robot/Status'], statusLevel: ['Robot/StatusLevel'] },
    types: ['string'],
  },
  heading: {
    id: 'heading',
    roles: ['heading'],
    fallback: { heading: ['Drive/HeadingDeg'] },
    types: ['double', 'double[]'],
    match: (name, t) => t.type === 'double' && looksLikeHeading(name),
    pose: { patch: { fromPose: true, units: 'rad' } },
    rolePatch: headingUnits,
    namePatch: { units: 'deg' },
  },
  speed: {
    id: 'speed',
    roles: ['chassisSpeeds'],
    types: ['double[]'],
    // The robot-speed card differentiates a pose itself (poseSpeed in robot/poseTrail.ts).
    pose: {},
  },
  gamePiece: {
    id: 'gamePiece',
    roles: ['gamePiece'],
    types: ['boolean'],
    match: (name, t) => t.type === 'boolean' && looksLikeGamePiece(name),
  },
  vision: {
    id: 'vision',
    roles: ['visionValid'],
    fallback: { visionValid: ['Limelight/valid'] },
    types: ['boolean'],
  },
  tagCount: {
    id: 'tagCount',
    roles: ['tagCount'],
    fallback: { tagCount: ['Limelight/tagCount'] },
    types: ['double'],
  },
  position: {
    id: 'position',
    roles: [],
    types: ['double[]'],
    kinds: ['pose'],
    // The same pose the Field card draws (mainPoseTopic ranks an odometry pose, then Field/Robot, first), so the
    // position readout never disagrees with the field.  Field/Robot counts as a known name, not a guess.
    pose: { names: ['Field/Robot'] },
  },
  mechanism: {
    id: 'mechanism',
    roles: ['measured', 'setpoint', 'atTarget'],
    fallback: { measured: ['Shooter/VelocityTps'], setpoint: ['Shooter/TargetTps'], atTarget: ['Shooter/AtSpeed'] },
    types: ['double', 'boolean'],
  },
};

/** Every bind id, in catalog order. */
export const BIND_IDS = Object.keys(BIND_CATALOG) as BindId[];

export function isBindId(s: unknown): s is BindId {
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(BIND_CATALOG, s);
}

// ------------------------------------------------------------------------------------------------ config paths

type KeyPath = { field: 'topic' | 'binding' } | { field: 'series' | 'items'; index: number };

const LIST_KEY = /^(series|items)\.(\d{1,4})\.topic$/;

function parseKey(key: unknown): KeyPath | null {
  if (key === 'topic' || key === 'binding') return { field: key };
  if (typeof key !== 'string') return null;
  const m = LIST_KEY.exec(key);
  return m ? { field: m[1] as 'series' | 'items', index: Number(m[2]) } : null;
}

export function isRoleKey(key: unknown): key is RoleKey {
  return parseKey(key) !== null;
}

/** The saved value at a key (undefined when the path does not exist). */
export function readKey(config: Record<string, unknown>, key: RoleKey): unknown {
  const p = parseKey(key);
  if (!p) return undefined;
  if (!('index' in p)) return config[p.field];
  const list = config[p.field];
  if (!Array.isArray(list)) return undefined;
  const entry = list[p.index];
  return entry && typeof entry === 'object' ? (entry as Record<string, unknown>).topic : undefined;
}

/** The empty ("automatic") value of a key: '' or an empty topic binding. */
export function emptyValue(key: RoleKey): string | Binding {
  return key === 'binding' ? { kind: 'topic', name: '' } : '';
}

/** True when a key holds no choice: '' (or absent), or a binding with no name or id. */
export function isEmptyValue(key: RoleKey, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (key === 'binding') {
    if (typeof v !== 'object') return true;
    const b = v as { kind?: unknown; name?: unknown; id?: unknown };
    if (b.kind === 'tunable') return typeof b.id !== 'string' || !b.id.trim();
    return typeof b.name !== 'string' || !b.name.trim();
  }
  return typeof v !== 'string' || !v.trim();
}

/**
 * Writes `value` at `key` in `out` (a shallow copy the caller owns), copying any list and entry it changes, and merges
 * `patch` into the object that holds the key.  Returns the values the patched settings had before.
 */
function writeKey(out: Record<string, unknown>, key: RoleKey, value: unknown, patch?: Record<string, unknown>): Record<string, unknown> | undefined {
  const p = parseKey(key);
  if (!p) return undefined;
  let holder: Record<string, unknown>;
  if (!('index' in p)) {
    out[p.field] = value;
    holder = out;
  } else {
    const list = Array.isArray(out[p.field]) ? (out[p.field] as unknown[]).slice() : [];
    while (list.length <= p.index) list.push({ topic: '' });
    const prev = list[p.index];
    holder = { ...(prev && typeof prev === 'object' ? (prev as Record<string, unknown>) : {}), topic: value };
    list[p.index] = holder;
    out[p.field] = list;
  }
  if (!patch) return undefined;
  const before: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) {
    before[k] = holder[k];
    holder[k] = patch[k];
  }
  return before;
}

/** The object that holds a key's patch settings in `config` (read only), or undefined. */
function holderOf(config: Record<string, unknown>, key: RoleKey): Record<string, unknown> | undefined {
  const p = parseKey(key);
  if (!p) return undefined;
  if (!('index' in p)) return config;
  const list = config[p.field];
  const entry = Array.isArray(list) ? list[p.index] : undefined;
  return entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : undefined;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether two values of a key mean the same choice: both empty (absent, '', or a binding with no name or id), or the
 * same topic name, or the same binding (kind and name or id, in any property order).
 */
function sameKeyValue(key: RoleKey, a: unknown, b: unknown): boolean {
  const emptyA = isEmptyValue(key, a);
  const emptyB = isEmptyValue(key, b);
  if (emptyA || emptyB) return emptyA && emptyB;
  if (key !== 'binding') return a === b;
  const x = a as { kind?: unknown; name?: unknown; id?: unknown };
  const y = b as { kind?: unknown; name?: unknown; id?: unknown };
  return x.kind === y.kind && (x.kind === 'tunable' ? x.id === y.id : x.name === y.name);
}

/** The binds of a saved config: valid entries only (a key this app knows and a catalog bind), first per key. */
export function readRoles(config: Record<string, unknown> | null | undefined): RoleBind[] {
  const raw = config?.roles;
  if (!Array.isArray(raw)) return [];
  const out: RoleBind[] = [];
  const seen = new Set<string>();
  for (const b of raw) {
    if (!b || typeof b !== 'object') continue;
    const r = b as RoleBind;
    if (!isRoleKey(r.key) || !isBindId(r.bind) || seen.has(r.key)) continue;
    seen.add(r.key);
    out.push(r);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ resolution

type TopicMap = Record<string, TopicInfo>;

function byLengthThenName(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

function lower(s: string | undefined): string | undefined {
  return typeof s === 'string' ? s.toLowerCase() : undefined;
}

/** The topic name inside a resolved or chosen value, if it is one. */
function topicNameOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (v && typeof v === 'object' && (v as Binding).kind === 'topic') {
    const n = (v as { name?: unknown }).name;
    return typeof n === 'string' && n.trim() ? n : undefined;
  }
  return undefined;
}

/** The group of a resolved or chosen value: a topic's meta.group or first name folder; a tunable's last group part. */
function groupOfValue(src: RoleSource, v: unknown): string | undefined {
  const name = topicNameOf(v);
  if (name) return topicGroup(src.topics ?? {}, name);
  if (v && typeof v === 'object' && (v as Binding).kind === 'tunable') {
    const f = src.tunables?.[(v as { id: string }).id];
    const g = f?.group.split(/[.$]/).pop();
    return g || undefined;
  }
  return undefined;
}

/**
 * The first group for '$first': the first (sorted) meta.group of a topic with one of `roles`, else the name folder
 * of the first published older name of those roles ("Shooter" when Shooter/VelocityTps is published).
 */
function firstGroup(topics: TopicMap, entry: BindEntry, roles: readonly string[]): string | undefined {
  const g = roleGroups(topics, roles)[0];
  if (g) return g;
  const fallbacks = ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>;
  for (const role of roles) {
    for (const n of [...(entry.fallback?.[role] ?? []), ...(fallbacks[role] ?? [])]) {
      if (topics[n]) {
        const folder = topicGroup(topics, n);
        if (folder) return folder;
      }
    }
  }
  return undefined;
}

function wrap(b: RoleBind, name: string): string | Binding {
  return b.key === 'binding' ? { kind: 'topic', name } : name;
}

function fromTunable(src: RoleSource, roles: readonly string[], group: string | undefined): Resolution | null {
  const g = lower(group);
  const fields = Object.values(src.tunables ?? {}).filter(
    (f) =>
      !!f &&
      typeof f.role === 'string' &&
      roles.includes(f.role) &&
      f.declared === true &&
      Number.isFinite(f.min) &&
      Number.isFinite(f.max) &&
      !f.readOnly &&
      (g === undefined || (typeof f.group === 'string' && f.group.toLowerCase().endsWith(g))),
  );
  fields.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const f = fields[0];
  return f ? { value: { kind: 'tunable', id: f.id }, via: 'tunable', role: f.role } : null;
}

/**
 * Resolves one bind (DEFAULT-TABS-SPEC §2.1 rule 2): (1) a topic with the role (within the group); (2) the entry's
 * older names, then ROLE_FALLBACK_NAMES, kept only if published (and in the group); (3) the entry's name pattern;
 * (4) the robot's main pose.  The entry's types (and kinds) and `writable` filter every step.  `done` holds the keys
 * resolved before (for `sameGroupAs`); `chosen` holds keys the user set, which `sameGroupAs` may also follow.
 */
export function resolveBind(
  src: RoleSource,
  b: RoleBind,
  done: Map<RoleKey, Resolution | null>,
  chosen?: ReadonlyMap<RoleKey, unknown>,
): Resolution | null {
  const entry = isBindId(b.bind) ? BIND_CATALOG[b.bind] : undefined;
  if (!entry) return null;
  const topics: TopicMap = src.topics ?? {};
  const roles = b.role ? [b.role] : entry.roles;

  let group: string | undefined;
  if (b.sameGroupAs) {
    const dep = chosen?.has(b.sameGroupAs) ? chosen.get(b.sameGroupAs) : done.get(b.sameGroupAs)?.value;
    if (dep === undefined) return null;
    group = groupOfValue(src, dep);
    if (!group) return null;
  } else if (b.group === '$first') {
    group = firstGroup(topics, entry, roles);
  } else if (typeof b.group === 'string' && b.group.trim()) {
    group = b.group.trim();
  }

  if (b.from === 'tunable' && b.key === 'binding') return fromTunable(src, roles, group);

  const ok = (name: string): boolean => {
    const t = topics[name];
    if (!t || !entry.types.includes(t.type)) return false;
    if (entry.kinds && !entry.kinds.includes(t.kind as TopicKind)) return false;
    return !b.writable || t.writable === true;
  };
  // A topic's group is its meta.group, else its first name folder, at every step: so a role topic without meta.group
  // ("Lift/Goal" beside "Lift/Height") still pairs with its folder, as the older names do.
  const g = lower(group);
  const inGroup = (name: string): boolean => g === undefined || lower(topicGroup(topics, name)) === g;

  // (1) by role
  for (const role of roles) {
    for (const name of topicsByRole(topics, role)) {
      if (ok(name) && inGroup(name)) {
        const patch = entry.rolePatch?.(topics[name]);
        return { value: wrap(b, name), via: 'role', role, ...(patch ? { patch } : {}) };
      }
    }
  }
  // (2) by older names
  const fallbacks = ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>;
  const names: string[] = [];
  for (const role of roles) names.push(...(entry.fallback?.[role] ?? []), ...(fallbacks[role] ?? []));
  const tried = new Set<string>();
  for (const name of names) {
    if (tried.has(name)) continue;
    tried.add(name);
    if (ok(name) && inGroup(name)) {
      return { value: wrap(b, name), via: 'name', ...(entry.namePatch ? { patch: { ...entry.namePatch } } : {}) };
    }
  }
  // (3) by a narrow name pattern
  if (entry.match) {
    const hit = Object.keys(topics)
      .sort(byLengthThenName)
      .find((name) => ok(name) && inGroup(name) && entry.match!(name, topics[name]));
    if (hit) return { value: wrap(b, hit), via: 'match' };
  }
  // (4) the robot's main pose
  if (entry.pose) {
    const pose = mainPoseTopic(topics);
    if (pose && ok(pose)) {
      const via = entry.pose.names?.includes(pose) ? 'name' : 'pose';
      return { value: wrap(b, pose), via, ...(entry.pose.patch ? { patch: { ...entry.pose.patch } } : {}) };
    }
  }
  return null;
}

function resolveAll(src: RoleSource, binds: readonly RoleBind[], chosen: ReadonlyMap<RoleKey, unknown>): Map<RoleKey, Resolution | null> {
  const done = new Map<RoleKey, Resolution | null>();
  let pending = binds.filter((b, i) => binds.findIndex((o) => o.key === b.key) === i);
  while (pending.length) {
    const later: RoleBind[] = [];
    let progressed = false;
    for (const b of pending) {
      const dep = b.sameGroupAs;
      if (dep && dep !== b.key && !done.has(dep) && !chosen.has(dep) && pending.some((p) => p.key === dep)) {
        later.push(b);
        continue;
      }
      done.set(b.key, resolveBind(src, b, done, chosen));
      progressed = true;
    }
    if (!progressed) {
      // A sameGroupAs cycle: nothing in it can resolve.
      for (const b of later) done.set(b.key, null);
      break;
    }
    pending = later;
  }
  return done;
}

/** Resolves every bind (a key's dependents after the key they follow).  The map is keyed by config key. */
export function resolveRoles(src: RoleSource, roles: readonly RoleBind[]): Map<RoleKey, Resolution | null> {
  return resolveAll(src, roles, new Map());
}

/**
 * The config a card renders with: every empty bound key filled from the robot's topics (§2.1).  The input is never
 * changed.  State 'user' when every bound key is set (or the card has no binds), 'unresolved' when a bind without
 * `optional` found nothing, else 'resolved'.
 */
export function effectiveConfig(config: Record<string, unknown>, src: RoleSource): EffectiveConfig {
  const out: Record<string, unknown> = { ...config };
  const resolved = new Map<RoleKey, Resolution | null>();
  const binds = readRoles(config);
  if (!binds.length) return { config: out, state: 'user', resolved };

  const chosen = new Map<RoleKey, unknown>();
  const auto: RoleBind[] = [];
  for (const b of binds) {
    const v = readKey(config, b.key);
    if (isEmptyValue(b.key, v)) auto.push(b);
    else chosen.set(b.key, v);
  }
  if (!auto.length) return { config: out, state: 'user', resolved };

  const found = resolveAll(src, auto, chosen);
  let unresolved = false;
  for (const b of auto) {
    const r = found.get(b.key) ?? null;
    if (!r) {
      resolved.set(b.key, null);
      if (!b.optional) unresolved = true;
      continue;
    }
    const before = writeKey(out, b.key, r.value, r.patch);
    resolved.set(b.key, before ? { ...r, unpatch: before } : r);
  }
  return { config: out, state: unresolved ? 'unresolved' : 'resolved', resolved };
}

// ------------------------------------------------------------------------------------------------ topics of a config

function pushName(out: string[], v: unknown): void {
  if (typeof v === 'string' && v) out.push(v);
}

/**
 * The topic names a config names, in order, without empty ones: `topic`, `name`, each entry of `topics`, `series`,
 * and `items` (a string, or an object's `topic` or `name`), and a topic `binding`.  Reads the config as given: pass
 * the raw saved config for signatures, or effectiveConfig(...).config for what the card shows.
 */
export function configTopics(config: Record<string, unknown> | null | undefined): string[] {
  const out: string[] = [];
  if (!config || typeof config !== 'object') return out;
  pushName(out, config.topic);
  pushName(out, config.name);
  for (const k of ['topics', 'series', 'items']) {
    const list = config[k];
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      if (typeof e === 'string') pushName(out, e);
      else if (e && typeof e === 'object') {
        const o = e as { topic?: unknown; name?: unknown };
        if (typeof o.topic === 'string') pushName(out, o.topic);
        else pushName(out, o.name);
      }
    }
  }
  const b = config.binding as { kind?: unknown; name?: unknown } | undefined;
  if (b && typeof b === 'object' && b.kind === 'topic') pushName(out, b.name);
  return out;
}

// ------------------------------------------------------------------------------------------------ edit lifecycle (§2.3)

/**
 * Drops every bind whose key changed between the old and the new config (the user took that key over; a change back
 * to '' counts, and so does a list row that appeared or went away; an absent top-level key and '' are the same empty
 * key), and removes `roles` when it becomes empty.  Returns `next` itself when nothing was dropped.  Entries
 * this app version cannot read are kept as they are.
 */
export function pruneRoles(prev: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const raw = next?.roles;
  if (!Array.isArray(raw)) return next;
  const kept = raw.filter((b) => {
    const key = b && typeof b === 'object' ? (b as { key?: unknown }).key : undefined;
    if (!isRoleKey(key)) return true;
    const before = prev ?? {};
    // A list row that appeared or went away (a graph line removed) is a change even when both read as empty.
    const rowBefore = holderOf(before, key) !== undefined;
    const rowAfter = holderOf(next, key) !== undefined;
    return rowBefore === rowAfter && sameKeyValue(key, readKey(before, key), readKey(next, key));
  });
  if (kept.length === raw.length) return next;
  const out: Record<string, unknown> = { ...next };
  if (kept.length) out.roles = kept;
  else delete out.roles;
  return out;
}

/**
 * For Save in the settings dialog, which edits the effective config: every key whose value still equals what it
 * resolved to when the dialog opened goes back to empty, and that key's patch settings go back to their saved values
 * when they still equal the patch.  Keys the user changed keep their new value (pruneRoles then drops their binds).
 */
export function settleRoles(draftConfig: Record<string, unknown>, resolvedAtOpen: ReadonlyMap<RoleKey, Resolution | null>): Record<string, unknown> {
  let out: Record<string, unknown> | undefined;
  for (const [key, r] of resolvedAtOpen) {
    if (!r || !isRoleKey(key)) continue;
    const src = out ?? draftConfig;
    if (!sameKeyValue(key, readKey(src, key), r.value)) continue;
    out ??= { ...draftConfig };
    writeKey(out, key, emptyValue(key));
    if (!r.patch) continue;
    const holder = holderOf(out, key);
    if (!holder) continue;
    for (const k of Object.keys(r.patch)) {
      if (!sameValue(holder[k], r.patch[k])) continue;
      const before = r.unpatch?.[k];
      if (before === undefined) delete holder[k];
      else holder[k] = before;
    }
  }
  return out ?? draftConfig;
}

/** What carryRoles needs of the new widget definition. */
export interface CarryTarget {
  defaultConfig?: (topic?: undefined) => unknown;
}

/** The single key of a fresh config that a 'topic' bind can move to: binding (input widgets), topic, or a graph's first line. */
function singleKey(fresh: Record<string, unknown>, def: CarryTarget | undefined): RoleKey | null {
  let blank: Record<string, unknown> = {};
  try {
    const d = def?.defaultConfig?.(undefined);
    if (d && typeof d === 'object') blank = d as Record<string, unknown>;
  } catch {
    // A definition whose defaults need a topic: use the fresh config only.
  }
  const has = (k: string) => Object.prototype.hasOwnProperty.call(fresh, k) || Object.prototype.hasOwnProperty.call(blank, k);
  if (has('binding')) return 'binding';
  if (has('topic')) return 'topic';
  if (Array.isArray(fresh.series) && fresh.series.length > 0) return 'series.0.topic';
  return null;
}

/**
 * Keeps a card's binds across Show as.  `freshConfig` is the new type's config from makeInstance(); the result is that
 * config with the binds the new type can hold, each target key set empty.  A bind on 'topic' or 'binding' moves to the
 * new type's single topic key ('binding' for droppableInput types, else 'topic', else a graph's first series); a
 * tunable bind needs 'binding'.  A series or items bind stays only when the new config has that list.  Binds that
 * follow a dropped key, and all others the new type cannot hold, are dropped; `slot` is not carried.
 */
export function carryRoles(prevConfig: Record<string, unknown>, freshConfig: Record<string, unknown>, newDef?: CarryTarget): Record<string, unknown> {
  const out: Record<string, unknown> = { ...freshConfig };
  delete out.roles;
  const binds = readRoles(prevConfig);
  if (!binds.length) return out;
  const single = singleKey(freshConfig, newDef);
  const moved = new Map<RoleKey, RoleKey>();
  const carried: RoleBind[] = [];
  for (const b of binds) {
    let key: RoleKey | null;
    if (b.key === 'topic' || b.key === 'binding') {
      key = single;
      if (b.from === 'tunable' && key !== 'binding') key = null;
    } else {
      const p = parseKey(b.key);
      key = p && 'index' in p && Array.isArray(freshConfig[p.field]) ? b.key : null;
    }
    if (!key || carried.some((c) => c.key === key)) continue;
    moved.set(b.key, key);
    carried.push({ ...b, key });
  }
  const kept = carried.filter((b) => {
    if (!b.sameGroupAs) return true;
    const to = moved.get(b.sameGroupAs);
    if (!to) return false;
    b.sameGroupAs = to;
    return true;
  });
  if (!kept.length) return out;
  for (const b of kept) writeKey(out, b.key, emptyValue(b.key));
  out.roles = kept;
  return out;
}

// ------------------------------------------------------------------------------------------------ robot profiles (P20)
// Widget bindings by robot profile (FRC-SPEC §2.4 and §3.4, plan item 12 prerequisite P20): one team's two robots can
// name their topics differently, so a card's chosen topics are kept per robot profile id.  The card's own keys (topic,
// binding, series.N.topic, items.N.topic) are the DEFAULT_ROBOT_PROFILE's bindings, exactly as 1.x saves them, so every
// existing layout already is "migrated to default" and a 1.x app still reads it.  Another profile's choices live under
// config.profileBindings[<id>][<key>] and win over the card's own keys for that profile.  Nothing picks a profile other
// than the default yet (robot profiles come with plan S5), so 1.x renders exactly as before.

/** The robot profile every 1.x binding belongs to. */
export const DEFAULT_ROBOT_PROFILE = 'default';

/** The config key that holds other profiles' bindings. */
export const PROFILE_BINDINGS_KEY = 'profileBindings';

/** Profile id -> config key -> the chosen topic name (or Binding for the key 'binding'). */
export type ProfileBindings = Record<string, Partial<Record<RoleKey, string | Binding>>>;

/** The profileBindings of a config, cleaned: only objects of role keys; an empty result is null. */
function profileBindingsOf(config: Record<string, unknown>): ProfileBindings | null {
  const raw = config[PROFILE_BINDINGS_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: ProfileBindings = {};
  for (const [id, keys] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || !keys || typeof keys !== 'object' || Array.isArray(keys)) continue;
    const kept: Partial<Record<RoleKey, string | Binding>> = {};
    for (const [k, v] of Object.entries(keys as Record<string, unknown>)) {
      if (isRoleKey(k) && (typeof v === 'string' || (v && typeof v === 'object'))) kept[k] = v as string | Binding;
    }
    if (Object.keys(kept).length) out[id] = kept;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The config a card uses for a robot profile: the config itself for the default profile (or a profile with no choices of
 * its own), else a copy with that profile's choices written over the card's keys.  The input is never changed.
 */
export function configForProfile(config: Record<string, unknown>, profileId: string = DEFAULT_ROBOT_PROFILE): Record<string, unknown> {
  if (profileId === DEFAULT_ROBOT_PROFILE) return config;
  const mine = profileBindingsOf(config)?.[profileId];
  if (!mine) return config;
  const out: Record<string, unknown> = { ...config };
  for (const [k, v] of Object.entries(mine)) writeKey(out, k as RoleKey, v);
  return out;
}

/**
 * A copy of `config` with `value` chosen at `key` for a robot profile: the card's own key for the default profile,
 * config.profileBindings[profileId][key] for another (an empty value removes that profile's choice).
 */
export function setProfileBinding(config: Record<string, unknown>, profileId: string, key: RoleKey, value: string | Binding): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  if (profileId === DEFAULT_ROBOT_PROFILE) {
    writeKey(out, key, value);
    return out;
  }
  const all: ProfileBindings = { ...(profileBindingsOf(config) ?? {}) };
  const mine: Partial<Record<RoleKey, string | Binding>> = { ...(all[profileId] ?? {}) };
  if (isEmptyValue(key, value)) delete mine[key];
  else mine[key] = value;
  if (Object.keys(mine).length) all[profileId] = mine;
  else delete all[profileId];
  if (Object.keys(all).length) out[PROFILE_BINDINGS_KEY] = all;
  else delete out[PROFILE_BINDINGS_KEY];
  return out;
}

/**
 * The one-time storage migration of a card's bindings to robot profiles: bindings saved without a profile (every 1.x
 * card) are the default profile's, which is where they already are, so such a config comes back as the same object.
 * A config that holds choices under profileBindings.default (never written by Kinetic, but possible in a hand-edited
 * file) has them moved into the card's own keys; unreadable profileBindings are dropped.  Running it again changes
 * nothing.  dashboard/layoutPersistence.ts runs it on every card it loads (validateLayout), so the next save keeps the
 * migrated form.
 */
export function migrateProfileBindings(config: Record<string, unknown>): Record<string, unknown> {
  if (!(PROFILE_BINDINGS_KEY in config)) return config;
  const all = profileBindingsOf(config);
  const out: Record<string, unknown> = { ...config };
  const def = all?.[DEFAULT_ROBOT_PROFILE];
  if (def) {
    for (const [k, v] of Object.entries(def)) writeKey(out, k as RoleKey, v);
    delete all![DEFAULT_ROBOT_PROFILE];
  }
  if (all && Object.keys(all).length) out[PROFILE_BINDINGS_KEY] = all;
  else delete out[PROFILE_BINDINGS_KEY];
  return out;
}
