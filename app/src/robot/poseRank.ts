// Which robot pose is the "main" one (DEFAULT-TABS-SPEC section 2.7, with item 5's odometry criterion).  The Field
// widget, the Odometry view, and the default tabs' heading, speed, and position cards read it.  Pure (relative .ts
// imports only, so node tests can load it); discover.ts re-exports it with a hook.
import { resolveRoleTopic, roleMetaOf, type TopicInfo } from '../../shared/protocol.ts';
import { VISION_POSE_ROLES } from './roles.ts';

type TopicMap = Record<string, TopicInfo>;

function isVisionPose(t: TopicInfo): boolean {
  const role = roleMetaOf(t).role;
  return typeof role === 'string' && VISION_POSE_ROLES.includes(role);
}

/** Lowercase meta.group values that own a heading or chassisSpeeds topic (an odometry or drive group). */
function odometryGroups(topics: TopicMap): Set<string> {
  const out = new Set<string>();
  for (const name in topics) {
    const m = roleMetaOf(topics[name]);
    if ((m.role === 'heading' || m.role === 'chassisSpeeds') && typeof m.group === 'string' && m.group) out.add(m.group.toLowerCase());
  }
  return out;
}

const FIELD_PREFIX = 'Field/';

// --- f-pose --- (five features, decision 1): the actual (true) pose and its estimate. The actual pose is a kind-pose
// topic with the app-side role truthPose, else one named Field/Truth under any log folder ("Logs/Field/Truth"). It ranks
// after the other non-vision poses, so the ranked main pose is the estimate whenever there is one.

/** The app-side role of an actual (true) pose (no contract change: role strings are free-form meta). */
export const TRUTH_POSE_ROLE = 'truthPose';
/** The name of an actual pose without the role (the Kinetic simulator's, and G47's under any log folder). */
export const TRUTH_POSE_NAME = 'Field/Truth';
const ROBOT_POSE_NAME = 'Field/Robot';

const isTruthName = (name: string) => name === TRUTH_POSE_NAME || name.endsWith(`/${TRUTH_POSE_NAME}`);

/** true for an actual (true) pose topic: kind pose, with role truthPose or a Field/Truth name. */
export function isTruthPose(name: string, t: TopicInfo | undefined): boolean {
  if (!t || t.kind !== 'pose' || isVisionPose(t)) return false;
  return roleMetaOf(t).role === TRUTH_POSE_ROLE || isTruthName(name);
}

const byLengthThenName = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** The actual pose: the role truthPose first, then a Field/Truth name; the shortest name, then A-Z. */
export function truthPoseTopic(topics: TopicMap): string | undefined {
  const role: string[] = [];
  const named: string[] = [];
  for (const name in topics) {
    const t = topics[name];
    if (!isTruthPose(name, t)) continue;
    (roleMetaOf(t).role === TRUTH_POSE_ROLE ? role : named).push(name);
  }
  return role.sort(byLengthThenName)[0] ?? named.sort(byLengthThenName)[0];
}

/**
 * The estimate of an actual pose: Field/Robot beside a Field/Truth (the same log folder), else the best ranked pose that
 * is neither an actual pose nor a vision pose. Undefined when there is none.
 */
export function estimatePoseTopic(topics: TopicMap, truth: string): string | undefined {
  if (isTruthName(truth)) {
    const sibling = truth.slice(0, truth.length - TRUTH_POSE_NAME.length) + ROBOT_POSE_NAME;
    if (sibling !== truth && topics[sibling]?.kind === 'pose' && !isVisionPose(topics[sibling])) return sibling;
  }
  return rankPoseTopics(topics).find((n) => n !== truth && !isTruthPose(n, topics[n]) && !isVisionPose(topics[n]));
}
// --- end f-pose ---

/**
 * The odometry group a pose belongs to, lowercase: its meta.group; with no meta.group, the leaf X of "Field/X".
 * The fallback covers robots on a library before 1.4.0, whose odometry adapters (KineticAdapters pedro, roadRunner,
 * pinpoint, otos, ...) sent Field/X with only meta.frame (or the team's field meta) while X/HeadingDeg and X/Velocity
 * carry meta.group X.  It only counts when group X owns a heading or chassisSpeeds topic, which Kinetic Auto's
 * Field/Target and Field/AutoPose never do (no Target or AutoPose group publishes those roles), and it never moves a
 * pose across the vision half (rule 1 comes first).  An explicit meta.group always wins, so a pose whose group is
 * another name is never re-grouped by its name.
 */
function poseGroup(name: string, group: unknown): string | undefined {
  if (typeof group === 'string') return group ? group.toLowerCase() : undefined;
  if (group !== undefined && group !== null) return undefined;
  // "Field/" alone gives '', which no odometry group has (odometryGroups skips an empty group).
  return name.startsWith(FIELD_PREFIX) ? name.slice(FIELD_PREFIX.length).toLowerCase() : undefined;
}

/**
 * Kind-pose topics, best first: (1) poses without a vision role before vision poses, and an actual (true) pose after
 * the other poses without a vision role (f-pose); within each part (2) an odometry pose first (its group, meta.group or else the leaf of a "Field/X" name with no meta.group, has a topic
 * with role heading or chassisSpeeds), (3) the name "Field/Robot", (4) shorter names, (5) A-Z.
 */
export function rankPoseTopics(topics: TopicMap): string[] {
  const odo = odometryGroups(topics);
  const rows: { name: string; vision: number; odometry: number; robot: number }[] = [];
  for (const name in topics) {
    const t = topics[name];
    if (t.kind !== 'pose') continue;
    const g = poseGroup(name, roleMetaOf(t).group);
    rows.push({
      name,
      // 0: a pose without a vision role, 1: an actual (true) pose, 2: a vision pose
      vision: isVisionPose(t) ? 2 : isTruthPose(name, t) ? 1 : 0,
      odometry: g !== undefined && odo.has(g) ? 0 : 1,
      robot: name === 'Field/Robot' ? 0 : 1,
    });
  }
  rows.sort(
    (a, b) =>
      a.vision - b.vision ||
      a.odometry - b.odometry ||
      a.robot - b.robot ||
      a.name.length - b.name.length ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return rows.map((r) => r.name);
}

/** The main robot pose: the best ranked one (a vision pose only when it is the only pose). */
export function mainPoseTopic(topics: TopicMap): string | undefined {
  return rankPoseTopics(topics)[0];
}

/**
 * The pose the Field widget draws as a compare ghost by default: the visionPose topic (by role, else "Field/Vision"),
 * unless it is the main pose (a robot whose only pose is the vision pose draws it as main, with no ghost).
 */
export function autoCompareTopic(topics: TopicMap): string | undefined {
  const vision = resolveRoleTopic(topics, 'visionPose');
  return vision && vision !== mainPoseTopic(topics) ? vision : undefined;
}

// --- r3-posesrc --- (QB-G46, G47): the pose source of the 3D view. With no chooser it is automatic (f-pose): the actual
// pose is the main robot and its estimate the ghost, else the ranked main pose alone, so the 3D card pairs them without
// the 3D page open. The 3D page's pose source control (pages/field3d/PoseSourceControl.tsx) sets a chooser while it is
// mounted (Automatic: G47's Field/Truth and Field/Robot; or a pose topic the user picked). Only the 3D view reads it
// (field/3d/poseObjects.ts poseTopicsOf); the Field widget, the Odometry view, and the cards keep mainPoseTopic.

/** The 3D view's main pose and the second pose drawn as a dimmed copy of the robot (absent: none). */
export interface PoseSource3d {
  main?: string;
  ghost?: string;
  /** The main pose is the actual pose and the ghost its estimate (present only when true). */
  paired?: boolean;
}

/** The automatic 3D pose source: the actual pose with its estimate as the ghost, else the ranked main pose. */
export function autoPoseSource3d(topics: TopicMap): PoseSource3d {
  const truth = truthPoseTopic(topics);
  if (!truth) {
    const main = mainPoseTopic(topics);
    return main ? { main } : {};
  }
  const estimate = estimatePoseTopic(topics, truth);
  return estimate ? { main: truth, ghost: estimate, paired: true } : { main: truth };
}

let autoLast: { topics: TopicMap; out: PoseSource3d } | null = null;

let source3d: ((topics: TopicMap) => PoseSource3d) | null = null;

/** Sets (or clears, with null) the 3D view's pose source chooser. */
export function setPoseSource3d(choose: ((topics: TopicMap) => PoseSource3d) | null): void {
  source3d = choose;
}

/**
 * The 3D view's pose source: the chooser's main (else the ranked main pose) and its ghost (never the main); with no
 * chooser, the automatic one (`autoPoseSource3d`, kept for the same topics object).
 */
export function poseSource3d(topics: TopicMap): PoseSource3d {
  let chosen: PoseSource3d;
  if (source3d) chosen = source3d(topics) ?? {};
  else {
    if (autoLast?.topics !== topics) autoLast = { topics, out: autoPoseSource3d(topics) };
    chosen = autoLast.out;
  }
  const main = chosen.main && topics[chosen.main] ? chosen.main : mainPoseTopic(topics);
  const ghost = chosen.ghost && chosen.ghost !== main && topics[chosen.ghost] ? chosen.ghost : undefined;
  if (!ghost) return { main };
  return chosen.paired && main === chosen.main ? { main, ghost, paired: true } : { main, ghost };
}
// --- end r3-posesrc ---
