// Finding topics and tunables automatically, so widgets work with any team's code but default to sensible picks.
// Roles first (roles.ts and poseRank.ts: pure, re-exported here), legacy names second.
import { useMemo } from 'react';
import { roleGroups, type RoleName, type TopicInfo, type TopicKind, type TunableField } from '@shared/protocol';
import { useRobot } from './store';
import { progressTopicName } from '../field/routePlan';
import { rankPoseTopics } from './poseRank';
import { findRoleGains, roleTopicFor, type RoleTopicResult, type RoleTopicSpec, type TopicMap } from './roles';

export {
  MECHANISM_ROLES,
  SHOOTER_GROUP_HINT,
  VISION_POSE_ROLES,
  VISION_ROLES,
  batteryTopic,
  findRoleGains,
  groupOfPrefix,
  mechanismGroups,
  roleTopicFor,
  shooterGroup,
  tagIdList,
  topicGroup,
  visionGroups,
} from './roles';
export type { RoleTopicResult, RoleTopicSpec, TopicMap } from './roles';
export { autoCompareTopic, mainPoseTopic, rankPoseTopics } from './poseRank';

const SEP = '\u0001';

/** A per-topic-map cache: the topics object changes only when topics are announced or removed, not on values. */
function cachedOn<T>(fn: (topics: TopicMap) => T): (topics: TopicMap) => T {
  const cache = new WeakMap<TopicMap, T>();
  return (topics) => {
    if (cache.has(topics)) return cache.get(topics) as T;
    const v = fn(topics);
    cache.set(topics, v);
    return v;
  };
}

const rankedJoined = cachedOn((topics) => rankPoseTopics(topics).join(SEP));

/** Kind-pose topics ranked best first (rankPoseTopics), re-rendering only when the ranked list changes. */
export function useRankedPoseTopics(): string[] {
  const joined = useRobot((s) => rankedJoined(s.topics));
  return useMemo(() => (joined ? joined.split(SEP) : []), [joined]);
}

// roleGroups per topic map and role list (the selector runs on every value batch; the map changes far less often)
const roleGroupsCache = new WeakMap<TopicMap, Map<string, string>>();
function roleGroupsJoined(topics: TopicMap, roles: readonly RoleName[]): string {
  let byRoles = roleGroupsCache.get(topics);
  if (!byRoles) roleGroupsCache.set(topics, (byRoles = new Map()));
  const key = roles.join(SEP);
  let joined = byRoles.get(key);
  if (joined === undefined) byRoles.set(key, (joined = roleGroups(topics, roles).join(SEP)));
  return joined;
}

/** The distinct meta.group values of topics with any of these roles (sorted), re-rendering only when they change. */
export function useRoleGroups(roles: readonly RoleName[]): string[] {
  const joined = useRobot((s) => roleGroupsJoined(s.topics, roles));
  return useMemo(() => (joined ? joined.split(SEP) : []), [joined]);
}

/** roleTopicFor on the live topic map, memoized on the map and on the spec's values (not its identity). */
export function useRoleTopic(spec: RoleTopicSpec): RoleTopicResult {
  const topics = useRobot((s) => s.topics);
  const key = JSON.stringify([spec.configured ?? '', spec.builtIn, spec.role, spec.groups ?? null, spec.fallbackNames ?? null]);
  const specRef = useMemo(() => spec, [key]); // keyed on the values
  return useMemo(() => roleTopicFor(topics, specRef), [topics, specRef]);
}

/** Names of every topic of a kind, re-rendering only when that list changes. */
export function useTopicNamesOfKind(kind: TopicKind): string[] {
  return useTopicNames((t) => t.kind === kind);
}

/** Every topic name (sorted), re-rendering only when the set of names changes. */
export function useTopicNames(filter?: (t: TopicInfo) => boolean): string[] {
  const joined = useRobot((s) => {
    const out: string[] = [];
    for (const name in s.topics) if (!filter || filter(s.topics[name])) out.push(name);
    out.sort();
    return out.join(SEP);
  });
  return joined ? joined.split(SEP) : [];
}

/**
 * The progress of a route topic: the number on "<route>Step" (the index of the step running now), or undefined when it
 * is absent, not a number, or negative (not running).  Re-renders only when that number changes.
 */
export function useRouteProgress(routeTopic: string | undefined): number | undefined {
  const v = useRobot((s) => (routeTopic ? s.values[progressTopicName(routeTopic)] : undefined));
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/** Topic names under a prefix, e.g. "HW/" (includes names seen only in values). */
export function useNamesWithPrefix(prefix: string): string[] {
  const joined = useRobot((s) => {
    const set = new Set<string>();
    for (const name in s.topics) if (name.startsWith(prefix)) set.add(name);
    for (const name in s.values) if (name.startsWith(prefix)) set.add(name);
    return Array.from(set).sort().join(SEP);
  });
  return joined ? joined.split(SEP) : [];
}

/** Uses `configured` when set, else the auto list. */
export function pick(configured: string[] | null | undefined, auto: string[]): string[] {
  return configured && configured.length ? configured : auto;
}

/** First tunable whose field name is `name` (exact), preferring groups that contain `preferGroup`. */
export function findTunableByName(byId: Record<string, TunableField>, name: string, preferGroup?: string): TunableField | undefined {
  let found: TunableField | undefined;
  for (const id in byId) {
    const f = byId[id];
    if (f.name !== name) continue;
    if (!found) found = f;
    if (preferGroup && f.group.includes(preferGroup)) return f;
  }
  return found;
}

const SHOOTERISH = /SHOT|SHOOT|FLYWHEEL|LAUNCH/i;

/**
 * The shot table: a double[][] named SHOT_TABLE, else a double[][] named like a shooter's (SHOT, SHOOTER, FLYWHEEL,
 * LAUNCH), else a TABLE / LOOKUP double[][] in a shooter group.  An arm's or a lift's lookup table is not one.
 */
export function findShotTable(byId: Record<string, TunableField>): TunableField | undefined {
  const exact = findTunableByName(byId, 'SHOT_TABLE');
  if (exact) return exact;
  let inGroup: TunableField | undefined;
  for (const id in byId) {
    const f = byId[id];
    if (f.type !== 'double[][]') continue;
    if (SHOOTERISH.test(f.name)) return f;
    if (!inGroup && /TABLE|LOOKUP/i.test(f.name) && SHOOTERISH.test(f.group.split(/[.$]/).pop() ?? '')) inGroup = f;
  }
  return inGroup;
}

const GAIN_SUFFIXES = ['P', 'I', 'D', 'F'] as const;

/** Flywheel PIDF gains: FLYWHEEL..._P/_I/_D/_F, else SHOOTER..., else any *PIDF_P. */
export function findFlywheelPidf(byId: Record<string, TunableField>): string[] {
  const fields = Object.values(byId).filter((f) => f.type === 'double' || f.type === 'float' || f.type === 'int');
  const tryPattern = (pre: RegExp) => {
    const out: string[] = [];
    for (const s of GAIN_SUFFIXES) {
      const f = fields.find((x) => pre.test(x.name) && new RegExp(`(^|_)(PIDF_|PID_|K)?${s}$`, 'i').test(x.name));
      if (f) out.push(f.id);
    }
    return out;
  };
  for (const pre of [/FLYWHEEL/i, /SHOOTER|LAUNCH/i, /PIDF/i]) {
    const r = tryPattern(pre);
    if (r.length >= 2) return r;
  }
  return [];
}

/** Flywheel gains: findFlywheelPidf named like a flywheel, shooter, or launcher (not any PIDF, such as an arm's). */
export function hasFlywheelGains(byId: Record<string, TunableField>): boolean {
  const ids = findFlywheelPidf(byId);
  return ids.length >= 2 && ids.every((id) => /FLYWHEEL|SHOOTER|LAUNCH/i.test(byId[id]?.name ?? ''));
}

/**
 * Controller gains of a mechanism group, best first: findRoleGains (tunables with role 'gain' in the group, then
 * writable 'gain' topics of the group as "topic:<name>" ids); for a flywheel with none, findFlywheelPidf.
 */
export function findGains(byId: Record<string, TunableField>, topics: TopicMap, group: string, opts: { flywheel?: boolean } = {}): string[] {
  const byRole = group ? findRoleGains(byId, topics, group) : [];
  if (byRole.length || !opts.flywheel) return byRole;
  return findFlywheelPidf(byId);
}

/** Scores how likely a tunable is a control gain (for the gain picker's ordering). */
export function gainScore(f: TunableField): number {
  if (!['double', 'float', 'int', 'long'].includes(f.type)) return 0;
  if (f.role === 'gain') return 6;
  const n = f.name.toUpperCase();
  if (/PIDF?_?[PIDF]$/.test(n)) return 5;
  if (/(^|_)K_?[PIDFSVA]$/.test(n) || /^K[PIDFSVA]$/.test(n)) return 4;
  if (/_[PIDF]$/.test(n) || /(^|_)K[PIDFSVA](_|$)/.test(n)) return 3;
  if (/GAIN|PID|FEEDFORWARD|KP|KI|KD|KF|KS|KV/.test(n)) return 2;
  return 1;
}

/** String tunables in groups ending with ".Hardware" (or "Hardware"/"HardwareNames"): the device names the code expects. */
export function expectedDeviceNames(groups: { name: string; fields: TunableField[] }[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    const last = g.name.split(/[.$]/).pop() ?? g.name;
    if (!/^Hardware(Names|Map|Config)?$/i.test(last)) continue;
    for (const f of g.fields) {
      if (f.type === 'string' && typeof f.value === 'string' && f.value.trim() && !out.includes(f.value)) out.push(f.value);
    }
  }
  return out;
}
