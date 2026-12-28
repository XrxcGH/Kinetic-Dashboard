// The Field widget's config: its shape and defaults, the app defaults filled in, the frame of a topic and of the
// readouts, the robot footprint to draw (with its settings hint), and the Auto Builder project's no-go areas (which
// alliance, whether they fit the field, and their settings hint), and the vision ghost (which topic, by role, and how
// old it is), and the overlay layers (one toggle per overlay prefix).  No React components or DOM drawing, so it has a
// node test (tests/fieldConfig.test.mjs), and its relative imports keep their .ts extension for that.
import type { TopicInfo } from '@shared/protocol';
import { AUTO_TOPICS, findTopicByRole, resolveRoleTopic } from '../../../shared/protocol.ts';
import { autoCompareTopic } from '../../robot/poseRank.ts';
import { topicGroup, VISION_POSE_ROLES } from '../../robot/roles.ts';
import type { Frame, Rotation } from '../../field/fieldView.ts';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets/index.ts';
import { asFieldFrame, centerFromTrackingOffset, footprintFromExtents, parseRoutePlan, readExtents, robotSizeFromMeta, robotSizeFromValue, type RobotExtents, type RobotFootprint } from '../../field/routePlan.ts';
import { DEFAULT_ROBOT_SIZE_IN, type FieldAppDefaults, type FieldFrameSetting } from '../../lib/fieldDefaults.ts';
import type { FieldProject, FieldProjectState } from '../../field/projectInfo.ts';
import { fixed, shownDeg } from '../../lib/num.ts';

export interface FieldMarker {
  x: number; // pedro inches
  y: number;
  label: string;
}

/** The widget's Frame setting: 'auto' follows the frame the robot code names (Kinetic.setFieldFrame), else Pedro. */
export type FrameSetting = FieldFrameSetting;

export interface FieldConfig {
  /** null = every topic of kind 'pose'. */
  poseTopics: string[] | null;
  /** null = every topic of kind 'path'. */
  pathTopics: string[] | null;
  /** null = every topic of kind 'field'. */
  overlayTopics: string[] | null;
  /**
   * The vision ghost: a second pose drawn dashed with its distance to the main pose.  The built-in default
   * (COMPARE_AUTO, 'Field/Vision') means automatic: the robot's vision pose by role (autoCompareTopic).  '' = no ghost
   * (a saved layout where the user cleared it).  Any other name is the user's topic.
   */
  compareTopic: string;
  /**
   * Frame for the readouts and for topics that do not say their frame.  undefined = the app default (Settings > Project >
   * Field and robot), 'auto' = the main pose topic's frame, else Pedro.
   */
  frame?: FrameSetting;
  rotation: Rotation;
  mirror: boolean;
  /**
   * A dashboard card's view: 'alliance' turns the field to the match-wide alliance's driver side (robot/alliance.ts),
   * 'fixed' keeps `rotation` and `mirror`.  Absent: 'alliance' while the rotation and mirror are the defaults (0, no
   * mirror), else 'fixed' (a saved card someone turned keeps its view).  See fieldViewMode.
   */
  view?: FieldViewMode;
  /**
   * Robot footprint override (in).  undefined = the robot code's size (pose meta, then a route plan), else the Auto
   * Builder project's, else the app default, else 18 × 18.
   */
  robotW?: number;
  robotL?: number;
  /** Built-in field drawing (field/presets), or 'plain' for a plain tile field of fieldSize.  undefined = the app default. */
  preset?: string;
  fieldSize: number;
  tiles: number;
  trailSeconds: number;
  trailBySpeed: boolean;
  showStartGhost: boolean;
  showLabels: boolean;
  smooth: boolean;
  markers: FieldMarker[];
  reference: { x: number; y: number; h: number } | null;
  /** null = every topic of kind 'route' (planned autonomous routes). */
  routeTopics: string[] | null;
  showRoute: boolean;
  /** The legend box in a field corner (route shapes and pose source); also the "Legend" tool chip. */
  showLegend: boolean;
  /** Step labels beside the route shapes (only when the field is large enough to read them). */
  routeLabels: boolean;
  /** 'auto': color the main robot by its pose source (tag fix vs odometry only); 'off': the series color. */
  poseSource: 'auto' | 'off';
  /** Tag count topic, used when the pose has no 4th value; '' = automatic: Limelight/tagCount, else Limelight/valid. */
  tagsTopic: string;
  /** The Auto Builder project's no-go areas (field/projectInfo.ts), hatched and named; also the "No-go areas" tool chip. */
  showKeepOuts: boolean;
  /**
   * Overlay layers turned off in the "Overlays" menu, by layer key (overlayLayerKey: one per overlay prefix, the
   * meta.group of topics with role fieldOverlay).  Absent or empty = every overlay shows.
   */
  hiddenOverlays?: string[];
  /**
   * The tool chips (Measure, Marker, Zero here, Clear, Overlays, Export PNG, and the view toggles): 'edit' (in the menu of
   * one Tools button; the default tabs and new cards, NEW_FIELD_TOOLS), 'always' (also for saved layouts without the key),
   * 'unlocked' (only while the layout is unlocked), or 'off'.  Every view toggle and the
   * overlay layers are in the settings too, so 'off' loses only Measure, Marker, Zero here, Clear, and Export PNG.
   */
  tools?: FieldToolsMode;
  /** The text readout under the field (one status line, and its Details; only on large cards).  Absent = on. */
  showReadout?: boolean;
  /** The readout's Details are open: the other poses, the vision ghost, follower errors, and routes.  Absent = closed. */
  showDetails?: boolean;
  /** The info box in a field corner (the reference, and what the text readout says while it is not shown).  Absent = on. */
  showPoseBox?: boolean;
}

// ------------------------------------------------------------------------------------------------ alliance view

/** A Field card's view setting (FieldConfig.view). */
export type FieldViewMode = 'alliance' | 'fixed';

/** Where each alliance's drivers look from: the Autos page's "Red side" and "Blue side" views. */
export const ALLIANCE_VIEWS: Readonly<Record<'red' | 'blue', { rotation: Rotation; mirror: boolean }>> = {
  red: { rotation: 90, mirror: false },
  blue: { rotation: 270, mirror: false },
};

/** The card's view: its setting, else 'alliance' while it has the default rotation and no mirror, else 'fixed'. */
export function fieldViewMode(c: Pick<Partial<FieldConfig>, 'view' | 'rotation' | 'mirror'>): FieldViewMode {
  if (c.view === 'alliance' || c.view === 'fixed') return c.view;
  return (c.rotation ?? 0) === 0 && !c.mirror ? 'alliance' : 'fixed';
}

/** The config as the card shows it: following the alliance, the alliance's rotation and no mirror. */
export function withAllianceView<C extends Pick<FieldConfig, 'view' | 'rotation' | 'mirror'>>(c: C, alliance: 'red' | 'blue'): C {
  if (fieldViewMode(c) !== 'alliance') return c;
  const v = ALLIANCE_VIEWS[alliance];
  return c.rotation === v.rotation && c.mirror === v.mirror ? c : { ...c, rotation: v.rotation, mirror: v.mirror };
}

/**
 * A change from the card (its rotate and mirror tools) while it follows the alliance: the view it turns to becomes
 * fixed, starting from what the card shows (`shown`), so a rotate or a mirror never jumps.  Other changes pass as they
 * are.
 */
export function pinViewPatch(
  c: Pick<FieldConfig, 'view' | 'rotation' | 'mirror'>,
  shown: Pick<FieldConfig, 'rotation' | 'mirror'>,
  patch: Partial<FieldConfig>,
): Partial<FieldConfig> {
  if (fieldViewMode(c) !== 'alliance' || (patch.rotation === undefined && patch.mirror === undefined) || patch.view) return patch;
  return { ...patch, view: 'fixed', rotation: patch.rotation ?? shown.rotation, mirror: patch.mirror ?? shown.mirror };
}

// ------------------------------------------------------------------------------------------------ tools and readout

/** When a Field card shows its tool chips (FieldConfig.tools). */
export type FieldToolsMode = 'edit' | 'always' | 'unlocked' | 'off';

/** The Tools setting of a new Field card: the default tabs', the gallery's, and the Topics panel's (saved cards keep theirs). */
export const NEW_FIELD_TOOLS: FieldToolsMode = 'edit';

/** A stored Tools setting, cleaned: anything but 'edit', 'unlocked', or 'off' (absent, an old or a bad value) is 'always'. */
export function fieldToolsMode(v: unknown): FieldToolsMode {
  return v === 'edit' || v === 'unlocked' || v === 'off' ? v : 'always';
}

/**
 * Whether a Field card shows its tools (or its Tools button): always, only while the layout is unlocked, or never.  `locked` is false off
 * the dashboard (the Autos page has no lock), so only 'off' hides them there.
 */
export function fieldToolsShown(v: unknown, locked: boolean): boolean {
  const mode = fieldToolsMode(v);
  return mode === 'always' || mode === 'edit' || (mode === 'unlocked' && !locked);
}

// ------------------------------------------------------------------------------------------------ overlay layers

/** The roles whose topics get a layer toggle each (useRoleGroups discovers their prefixes). */
export const OVERLAY_LAYER_ROLES = ['fieldOverlay'] as const;

/** The layer key of an overlay prefix (case does not matter: "Dash" and "dash" are one layer). */
export function overlayLayerKey(prefix: string): string {
  return `overlay:${prefix.trim().toLowerCase()}`;
}

/** The overlay prefix of a topic: its meta.group when its role is fieldOverlay, else undefined (no layer of its own). */
export function overlayPrefixOf(topic: TopicInfo | undefined): string | undefined {
  const m = topic?.meta;
  return m && m.role === 'fieldOverlay' && typeof m.group === 'string' && m.group.trim() ? m.group.trim() : undefined;
}

/** Whether a prefix's layer is on (a saved value that is not a list hides nothing). */
export function overlayLayerShown(hidden: readonly string[] | undefined, prefix: string): boolean {
  return !Array.isArray(hidden) || !hidden.includes(overlayLayerKey(prefix));
}

/** Whether an overlay topic draws: always, unless its prefix's layer is turned off. */
export function overlayTopicShown(topic: TopicInfo | undefined, hidden: readonly string[] | undefined): boolean {
  const prefix = overlayPrefixOf(topic);
  return !prefix || overlayLayerShown(hidden, prefix);
}

/** The hidden list with the prefix's layer turned on or off (a new list; the order of the others is kept). */
export function toggleOverlayLayer(hidden: readonly string[] | undefined, prefix: string): string[] {
  const key = overlayLayerKey(prefix);
  const list = Array.isArray(hidden) ? hidden.filter((k): k is string => typeof k === 'string') : [];
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/**
 * The overlay layers the settings list: the ones the robot announces now (overlayLayerPrefixes), then any layer turned
 * off in this card that is not announced now (by its key's prefix, lowercase), so it can always be turned back on.
 */
export function overlayLayerChoices(groups: readonly string[], hidden: readonly string[] | undefined): string[] {
  const out = overlayLayerPrefixes(groups);
  const seen = new Set(out.map(overlayLayerKey));
  if (!Array.isArray(hidden)) return out;
  for (const k of hidden) {
    if (typeof k !== 'string' || !k.startsWith('overlay:') || seen.has(k)) continue;
    const prefix = k.slice('overlay:'.length);
    if (!prefix.trim()) continue;
    seen.add(k);
    out.push(prefix);
  }
  return out;
}

/** The overlay prefixes that get a toggle: blank ones dropped, one per layer key (the first spelling kept). */
export function overlayLayerPrefixes(groups: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of groups) {
    const key = overlayLayerKey(g);
    if (!g.trim() || seen.has(key)) continue;
    seen.add(key);
    out.push(g.trim());
  }
  return out;
}

/**
 * The overlay topics a field draws: the configured or automatic list, plus every topic with an overlay layer (role
 * fieldOverlay) that it leaves out, so each layer's toggle always has its drawing.  Order kept, no repeats.
 */
export function fieldOverlayTopics(picked: readonly string[], layerTopics: readonly string[]): string[] {
  const out = [...picked];
  for (const n of layerTopics) if (!out.includes(n)) out.push(n);
  return out;
}

/** The menu label of an overlay layer: the default "Dash" prefix is FTC Dashboard's drawing, any other its own name. */
export function overlayLayerLabel(prefix: string): string {
  return prefix.trim().toLowerCase() === 'dash' ? 'FTC Dashboard drawing' : `${prefix.trim()} drawing`;
}

// ------------------------------------------------------------------------------------------------ vision ghost

/** The stored compareTopic that means "automatic: the vision pose" (the built-in default; saved layouts contain it). */
export const COMPARE_AUTO = 'Field/Vision';
/** The vision ghost hides once its pose is this old (ms). */
export const GHOST_HIDE_MS = 1000;
/** The ghost's opacity just before it hides (it fades from 1 to this over GHOST_HIDE_MS). */
export const GHOST_MIN_ALPHA = 0.35;

export type CompareMode = 'auto' | 'topic' | 'off';

/** What a stored compareTopic means: the built-in default is automatic, '' is off, anything else the user's topic. */
export function compareModeOf(setting: string | undefined): CompareMode {
  if (setting === undefined || setting === COMPARE_AUTO) return 'auto';
  return setting.trim() ? 'topic' : 'off';
}

/**
 * The topic the vision ghost draws now, or undefined for none: automatic resolves the vision pose by role
 * (autoCompareTopic: none when the vision pose is the robot's only pose, which is then drawn as the main robot, and none
 * when the field's own pose list names it, as a layout whose only robot is the vision pose does); off draws none; a
 * user's topic is drawn as typed.  Never written back into the config.
 */
export function effectiveCompareTopic(
  setting: string | undefined,
  topics: Record<string, TopicInfo>,
  poseSetting?: readonly string[] | null,
): string | undefined {
  const mode = compareModeOf(setting);
  if (mode === 'off') return undefined;
  if (mode === 'topic') return setting!.trim();
  const auto = autoCompareTopic(topics);
  return auto && poseSetting && poseSetting.includes(auto) ? undefined : auto;
}

/** Topics with a vision pose role (VISION_POSE_ROLES): a camera's estimate, never drawn as a robot beside one. */
function isVisionPoseTopic(topics: Record<string, TopicInfo>, name: string): boolean {
  const role = topics[name]?.meta?.role;
  return typeof role === 'string' && VISION_POSE_ROLES.includes(role);
}

/**
 * The poses a field draws, main first, without the ghost's topic: the configured list as is, else every pose ranked
 * best first (rankPoseTopics: an odometry pose is main) without the vision poses, which are only ever the ghost (a
 * stale camera estimate is not a robot).  A robot whose only poses are vision poses draws them, the best as main.
 */
export function fieldPoseTopics(
  configured: string[] | null | undefined,
  ranked: readonly string[],
  compare: string | undefined,
  topics: Record<string, TopicInfo>,
): string[] {
  let list: readonly string[];
  if (configured && configured.length) list = configured;
  else {
    const robots = ranked.filter((n) => !isVisionPoseTopic(topics, n));
    list = robots.length ? robots : ranked;
  }
  return compare ? list.filter((n) => n !== compare) : [...list];
}

/**
 * The actual pose and its estimate among the poses a field draws (field/poseStyle.ts): the actual pose
 * (robot/poseRank.ts truthPoseTopic) when the list has it, and the first other pose of the list as its estimate (the
 * ranked main pose in an automatic list).  Null when the list has no actual pose or nothing beside it, and the estimate
 * is then drawn solid as before.
 */
export function fieldPosePair(poses: readonly string[], truth: string | undefined): { truth: string; estimate: string } | null {
  if (!truth || !poses.includes(truth)) return null;
  const estimate = poses.find((n) => n !== truth);
  return estimate ? { truth, estimate } : null;
}

/** The validity topic of the ghost's camera (role visionValid in the pose's meta.group), when the robot publishes one. */
export function ghostValidTopic(topics: Record<string, TopicInfo>, compare: string): string | undefined {
  const g = topics[compare]?.meta?.group;
  return typeof g === 'string' && g.trim() ? findTopicByRole(topics, 'visionValid', g) : undefined;
}

/** The capture age topic of the ghost's camera: role visionCaptureAge in its group, else "<group>/captureAgeMs". */
export function ghostCaptureAgeTopic(topics: Record<string, TopicInfo>, compare: string): string | undefined {
  const g = topicGroup(topics, compare);
  if (!g) return undefined;
  return findTopicByRole(topics, 'visionCaptureAge', g) ?? (topics[`${g}/captureAgeMs`] ? `${g}/captureAgeMs` : undefined);
}

export interface GhostState {
  /** Draw the ghost (and its compare readout). */
  show: boolean;
  /** How old the vision pose is (ms), when known. */
  ageMs?: number;
  /** Opacity of the ghost's outline (1 fresh, GHOST_MIN_ALPHA just before it hides). */
  alpha: number;
}

/**
 * Whether the vision ghost shows, how old it is, and how faded.  Hidden when its camera says it sees no target (the
 * visionValid topic in the pose's group is false or 0), or once the pose is GHOST_HIDE_MS old: the capture age (the
 * camera's captureAgeMs plus the time since that value arrived) when the robot publishes one, else the time since the
 * pose last changed.  An unknown age (no robot clock yet) shows the ghost unfaded.  `now` is the robot clock
 * (robotNowMs).
 */
export function ghostState(
  st: { topics: Record<string, TopicInfo>; values: Record<string, unknown>; valueTs: Record<string, number> },
  compare: string,
  now: number,
): GhostState {
  const p = st.values[compare];
  if (!Array.isArray(p) || p.length < 2) return { show: false, alpha: 0 };
  const validTopic = ghostValidTopic(st.topics, compare);
  if (validTopic) {
    const v = st.values[validTopic];
    if (v === false || v === 0) return { show: false, alpha: 0 };
  }
  let age: number | undefined;
  if (now > 0) {
    const capTopic = ghostCaptureAgeTopic(st.topics, compare);
    const cap = capTopic ? st.values[capTopic] : undefined;
    const capTs = capTopic ? st.valueTs[capTopic] : undefined;
    if (typeof cap === 'number' && Number.isFinite(cap) && capTs != null) age = Math.max(0, cap + (now - capTs));
    else {
      const ts = st.valueTs[compare];
      if (ts != null) age = Math.max(0, now - ts);
    }
  }
  if (age == null) return { show: true, alpha: 1 };
  if (age >= GHOST_HIDE_MS) return { show: false, ageMs: age, alpha: 0 };
  return { show: true, ageMs: age, alpha: 1 - (1 - GHOST_MIN_ALPHA) * (age / GHOST_HIDE_MS) };
}

/** "0.3 s old", for the ghost's readout (no-break spaces: the info box never wraps inside it). */
export function ghostAgeText(ageMs: number): string {
  return `${(Math.max(0, ageMs) / 1000).toFixed(1)} s old`;
}

/**
 * The vision ghost in words, for the info box, the rows under the field, and the canvas's accessible name:
 * "Limelight vs. Robot: 0.3 in, 0.8°, 0.3 s old", or "Limelight, 0.3 s old" when there is
 * no main pose to compare with (a comma, so the row "Measured: Limelight, 0.3 s old" has one colon).  `cmp` holds
 * the main pose's label, the distance in inches, and the heading difference in degrees; an unknown age (no robot clock
 * yet) leaves the age out.
 */
export function ghostReadoutText(label: string, cmp: { main: string; d: number; dh: number } | null, ageMs?: number): string {
  const age = ageMs != null && Number.isFinite(ageMs) ? ghostAgeText(ageMs) : '';
  if (cmp) return `${label} vs. ${cmp.main}: ${fixed(cmp.d, 1)} in, ${fixed(shownDeg(cmp.dh), 1)}°${age ? `, ${age}` : ''}`;
  return age ? `${label}, ${age}` : label;
}

/** A pose source line as a phrase: "Pose: tag fix (4 tags)" is "Tag fix (4 tags)". */
function sourcePhrase(text: string): string {
  const t = text.replace(/^Pose: /, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * The one status line under the field: the main pose (in the readout frame, the heading in degrees), where it comes from
 * (the pose source line, else the topic's label), and its error when there is one.
 */
export function fieldStatusLine(pose: { x: number; y: number; heading: number }, sourceText: string, label: string, error: string): string {
  const at = `x ${fixed(pose.x, 1)}, y ${fixed(pose.y, 1)} in, ${fixed(pose.heading, 1)}°`;
  return [at, sourceText ? sourcePhrase(sourceText) : label, error].filter(Boolean).join(' · ');
}

/** Field side length in inches: the preset's, else the configured size. */
export function fieldSizeOf(c: Pick<FieldConfig, 'preset' | 'fieldSize'>): number {
  const p = fieldPreset(c.preset);
  if (p) return p.size;
  return c.fieldSize > 0 ? c.fieldSize : 144;
}

/** Tiles per side: the preset's, else the configured count. */
export function tilesOf(c: Pick<FieldConfig, 'preset' | 'tiles'>): number {
  const p = fieldPreset(c.preset);
  return Math.max(1, Math.round(p ? p.tiles : c.tiles));
}

/**
 * Field defaults.  The preset, frame, and robot size are left out on purpose: a field follows the app defaults
 * (Settings > Project > Field and robot) and the robot code until the user overrides them in its own settings.
 */
export const FIELD_DEFAULTS: FieldConfig = {
  poseTopics: null,
  pathTopics: null,
  overlayTopics: null,
  compareTopic: COMPARE_AUTO,
  rotation: 0,
  mirror: false,
  fieldSize: 144,
  tiles: 6,
  trailSeconds: 10,
  trailBySpeed: true,
  showStartGhost: true,
  showLabels: true,
  smooth: true,
  markers: [],
  reference: null,
  routeTopics: null,
  showRoute: true,
  showLegend: true,
  routeLabels: true,
  poseSource: 'auto',
  tagsTopic: '',
  showKeepOuts: false,
  tools: 'always',
  showReadout: true,
  showPoseBox: true,
};

/** A field config with the app defaults filled in (the robot size stays an override; see robotSizeOf). */
export interface ResolvedFieldConfig extends FieldConfig {
  frame: FrameSetting;
  preset: string;
  /** The app default robot size (with its off-center turning point, when set), when set in Settings. */
  appRobot?: RobotFootprint;
  /** The Auto Builder project's robot (bumpers included, around its tracking point), when one was found. */
  projectRobot?: RobotFootprint;
}

/**
 * The app setting (Settings > Project > Field and robot) with the default robot's per-side distances from its turning
 * point (RobotExtents), next to fieldDefaults' robotW and robotL (which are their sums).  Absent or null = centered.
 */
export const ROBOT_EXTENTS_SETTING = 'fieldRobotExtents';

/** A stored ROBOT_EXTENTS_SETTING value, cleaned: the extents, or undefined (absent, null, or a bad value). */
export function normalizeRobotExtents(v: unknown): RobotExtents | undefined {
  return v && typeof v === 'object' ? readExtents(v as Record<string, unknown>) : undefined;
}

/**
 * The app default robot: robotW x robotL, around the stored extents when they add up to that size (within 0.01 in;
 * extents left over from an older size are not used).
 */
export function appRobotOf(app: FieldAppDefaults, extents?: RobotExtents | null): RobotFootprint | undefined {
  if (!app.robotW || !app.robotL) return undefined;
  if (extents && Math.abs(extents.left + extents.right - app.robotW) < 0.01 && Math.abs(extents.front + extents.rear - app.robotL) < 0.01) {
    return { ...footprintFromExtents(extents), w: app.robotW, l: app.robotL };
  }
  return { w: app.robotW, l: app.robotL };
}

/** The Auto Builder project's robot box (bumpers included) around its tracking point, or undefined. */
export function projectFootprint(project: Pick<FieldProject, 'robot' | 'trackingOffset'> | null | undefined): RobotFootprint | undefined {
  if (!project || !(project.robot.w > 0) || !(project.robot.l > 0)) return undefined;
  const center = centerFromTrackingOffset(project.trackingOffset);
  return center ? { w: project.robot.w, l: project.robot.l, center } : { w: project.robot.w, l: project.robot.l };
}

export function resolveFieldConfig(
  raw: Partial<FieldConfig>,
  app: FieldAppDefaults,
  projectRobot?: RobotFootprint | null,
  appExtents?: RobotExtents | null,
): ResolvedFieldConfig {
  const c = { ...FIELD_DEFAULTS, ...raw };
  return {
    ...c,
    frame: c.frame ?? app.frame ?? 'auto',
    preset: c.preset ?? app.preset ?? DEFAULT_FIELD_PRESET,
    appRobot: appRobotOf(app, appExtents),
    projectRobot:
      projectRobot && projectRobot.w > 0 && projectRobot.l > 0
        ? { w: projectRobot.w, l: projectRobot.l, ...(projectRobot.center ? { center: projectRobot.center } : {}) }
        : undefined,
  };
}

/** The frame a topic's numbers are in: its meta.frame, else the widget's Frame setting ('auto' = Pedro). */
export function topicFrameOf(topic: TopicInfo | undefined, setting: FrameSetting): Frame {
  return asFieldFrame(topic?.meta?.frame) ?? (setting === 'auto' ? 'pedro' : setting);
}

/** The frame of the readouts (hover, measure, robot text): the setting, or with 'auto' the main pose topic's frame. */
export function displayFrameOf(setting: FrameSetting, mainTopic: TopicInfo | undefined): Frame {
  return setting === 'auto' ? topicFrameOf(mainTopic, 'auto') : setting;
}

export type RobotSizeSource = 'widget' | 'robot' | 'route' | 'project' | 'app' | 'default';

/** A robot box and where its size comes from. */
export type SourcedFootprint = RobotFootprint & { source: RobotSizeSource };

/**
 * The size the robot code publishes on its own (Kinetic/RobotSize, role robotSize), which reaches the app before any
 * pose does: from Kinetic.setRobotSize or Kinetic.setRobotExtents.  undefined when the robot sends none.
 */
export function publishedRobotSize(st: { topics: Readonly<Record<string, TopicInfo>>; values: Readonly<Record<string, unknown>> }): RobotFootprint | undefined {
  const name = resolveRoleTopic(st.topics, 'robotSize');
  return name ? robotSizeFromValue(st.values[name]) : undefined;
}

/**
 * The robot footprint to draw: the widget's own size when set (centered), else the size the robot code publishes (the
 * main pose topic's meta, with its off-center turning point from Kinetic.setRobotExtents, then Kinetic/RobotSize, which
 * a robot sends before any pose, then the first route plan with a robot), else the Auto Builder project's robot
 * (bumpers included, around its tracking point), else the app default, else 18 × 18 in (the FTC maximum).
 */
export function robotSizeOf(
  c: Pick<ResolvedFieldConfig, 'robotW' | 'robotL' | 'appRobot' | 'projectRobot'>,
  st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> },
  poseTopics: readonly string[],
  routeTopics: readonly string[],
): SourcedFootprint {
  if (c.robotW && c.robotL && c.robotW > 0 && c.robotL > 0) return { w: c.robotW, l: c.robotL, source: 'widget' };
  for (const name of poseTopics) {
    const r = robotSizeFromMeta(st.topics[name]?.meta);
    if (r) return { ...r, source: 'robot' };
  }
  const own = publishedRobotSize(st);
  if (own) return { ...own, source: 'robot' };
  for (const name of routeTopics) {
    const r = parseRoutePlan(st.values[name])?.robot;
    if (r) return { ...r, source: 'route' };
  }
  if (c.projectRobot) return { ...c.projectRobot, source: 'project' };
  if (c.appRobot) return { ...c.appRobot, source: 'app' };
  return { w: DEFAULT_ROBOT_SIZE_IN, l: DEFAULT_ROBOT_SIZE_IN, source: 'default' };
}

/** Inches as short text: at most two decimals ("141.35"). */
export function inchesText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** "16.5 × 17.25 in, from the robot code" and the like, for settings hints. */
export function robotSizeText(r: { w: number; l: number; center?: readonly number[]; source: RobotSizeSource }): string {
  const size = `${inchesText(r.w)} × ${inchesText(r.l)} in${r.center ? ' around an off-center turning point' : ''}`;
  switch (r.source) {
    case 'widget':
      return `${size}, set here`;
    case 'robot':
      return `${size}, from the robot code`;
    case 'route':
      return `${size}, from the robot code's route`;
    case 'project':
      return `${size}, from the Auto Builder project`;
    case 'app':
      return `${size}, the app default`;
    default:
      return `${size}, the FTC maximum (the robot code does not publish its size)`;
  }
}

// ------------------------------------------------------------------------------------------------ no-go areas

/** The project's no-go areas fit this field: the project is for a field of the same size (within half an inch). */
export function keepOutsFit(project: Pick<FieldProject, 'fieldSizeIn'>, fieldSize: number): boolean {
  return Math.abs(project.fieldSizeIn - fieldSize) <= 0.5;
}

/**
 * The alliance the no-go areas are drawn for: the first route plan's alliance, else the robot's alliance chooser
 * (Auto/Alliance, the word "red" or "blue" in any case), else the project's default alliance.
 */
export function keepOutAlliance(
  st: { values: Record<string, unknown> },
  routeTopics: readonly string[],
  project: Pick<FieldProject, 'defaultAlliance'>,
): 'red' | 'blue' {
  for (const name of routeTopics) {
    const a = parseRoutePlan(st.values[name])?.alliance;
    if (a === 'red' || a === 'blue') return a;
  }
  const chosen = st.values[AUTO_TOPICS.alliance];
  if (typeof chosen === 'string') {
    const v = chosen.toLowerCase();
    if (/\bred\b/.test(v)) return 'red';
    if (/\bblue\b/.test(v)) return 'blue';
  }
  return project.defaultAlliance;
}

const capFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The settings hint of "No-go areas": where they come from, or why none show (each a whole sentence). */
export function keepOutHint(fp: Pick<FieldProjectState, 'project' | 'status' | 'message'>, fieldSize: number): string {
  const p = fp.project;
  if (!p) {
    if (fp.status === 'loading') return 'No-go areas: looking for the Auto Builder project.';
    if (fp.status === 'error' && fp.message) return fp.message;
    return 'No Auto Builder project found for the no-go areas: make one on the Auto Builder page.';
  }
  if (!keepOutsFit(p, fieldSize)) {
    return `The Auto Builder project is for a ${inchesText(p.fieldSizeIn)} in field and this field is ${inchesText(fieldSize)} in, so its no-go areas are not shown.`;
  }
  const on = p.keepOuts.filter((k) => k.enabled).length;
  const off = p.keepOuts.length - on;
  if (!p.keepOuts.length) return `${capFirst(p.label)} has no no-go areas.`;
  if (!on) return `No-go areas from ${p.label}: ${off === 1 ? 'the only one is' : `all ${off} are`} turned off.`;
  const offText = off ? ` (${off} more turned off)` : '';
  return `No-go areas from ${p.label}: ${on}${offText}. Hatched where they apply now; dashed for the other alliance, and for AUTO-only areas during TeleOp.`;
}
