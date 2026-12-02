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

/**
 * Kind-pose topics, best first: (1) poses without a vision role before vision poses; within each half (2) an
 * odometry pose first (meta.group set, and some topic of that group has role heading or chassisSpeeds), (3) the name
 * "Field/Robot", (4) shorter names, (5) A-Z.
 */
export function rankPoseTopics(topics: TopicMap): string[] {
  const odo = odometryGroups(topics);
  const rows: { name: string; vision: number; odometry: number; robot: number }[] = [];
  for (const name in topics) {
    const t = topics[name];
    if (t.kind !== 'pose') continue;
    const g = roleMetaOf(t).group;
    rows.push({
      name,
      vision: isVisionPose(t) ? 1 : 0,
      odometry: typeof g === 'string' && g && odo.has(g.toLowerCase()) ? 0 : 1,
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
