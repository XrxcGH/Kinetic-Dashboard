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
 * Kind-pose topics, best first: (1) poses without a vision role before vision poses; within each half (2) an
 * odometry pose first (its group, meta.group or else the leaf of a "Field/X" name with no meta.group, has a topic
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
      vision: isVisionPose(t) ? 1 : 0,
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

// --- r3-posesrc --- (QB-G46, G47): the pose source of the 3D view. The rank above stays the default; the 3D page's
// pose source control (pages/field3d/PoseSourceControl.tsx) may set a chooser for the main robot and the ghost drawn
// with the robot model (Automatic: G47's Field/Truth and Field/Robot; or a pose topic the user picked). Only the 3D
// view reads it (field/3d/poseObjects.ts poseTopicsOf); the Field widget, the Odometry view, and the cards keep
// mainPoseTopic.

/** The 3D view's main pose and the second pose drawn as a dimmed copy of the robot (absent: none). */
export interface PoseSource3d {
  main?: string;
  ghost?: string;
}

let source3d: ((topics: TopicMap) => PoseSource3d) | null = null;

/** Sets (or clears, with null) the 3D view's pose source chooser. */
export function setPoseSource3d(choose: ((topics: TopicMap) => PoseSource3d) | null): void {
  source3d = choose;
}

/** The 3D view's pose source: the chooser's main (else the ranked main pose) and its ghost (never the main). */
export function poseSource3d(topics: TopicMap): PoseSource3d {
  const chosen = source3d?.(topics) ?? {};
  const main = chosen.main && topics[chosen.main] ? chosen.main : mainPoseTopic(topics);
  const ghost = chosen.ghost && chosen.ghost !== main && topics[chosen.ghost] ? chosen.ghost : undefined;
  return ghost ? { main, ghost } : { main };
}
// --- end r3-posesrc ---
