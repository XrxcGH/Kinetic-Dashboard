// The Field widget's config: its shape and defaults, the app defaults filled in, the frame of a topic and of the
// readouts, and the robot footprint to draw (with its settings hint).  No React components or DOM drawing, so it has a
// node test (tests/fieldConfig.test.mjs), and its relative imports keep their .ts extension for that.
import type { TopicInfo } from '@shared/protocol';
import type { Frame, Rotation } from '../../field/fieldView.ts';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets/index.ts';
import { asFieldFrame, parseRoutePlan, robotSizeFromMeta } from '../../field/routePlan.ts';
import { DEFAULT_ROBOT_SIZE_IN, type FieldAppDefaults, type FieldFrameSetting } from '../../lib/fieldDefaults.ts';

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
  /** Robot footprint override (in).  undefined = the robot code's size (pose meta, then a route plan), else the app default, else 18 x 18. */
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
};

/** A field config with the app defaults filled in (the robot size stays an override; see robotSizeOf). */
export interface ResolvedFieldConfig extends FieldConfig {
  frame: FrameSetting;
  preset: string;
  /** The app default robot size, when set in Settings. */
  appRobot?: { w: number; l: number };
}

export function resolveFieldConfig(raw: Partial<FieldConfig>, app: FieldAppDefaults): ResolvedFieldConfig {
  const c = { ...FIELD_DEFAULTS, ...raw };
  return {
    ...c,
    frame: c.frame ?? app.frame ?? 'auto',
    preset: c.preset ?? app.preset ?? DEFAULT_FIELD_PRESET,
    appRobot: app.robotW && app.robotL ? { w: app.robotW, l: app.robotL } : undefined,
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

export type RobotSizeSource = 'widget' | 'robot' | 'route' | 'app' | 'default';

/**
 * The robot footprint to draw: the widget's own size when set, else the size the robot code publishes (the main pose
 * topic's meta, then the first route plan with a robot), else the app default, else 18 x 18 in (the FTC maximum).
 */
export function robotSizeOf(
  c: Pick<ResolvedFieldConfig, 'robotW' | 'robotL' | 'appRobot'>,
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
  if (c.appRobot) return { ...c.appRobot, source: 'app' };
  return { w: DEFAULT_ROBOT_SIZE_IN, l: DEFAULT_ROBOT_SIZE_IN, source: 'default' };
}

const fmtIn = (n: number) => String(Math.round(n * 100) / 100);

/** "17.62 × 17.8 in from the robot code" and the like, for settings hints. */
export function robotSizeText(r: { w: number; l: number; source: RobotSizeSource }): string {
  const size = `${fmtIn(r.w)} × ${fmtIn(r.l)} in`;
  switch (r.source) {
    case 'widget':
      return `${size}, set here`;
    case 'robot':
      return `${size}, from the robot code`;
    case 'route':
      return `${size}, from the robot code's route`;
    case 'app':
      return `${size}, the app default`;
    default:
      return `${size}, the FTC maximum (the robot code does not publish its size)`;
  }
}
