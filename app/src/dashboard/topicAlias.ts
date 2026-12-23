// The topic a card most likely means when the one it names is not on this robot: a layout made for other robot code
// names "Robot/HeadingDeg", and this robot sends "Drive/HeadingDeg".  It is only ever a suggestion ("Use
// Drive/HeadingDeg" on the card, one undoable click); nothing is rebound by itself.
//
// Pure (no React, no store, no DOM), so tests/topicAlias.test.mjs runs it in node: keep the runtime imports relative,
// with the .ts suffix.
import { editDistance } from '../lib/text.ts';
import { ROLE_FALLBACK_NAMES, roleMetaOf, type TopicInfo } from '../../shared/protocol.ts';

const leafOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1);
const folderOf = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf('/')));
const fold = (s: string): string => s.trim().toLowerCase();

/** The group of a topic the robot sends: the one its code names, else its name's whole folder path. */
function groupOf(t: TopicInfo): string {
  const g = roleMetaOf(t).group;
  return fold(typeof g === 'string' && g.trim() ? g : folderOf(t.name));
}

/** The role a last name part usually stands for ("LoopMs" is the loop time), else undefined. */
function roleOfLeaf(leaf: string): string | undefined {
  for (const [role, names] of Object.entries(ROLE_FALLBACK_NAMES)) if (names?.some((n) => fold(leafOf(n)) === fold(leaf))) return role;
  return undefined;
}

/** Values a robot has one of, and the groups that hold them: a mechanism's own heading or status is not the robot's. */
const ROBOT_ROLES: readonly string[] = ['heading', 'batteryVolts', 'loopTime', 'status', 'statusLevel', 'robotSize', 'fusedPose'];
const ROBOT_GROUPS: readonly string[] = ['robot', 'drive', 'drivetrain', 'drivebase', 'chassis', 'imu', 'odometry', 'field', 'kinetic'];

/** "ShooterSubsystem" and "shooters" are nearly "Shooter"; "Lift2" is not "Lift1". */
const looseGroup = (g: string): string =>
  g
    .replace(/[^a-z0-9/]/g, '')
    .replace(/(subsystem|mechanism)$/, '')
    .replace(/s$/, '');

/** The units a last name part ends in ("VelocityTps"), else undefined. */
const LEAF_UNITS: readonly [RegExp, string][] = [
  [/Tps$/, 'ticks/s'],
  [/Rpm$/, 'rpm'],
  [/Deg$/, 'deg'],
  [/Rad$/, 'rad'],
  [/In$/, 'in'],
  [/Volts$/, 'v'],
  [/Amps$/, 'a'],
  [/Ms$/, 'ms'],
];

function unitsAgree(leaf: string, t: TopicInfo): boolean {
  const units = roleMetaOf(t).units;
  return !units || LEAF_UNITS.find(([re]) => re.test(leaf))?.[1] === fold(units);
}

const only = (list: readonly TopicInfo[]): string | null => (list.length === 1 ? list[0].name : null);

/**
 * The one topic that can stand in for `pinned`, or null.  Never one of another mechanism: within the same group, the same
 * last name part, else the role that `pinned` is the usual name of.  For a card that only shows a value, also the
 * robot's own heading, battery, or loop time under another name, and a group with nearly the same name when the last
 * name part, the role, and the units agree.  Two or more candidates give no suggestion.  `wantWritable` is for a card
 * that sends its value to the robot: it is only offered an input of the same group.
 */
export function aliasFor(pinned: string, topics: Readonly<Record<string, TopicInfo>>, wantWritable = false): string | null {
  if (!pinned || topics[pinned]) return null;
  const leaf = leafOf(pinned);
  const group = fold(folderOf(pinned));
  const role = roleOfLeaf(leaf);
  const usable = Object.values(topics).filter((t) => t && (!wantWritable || t.writable));
  const byLeaf = (list: readonly TopicInfo[]) => list.filter((t) => fold(leafOf(t.name)) === fold(leaf));
  const byRole = (list: readonly TopicInfo[]) => (role ? list.filter((t) => roleMetaOf(t).role === role && !!t.writable === wantWritable) : []);
  const best = (list: readonly TopicInfo[]) => {
    const same = byLeaf(list);
    return same.length ? same : byRole(list);
  };

  const own = group ? best(usable.filter((t) => groupOf(t) === group)) : [];
  if (own.length || wantWritable) return only(own);
  if (role && ROBOT_ROLES.includes(role) && ROBOT_GROUPS.includes(group)) {
    const same = byLeaf(usable.filter((t) => ROBOT_GROUPS.includes(groupOf(t))));
    return only(same.length ? same : byRole(usable));
  }
  if (!group || !role) return null;
  return only(byLeaf(usable).filter((t) => looseGroup(groupOf(t)) === looseGroup(group) && roleMetaOf(t).role === role && unitsAgree(leaf, t)));
}

/**
 * Names that look like what was typed, best first (at most two): the same name or last name part in other capitals or
 * without its group, a name that contains it, then a last name part a letter or two off (two only in a long one).
 */
export function similarTopics(typed: string, names: readonly string[]): string[] {
  const t = fold(typed);
  if (t.length < 3) return [];
  const leaf = leafOf(t);
  const rank = (name: string): number => {
    const n = fold(name);
    const l = leafOf(n);
    if (n === t) return 0;
    if (l === leaf) return 1;
    if (n.includes(t)) return 2;
    return leaf.length >= 4 && editDistance(leaf, l) <= (leaf.length >= 8 ? 2 : 1) ? 3 : Infinity;
  };
  return names
    .map((name) => ({ name, r: rank(name) }))
    .filter((x) => x.r < Infinity)
    .sort((a, b) => a.r - b.r || a.name.localeCompare(b.name))
    .slice(0, 2)
    .map((x) => x.name);
}

/** Settings that say what a value is or how far it goes: they belong to the topic, not to the card. */
const UNIT_KEYS = ['units'] as const;
const RANGE_KEYS = ['min', 'max', 'step', 'divisions'] as const;
const LIMIT_KEYS = ['warnBelow', 'errBelow', 'warnAbove', 'errAbove'] as const;

/**
 * A card that names the topic `from`, pointed at `to`, or null when it does not name it.  `fresh` is the card type's
 * default config for `to`.  What the card said about the old topic goes: the title, units, range, and limits come from
 * the new one.  Under the same last name part the value is the same kind, so a card that only shows it keeps those the
 * new topic does not declare.  A control always takes its range from the new topic.
 */
export function pointCardAt(
  card: { title: string; config: Record<string, unknown> },
  from: string,
  to: TopicInfo,
  fresh: Record<string, unknown>,
): { title: string; config: Record<string, unknown> } | null {
  const swapped = replaceTopicIn(card.config, from, to.name);
  if (swapped === card.config) return null;
  const sameValue = fold(leafOf(from)) === fold(leafOf(to.name));
  const meta = (to.meta ?? {}) as Record<string, unknown>;
  const clean = (o: Record<string, unknown>, defaults: Record<string, unknown>, control: boolean): Record<string, unknown> => {
    const out = { ...o };
    for (const k of [...UNIT_KEYS, ...RANGE_KEYS, ...LIMIT_KEYS]) {
      if (!(k in out)) continue;
      if (meta[k] == null && sameValue && !control) continue;
      const v = meta[k] ?? defaults[k];
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out;
  };
  const title = sameValue ? card.title : leafOf(to.name);
  const single = Object.values(card.config).includes(from) || (card.config.binding as { name?: unknown } | undefined)?.name === from;
  if (single) return { title, config: clean(swapped, fresh, 'binding' in card.config) };
  const config = { ...swapped };
  let alone = true;
  for (const [k, v] of Object.entries(card.config)) {
    if (!Array.isArray(v) || !v.length) continue;
    if (v.length > 1) alone = false;
    config[k] = (swapped[k] as unknown[]).map((e, i) => {
      if (e === v[i] || !e || typeof e !== 'object') return e;
      const row = clean(e as Record<string, unknown>, {}, !!to.writable);
      if (!sameValue && 'label' in row) row.label = leafOf(to.name);
      return row;
    });
  }
  return { title: alone ? title : card.title, config };
}
/**
 * A card's config with every place that names the topic `from` naming `to` instead: any setting that is that name, the
 * entries of its lists (`topics`, `series`, `items`), and a topic `binding`.  The same object when nothing names it.
 */
export function replaceTopicIn(config: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  if (!from || from === to) return config;
  let changed = false;
  const swap = (v: unknown): unknown => {
    if (v !== from) return v;
    changed = true;
    return to;
  };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    if (k === 'roles') out[k] = v;
    else if (Array.isArray(v))
      out[k] = v.map((e: unknown) => {
        if (!e || typeof e !== 'object' || Array.isArray(e)) return swap(e);
        const o = e as Record<string, unknown>;
        if (o.topic === from) return { ...o, topic: swap(o.topic) };
        return typeof o.topic !== 'string' && o.name === from ? { ...o, name: swap(o.name) } : e;
      });
    else if (k === 'binding' && v && typeof v === 'object' && (v as { kind?: unknown }).kind === 'topic')
      out[k] = { ...v, name: swap((v as { name?: unknown }).name) };
    else out[k] = swap(v);
  }
  return changed ? out : config;
}
