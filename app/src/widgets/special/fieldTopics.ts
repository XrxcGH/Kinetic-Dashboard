// The robot topics a field view shows: which ones (useFieldTopics), what kind each is, how it is named, and when a new
// value needs a redraw.
import { AUTO_TOPICS, roleMetaOf, type FieldOverlay, type TopicInfo } from '@shared/protocol';
import { frameHeadingToPedro, fromFrame, type Frame } from '../../field/fieldView';
import { poseKindLabel, type PedroPose, type PoseKind } from '../../field/poseStyle';
import { fusedDecisionTopic, poseTags, progressTopicName, resolveTagsTopic, tagsFromValue } from '../../field/routePlan';
import { useFieldProject } from '../../field/projectInfo';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { deg, fx, numArray, wrapDeg } from '../../lib/num';
import { pick, useRankedPoseTopics, useTopicNames, useTopicNamesOfKind } from '../../robot/discover';
import { VISION_POSE_ROLES } from '../../robot/roles';
import { useRobot } from '../../robot/store';
import {
  displayFrameOf, fieldOverlayTopics, fieldPoseTopics, ghostCaptureAgeTopic, ghostValidTopic, overlayPrefixOf, projectFootprint, resolveFieldConfig, topicFrameOf, type FieldConfig, type ResolvedFieldConfig,
} from './fieldConfig';
import { useAppRobotExtents, useCompareTopic } from './FieldSettings';

export type RobotState = ReturnType<typeof useRobot.getState>;

/** How to publish a pose, for the empty state and the screen reader readout. */
export const POSE_HINT =
  'Publish one from the robot code: Kinetic.pose("Robot", x, y, headingRad) in the OpMode loop, and Kinetic.setFieldFrame("pedro") or ("ftc") to name its frame. See Robot API in Help.';

/** The topic lists of a field view. */
export interface FieldTopics {
  /** Drawn as robots; the first is the main pose. */
  poseTopics: string[];
  pathTopics: string[];
  overlayTopics: string[];
  /** The routes shown (none when routes are hidden). */
  routeTopics: string[];
  allRouteTopics: string[];
  /** The vision pose drawn as the ghost. */
  compareTopic: string | undefined;
  /** Target poses, drawn as dashed outlines. */
  targetTopics: string[];
}

/** The topics a live field view also draws or reads out. */
export interface LiveTopics extends FieldTopics {
  errorTopics: string[];
  truthTopic: string | undefined;
  /** The actual pose and its estimate, when the drawn poses have both. */
  posePair: { truth: string; estimate: string } | null;
  /** The pose estimators' outputs, drawn as traces (fusedTrace.ts). */
  fusedTopics: string[];
}

/** The card's config with the app's defaults and the Auto Builder project's robot filled in. */
export function useResolvedFieldConfig(raw: FieldConfig): ResolvedFieldConfig {
  const [appDefaults] = useFieldAppDefaults();
  const fp = useFieldProject();
  const appExtents = useAppRobotExtents();
  return resolveFieldConfig(raw, appDefaults, projectFootprint(fp.project), appExtents);
}

/** The topics this config shows. The main pose is the best ranked one: an odometry pose before a planned or vision pose. */
export function useFieldTopics(config: ResolvedFieldConfig): FieldTopics {
  const compareTopic = useCompareTopic(config.compareTopic, config.poseTopics);
  const rankedPoses = useRankedPoseTopics();
  const topicMap = useRobot((s) => s.topics);
  const autoPaths = useTopicNamesOfKind('path');
  const autoOverlays = useTopicNamesOfKind('field');
  const layerOverlays = useTopicNames(isOverlayLayerTopic);
  const autoRoutes = useTopicNamesOfKind('route');
  const allRouteTopics = pick(config.routeTopics, autoRoutes);
  // a target is drawn as a dashed outline, so it is never one of the robots, even in a typed pose list
  const targetTopics = useTopicNames(isTargetPoseTopic);
  return {
    poseTopics: fieldPoseTopics(config.poseTopics, rankedPoses, compareTopic, topicMap).filter((n) => !targetTopics.includes(n)),
    pathTopics: pick(config.pathTopics, autoPaths),
    overlayTopics: fieldOverlayTopics(pick(config.overlayTopics, autoOverlays), layerOverlays),
    routeTopics: config.showRoute ? allRouteTopics : [],
    allRouteTopics,
    compareTopic,
    targetTopics,
  };
}

/**
 * The main pose's tag count: the pose's 4th value when it has one, else the tags topic (the setting, else
 * Limelight/tagCount, else Limelight/valid); undefined = unknown.
 */
export function readTags(st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> }, pose: readonly number[], setting: string, main?: string): number | undefined {
  const t = poseTags(pose);
  if (t != null) return t;
  const topic = resolveTagsTopic(st.topics, setting, main);
  return topic ? tagsFromValue(st.values[topic]) : undefined;
}

/** A pose topic's label: its last part, or the last two for a ".../Robot" topic ("Vision/Robot"). */
export function poseLabel(name: string) {
  const parts = name.split('/');
  return parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'robot' ? parts.slice(-2).join('/') : parts[parts.length - 1];
}

/** A field overlay topic's value (an object or JSON text), or undefined when it is not one. */
export function overlayOf(val: unknown): FieldOverlay | undefined {
  let ov: unknown = val;
  if (typeof val === 'string') {
    try {
      ov = JSON.parse(val);
    } catch {
      return undefined;
    }
  }
  return isOverlay(ov) ? ov : undefined;
}

/** A parsed FieldOverlay: an `ops` list, or an FTC Dashboard `canvas` list (whose `ops` may be left out). */
function isOverlay(ov: unknown): ov is FieldOverlay {
  if (!ov || typeof ov !== 'object') return false;
  const o = ov as Partial<FieldOverlay>;
  return Array.isArray(o.ops) || Array.isArray(o.canvas);
}

/** Topics with an overlay layer of their own (role fieldOverlay and a prefix): each prefix gets a toggle. */
const isOverlayLayerTopic = (t: TopicInfo) => !!overlayPrefixOf(t);

/** A follower's target pose (kind pose, role targetPose): drawn as a dashed outline, never as a robot. */
const isTargetPoseTopic = (t: TopicInfo) => t.kind === 'pose' && roleMetaOf(t).role === 'targetPose';
/** A follower's pose error (role poseError: [x, y, heading] of the target, relative to the robot): a readout row. */
export const isPoseErrorTopic = (t: TopicInfo) => roleMetaOf(t).role === 'poseError';

/**
 * The group a pose, target, or error topic belongs to: its meta.group, else the folder of "Field/<group>/Target" or
 * "<group>/Error", else the leaf without a "Target" or "Error" ending (Pedro's "Field/<poseName>Target").
 */
export function topicGroupOf(name: string, t: TopicInfo | undefined): string {
  const g = t?.meta?.group;
  if (typeof g === 'string' && g.trim()) return g.trim();
  const parts = name.split('/').filter((x) => x && x !== 'Field');
  if (parts.length > 1) return parts[parts.length - 2];
  return (parts[0] ?? '').replace(/(Target|Error)$/, '');
}

/**
 * One readout row of a pose error (role poseError, `[x, y, heading]`, meta.units like "in, in, rad", meta.relative
 * "robot" unless it says "field"): how far off and which way, in the topic's units, the heading in degrees.
 */
export function poseErrorText(group: string, e: readonly number[], t: TopicInfo | undefined): string {
  const units = typeof t?.meta?.units === 'string' ? t.meta.units.split(',').map((u) => u.trim()) : [];
  const u = units[0] || 'in';
  const hu = (units[2] ?? 'rad').toLowerCase();
  const head = e.length > 2 && Number.isFinite(e[2]) ? (hu.startsWith('deg') || hu === '°' ? e[2] : deg(e[2])) : null;
  const frame = t?.meta?.relative === 'field' ? 'field frame' : 'robot frame';
  const who = group ? `${group} pose error` : 'Pose error';
  const along = `${fx(Math.hypot(e[0], e[1]))} ${u} (x ${fx(e[0])} ${u}, y ${fx(e[1])} ${u}, ${frame})`;
  return head == null ? `${who}: ${along}` : `${who}: ${along}, heading ${fx(wrapDeg(head))}°`;
}

/** The same error in a few words for the status line: "Pedro pose error 1.2 in". */
export function poseErrorShort(group: string, e: readonly number[], t: TopicInfo | undefined): string {
  const u = (typeof t?.meta?.units === 'string' && t.meta.units.split(',')[0].trim()) || 'in';
  return `${group ? `${group} pose error` : 'Pose error'} ${fx(Math.hypot(e[0], e[1]))} ${u}`;
}

/** The readout frame right now (with 'auto': the main pose topic's frame). */
export function displayFrame(c: ResolvedFieldConfig, t: FieldTopics, st: RobotState): Frame {
  const main = t.poseTopics[0];
  return displayFrameOf(c.frame, main ? st.topics[main] : undefined);
}

/** A pose topic's value in the drawing (Pedro) frame, or null while it has none. */
export function pedroPose(c: ResolvedFieldConfig, st: RobotState, name: string | undefined, S: number): PedroPose | null {
  const p = name ? numArray(st.values[name]) : undefined;
  if (!name || !p || p.length < 2) return null;
  const frame = topicFrameOf(st.topics[name], c.frame);
  const [x, y] = fromFrame(frame, S, p[0], p[1]);
  return { x, y, h: frameHeadingToPedro(frame, p[2] ?? 0) };
}

/** What a drawn pose is (its label's first word): the actual pose, a camera's, or the robot's own main one. */
function kindOf(name: string, t: LiveTopics, st: RobotState): PoseKind | null {
  if (name === t.truthTopic) return 'actual';
  const role = st.topics[name]?.meta?.role;
  if (name === t.compareTopic || (typeof role === 'string' && VISION_POSE_ROLES.includes(role))) return 'measured';
  return name === (t.posePair?.estimate ?? t.poseTopics[0]) ? 'estimate' : null;
}

/** A pose's label with its kind ("Estimate · Field/Robot"); on a small field the kind alone. */
export function kindLabel(name: string, t: LiveTopics, st: RobotState, short = false): string {
  const kind = kindOf(name, t, st);
  return kind ? poseKindLabel(kind, short ? undefined : poseLabel(name)) : poseLabel(name);
}

/**
 * True when the new robot state changes what this view draws. Only its own topics count: the store's values object changes
 * on every flush (about 50 Hz), even when only unrelated telemetry moved.
 */
export function fieldDataChanged(s: RobotState, p: RobotState, c: ResolvedFieldConfig, t: LiveTopics): boolean {
  if (s.topics !== p.topics) return true;
  // no-go areas: AUTO-only ones follow the OpMode
  if (c.showKeepOuts && (s.opModeState !== p.opModeState || s.opModes !== p.opModes)) return true;
  if (s.values === p.values) return false;
  if (c.showKeepOuts && s.values[AUTO_TOPICS.alliance] !== p.values[AUTO_TOPICS.alliance]) return true;
  // every route topic, also when routes are hidden: a plan's robot size sets the footprint
  const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays, allRouteTopics: routes, targetTopics: targets } = t;
  for (const n of poses) if (s.values[n] !== p.values[n]) return true;
  for (const n of targets) if (s.values[n] !== p.values[n]) return true;
  for (const n of paths) if (s.values[n] !== p.values[n]) return true;
  for (const n of overlays) if (s.values[n] !== p.values[n]) return true;
  for (const n of routes) {
    if (s.values[n] !== p.values[n]) return true;
    const step = progressTopicName(n);
    if (s.values[step] !== p.values[step]) return true;
  }
  // the vision ghost: its pose, its camera's validity, and its capture age
  const cmp = t.compareTopic;
  if (cmp) {
    if (s.values[cmp] !== p.values[cmp]) return true;
    const valid = ghostValidTopic(s.topics, cmp);
    if (valid && s.values[valid] !== p.values[valid]) return true;
    const cap = ghostCaptureAgeTopic(s.topics, cmp);
    if (cap && s.values[cap] !== p.values[cap]) return true;
  }
  for (const n of t.fusedTopics) if (s.values[n] !== p.values[n]) return true;
  if (c.poseSource !== 'off') {
    const tt = resolveTagsTopic(s.topics, c.tagsTopic, t.poseTopics[0]);
    if (tt && s.values[tt] !== p.values[tt]) return true;
    const fd = fusedDecisionTopic(s.topics, t.poseTopics[0]); // a fused main pose's decision
    if (fd && s.values[fd] !== p.values[fd]) return true;
  }
  return false;
}
