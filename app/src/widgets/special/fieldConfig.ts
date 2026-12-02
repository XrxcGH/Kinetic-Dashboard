// The Field widget's config: its shape and defaults, the app defaults filled in, the frame of a topic and of the
// readouts, the robot footprint to draw (with its settings hint), and the Auto Builder project's no-go areas (which
// alliance, whether they fit the field, and their settings hint).  No React components or DOM drawing, so it has a
// node test (tests/fieldConfig.test.mjs), and its relative imports keep their .ts extension for that.
import type { TopicInfo } from '@shared/protocol';
import { AUTO_TOPICS } from '../../../shared/protocol.ts';
import type { Frame, Rotation } from '../../field/fieldView.ts';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets/index.ts';
import { asFieldFrame, parseRoutePlan, robotSizeFromMeta } from '../../field/routePlan.ts';
import { DEFAULT_ROBOT_SIZE_IN, type FieldAppDefaults, type FieldFrameSetting } from '../../lib/fieldDefaults.ts';
import type { FieldProject, FieldProjectState } from '../../field/projectInfo.ts';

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
  /** A second pose (e.g. the vision estimate) drawn as a ghost with its distance to the main pose. '' = none. */
  compareTopic: string;
  /**
   * Frame for the readouts and for topics that do not say their frame.  undefined = the app default (Settings > Project >
   * Field and robot), 'auto' = the main pose topic's frame, else Pedro.
   */
  frame?: FrameSetting;
  rotation: Rotation;
  mirror: boolean;
  /**
   * Robot footprint override (in).  undefined = the robot code's size (pose meta, then a route plan), else the Auto
   * Builder project's, else the app default, else 18 x 18.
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
  compareTopic: 'Field/Vision',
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
};

/** A field config with the app defaults filled in (the robot size stays an override; see robotSizeOf). */
export interface ResolvedFieldConfig extends FieldConfig {
  frame: FrameSetting;
  preset: string;
  /** The app default robot size, when set in Settings. */
  appRobot?: { w: number; l: number };
  /** The Auto Builder project's robot (bumpers included), when one was found. */
  projectRobot?: { w: number; l: number };
}

export function resolveFieldConfig(raw: Partial<FieldConfig>, app: FieldAppDefaults, projectRobot?: { w: number; l: number } | null): ResolvedFieldConfig {
  const c = { ...FIELD_DEFAULTS, ...raw };
  return {
    ...c,
    frame: c.frame ?? app.frame ?? 'auto',
    preset: c.preset ?? app.preset ?? DEFAULT_FIELD_PRESET,
    appRobot: app.robotW && app.robotL ? { w: app.robotW, l: app.robotL } : undefined,
    projectRobot: projectRobot && projectRobot.w > 0 && projectRobot.l > 0 ? { w: projectRobot.w, l: projectRobot.l } : undefined,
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

/**
 * The robot footprint to draw: the widget's own size when set, else the size the robot code publishes (the main pose
 * topic's meta, then the first route plan with a robot), else the Auto Builder project's robot (bumpers included), else
 * the app default, else 18 x 18 in (the FTC maximum).
 */
export function robotSizeOf(
  c: Pick<ResolvedFieldConfig, 'robotW' | 'robotL' | 'appRobot' | 'projectRobot'>,
  st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> },
  poseTopics: readonly string[],
  routeTopics: readonly string[],
): { w: number; l: number; source: RobotSizeSource } {
  if (c.robotW && c.robotL && c.robotW > 0 && c.robotL > 0) return { w: c.robotW, l: c.robotL, source: 'widget' };
  for (const name of poseTopics) {
    const r = robotSizeFromMeta(st.topics[name]?.meta);
    if (r) return { ...r, source: 'robot' };
  }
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

/** "17.62 × 17.8 in from the robot code" and the like, for settings hints. */
export function robotSizeText(r: { w: number; l: number; source: RobotSizeSource }): string {
  const size = `${inchesText(r.w)} × ${inchesText(r.l)} in`;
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
