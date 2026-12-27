// The app's one rule for finding robot data by ROLE: a topic the user picked wins; otherwise
// the topic with the role (within the widget's group, when it has one); otherwise the names older robot code and the
// simulator publish (ROLE_FALLBACK_NAMES); otherwise the widget's built-in name.  Plus group helpers for mechanisms,
// cameras, and shooters.  Pure: the only runtime import is shared/protocol.ts (with its .ts suffix, so node tests can
// load this file); hooks live in discover.ts and selectors.ts.
import {
  ROLE_FALLBACK_NAMES,
  findTopicByRole,
  roleGroups,
  roleMetaOf,
  type GainId,
  type RoleName,
  type TopicInfo,
  type TunableField,
} from '../../shared/protocol.ts';

export type TopicMap = Record<string, TopicInfo>;

/** Roles of a camera's topics (one group per camera). */
export const VISION_ROLES = ['visionValid', 'tx', 'ty', 'ta', 'tagIds', 'tagCount', 'tagId', 'visionStatus', 'visionPose'] as const;
/** The names, under a camera's prefix, that say whether it sees a target (0 or false: none), for robot code without roles. */
export const TARGET_SEEN_NAMES: readonly string[] = ['valid', 'tv'];
/**
 * Roles of a robot pose measured by vision, or fused from odometry and vision (never the main pose while another pose
 * exists): the camera pose, the camera's other pose (visionPoseAlt), and a pose estimator's output (fusedPose).
 */
export const VISION_POSE_ROLES: readonly string[] = ['visionPose', 'visionPoseAlt', 'fusedPose'];
/** Roles of a mechanism's closed loop. */
export const MECHANISM_ROLES = ['setpoint', 'measured', 'atTarget'] as const;
/** A mechanism group named like a shooter (for groups whose robot code does not say what they are). */
export const SHOOTER_GROUP_HINT = /(shoot|flywheel|launch|outtake|cannon|catapult)/i;

/** Mechanism groups (meta.group of 'measured' or 'setpoint' topics), sorted. */
export function mechanismGroups(topics: TopicMap): string[] {
  return roleGroups(topics, ['measured', 'setpoint']);
}

/** Camera groups (meta.group of any VISION_ROLES topic), sorted. */
export function visionGroups(topics: TopicMap): string[] {
  return roleGroups(topics, VISION_ROLES);
}

/** The mechanism type each group declares (meta.mech.type from describe(), lowercase), by lowercase group name. */
function declaredTypes(topics: TopicMap): Map<string, string> {
  const out = new Map<string, string>();
  for (const name in topics) {
    const { group, mech } = roleMetaOf(topics[name]);
    if (typeof group === 'string' && typeof mech?.type === 'string' && mech.type.trim()) out.set(group.toLowerCase(), mech.type.trim().toLowerCase());
  }
  return out;
}

/** Declared types that move to a position: never a flywheel, whatever the group is called ("ShooterHood"). */
const POSITION_TYPES: readonly string[] = ['lift', 'arm', 'turret', 'servo'];

/**
 * The shooter's mechanism group, else undefined.  What the robot code declares comes first, so a flywheel is found
 * under any name in any language: a group declared a flywheel (one named like a shooter wins among several), else the
 * first group (sorted) named like a shooter that is not declared something else.  A lone "Arm" group is not a shooter.
 */
export function shooterGroup(topics: TopicMap): string | undefined {
  const groups = mechanismGroups(topics);
  if (!groups.length) return undefined;
  const types = declaredTypes(topics);
  const typeOf = (g: string) => types.get(g.toLowerCase()) ?? '';
  const named = (g: string) => SHOOTER_GROUP_HINT.test(g);
  const flywheels = groups.filter((g) => typeOf(g) === 'flywheel');
  return flywheels.find(named) ?? flywheels[0] ?? groups.find((g) => named(g) && !POSITION_TYPES.includes(typeOf(g)));
}

/** The mechanism an automatic at-target card is about: the shooter's group when it sends one, else the first (sorted). */
export function atTargetGroup(topics: TopicMap): string | undefined {
  const groups = roleGroups(topics, ['atTarget']);
  const shooter = shooterGroup(topics)?.toLowerCase();
  return groups.find((g) => g.toLowerCase() === shooter) ?? groups[0];
}

/** A topic-name prefix as a group: "Limelight/" becomes "Limelight"; "" (or only slashes) becomes undefined. */
export function groupOfPrefix(prefix: string | null | undefined): string | undefined {
  const g = (prefix ?? '').trim().replace(/\/+$/, '').trim();
  return g || undefined;
}

/** The group of a topic: its meta.group, else its first name folder ("Shooter/VelocityTps" is "Shooter"), else undefined. */
export function topicGroup(topics: TopicMap, name: string): string | undefined {
  const g = roleMetaOf(topics[name]).group;
  if (typeof g === 'string' && g.trim()) return g;
  const i = name.indexOf('/');
  return i > 0 ? name.slice(0, i) : undefined;
}

export interface RoleTopicSpec {
  /** The topic the user typed or picked in the widget's settings ('' or undefined = automatic). */
  configured?: string | null;
  /** The widget's built-in default name (a configured value equal to it counts as automatic). */
  builtIn: string;
  role: RoleName;
  /** Groups to search in order; undefined means any group.  Default: [undefined]. */
  groups?: readonly (string | undefined)[];
  /** Names to try when no topic has the role.  Default: ROLE_FALLBACK_NAMES[role]. */
  fallbackNames?: readonly string[];
}

/** Which topic a widget reads, and why: the user's pick, a role match, a published name, or nothing published. */
export interface RoleTopicResult {
  name: string;
  via: 'user' | 'role' | 'name' | 'none';
}

/**
 * The ONE app rule.  A non-empty `configured` that differs from `builtIn` wins ('user').
 * Otherwise, for each group in order, the best topic with the role ('role').  Then the fallback names, kept only when
 * published ('name').  Then `builtIn` when published ('name').  Else `{ name: builtIn, via: 'none' }`.
 */
export function roleTopicFor(topics: TopicMap, spec: RoleTopicSpec): RoleTopicResult {
  const configured = (spec.configured ?? '').trim();
  if (configured && configured !== spec.builtIn) return { name: configured, via: 'user' };
  const groups = spec.groups && spec.groups.length ? spec.groups : [undefined];
  for (const g of groups) {
    const byRole = findTopicByRole(topics, spec.role, g);
    if (byRole) return { name: byRole, via: 'role' };
  }
  const fallbacks = spec.fallbackNames ?? (ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>)[spec.role] ?? [];
  for (const n of fallbacks) if (topics[n]) return { name: n, via: 'name' };
  if (spec.builtIn && topics[spec.builtIn]) return { name: spec.builtIn, via: 'name' };
  return { name: spec.builtIn, via: 'none' };
}

/** The battery voltage topic: role batteryVolts (any group), else "Robot/Battery". */
export function batteryTopic(topics: TopicMap): string {
  return roleTopicFor(topics, { builtIn: 'Robot/Battery', role: 'batteryVolts', groups: [undefined] }).name;
}

const GAIN_ORDER: readonly GainId[] = ['kP', 'kI', 'kD', 'kF'];

function sameName(a: string | undefined, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

/** 0..3 for a name ending in P, I, D, or F (kP, FLYWHEEL_P, PIDF_D, ...); 4 otherwise. */
function gainRankOfName(name: string): number {
  const i = ['P', 'I', 'D', 'F'].indexOf(name.slice(-1).toUpperCase());
  return i < 0 ? 4 : i;
}

/**
 * Controller gains of a mechanism group, best first: tunables with role 'gain' whose group's last segment equals
 * `group` (case-insensitive), ordered kP, kI, kD, kF by the name's last letter; then writable topics with role 'gain'
 * and meta.group = `group`, ordered by meta.gain, as "topic:<name>" ids.
 */
export function findRoleGains(byId: Record<string, TunableField>, topics: TopicMap, group: string): string[] {
  if (!group) return [];
  const tunables = Object.values(byId).filter(
    (f) => f.role === 'gain' && sameName(f.group.split(/[.$]/).pop(), group),
  );
  tunables.sort((a, b) => gainRankOfName(a.name) - gainRankOfName(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const out = tunables.map((f) => f.id);
  const gainTopics: TopicInfo[] = [];
  for (const name in topics) {
    const t = topics[name];
    const m = roleMetaOf(t);
    if (t.writable && m.role === 'gain' && sameName(m.group, group)) gainTopics.push(t);
  }
  const rank = (t: TopicInfo) => {
    const i = GAIN_ORDER.indexOf(roleMetaOf(t).gain as GainId);
    return i < 0 ? GAIN_ORDER.length : i;
  };
  gainTopics.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const t of gainTopics) out.push(`topic:${t.name}`);
  return out;
}

function idText(n: number): string | undefined {
  if (!Number.isFinite(n)) return undefined;
  return Number.isInteger(n) ? n.toFixed(0) : String(n);
}

/**
 * AprilTag ids from a tagIds value, as text: a number[] (integers without decimals; non-finite dropped), a string[]
 * (trimmed; empty dropped), a comma- or space-separated string, or a single number.  Anything else is [].
 */
export function tagIdList(v: unknown): string[] {
  if (typeof v === 'number') {
    const s = idText(v);
    return s === undefined ? [] : [s];
  }
  if (typeof v === 'string') return v.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'number') {
      const s = idText(x);
      if (s !== undefined) out.push(s);
    } else if (typeof x === 'string') {
      const s = x.trim();
      if (s) out.push(s);
    }
  }
  return out;
}
