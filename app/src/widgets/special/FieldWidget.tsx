// Field widget: the 144 x 144 in field with every robot pose, paths, overlays, a fading trail, a measure tool,
// markers, a "zero here" reference (drift checks), the start-pose ghost, and odometry vs vision comparison.
import { useEffect, useRef, useState } from 'react';
import type { FieldOverlay, TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { robotNowMs, useRobot } from '../../robot/store';
import { cssVar, SERIES_COLORS } from '../../lib/theme';
import { askText } from '../../components/Modal';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { useUiScale } from '../../lib/uiScale';
import { pick, useTopicNamesOfKind } from '../../robot/discover';
import {
  aroundCands, chipBox, cornerAnchor, drawChipText, drawField, fieldRect, drawInfoBox, drawOp, drawRobot, frameHeadingToPedro, fromFrame, LABEL_MIN_PX, makeView,
  pedroHeadingToFrame, pedroVectorToFrame, Placer, poly, speedColor, tileName, toField, toFrame, toScreen, type Frame, type Rotation, type View,
} from '../../field/fieldView';
import { DEFAULT_FIELD_PRESET, FIELD_PRESETS, fieldPreset } from '../../field/presets';
import { clearTrails, getStartPose, getTrail, trackPose, trailVersion } from '../../robot/poseTrail';
import { NumberInput, Row, Seg, TopicInput, TopicListInput } from '../../components/pickers';
import { palette, prepCanvas, resolveColor, uiFont, useCanvasLoop, useElementSize, withAlpha } from '../../lib/canvas';
import { useInterval } from '../../lib/hooks';
import { deg, fx, num, numArray, wrapDeg } from '../../lib/num';
import { Icon, Tool, type IconName } from '../../components/panelKit';
import { prefersReducedMotion } from '../../lib/a11y';
import {
  asFieldFrame, fmt1, OdoUncertainty, parseRoutePlan, planSummary, poseSourceOf, poseTags, progressTopicName, resolveTagsTopic, robotSizeFromMeta,
  tagsFromValue, type PoseSource,
} from '../../field/routePlan';
import { drawLegend, drawRoute, mixColor, routeColors, tagGlyph, type LegendKind, type RouteHit } from '../../field/routeDraw';
import { DEFAULT_ROBOT_SIZE_IN, useFieldAppDefaults, type FieldAppDefaults, type FieldFrameSetting } from '../../lib/appSettings';
import { useOpModeSeen, WidgetState, type StateIconName, type WidgetStateKind } from '../basic/common';
import '../../components/panelKit.css';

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
function tilesOf(c: Pick<FieldConfig, 'preset' | 'tiles'>): number {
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

/** How to publish a pose, for the empty state and the screen reader readout. */
export const POSE_HINT =
  'Publish one from the robot code: Kinetic.pose("Robot", x, y, headingRad) in the OpMode loop, and Kinetic.setFieldFrame("pedro") or ("ftc") to name its frame. See Robot API in Help.';

/** The current step's pulse runs this long after the step changes, then holds a static highlight (no endless 60 fps). */
const PULSE_MS = 2000;
/** Pose source color cross-fade. */
const FADE_MS = 200;
/** Field side (px) under which labels, drive-leg numbers, counts, and the legend are left out (shapes stay). */
const SMALL_FIELD = 220;
/** Field side (px) from which step labels are drawn. */
const LABEL_FIELD = 260;
/** Field side (px) from which the pose source line is also in the info box. */
const INFO_POSE_FIELD = 300;
/** Band (px) outside the field for the tile letters and numbers, when the canvas has room for it (makeView). */
const TILE_BAND = 20;
/** Space (px) between the field (with its tools) and the state line and readout under it (.sp-field gap). */
const FOOT_GAP = 6;
type Corner = 'br' | 'bl' | 'tr' | 'tl';
/** The info box's corners, in order of preference (bottom right first, as before). */
const INFO_CORNERS: readonly Corner[] = ['br', 'bl', 'tr', 'tl'];

/**
 * The main pose's tag count: the pose's 4th value when it has one (protocol.ts: the widget only falls back to its
 * tags topic when that value is absent), else the tags topic (setting, else Limelight/tagCount, else
 * Limelight/valid); undefined = unknown.
 */
function readTags(st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> }, pose: readonly number[], setting: string): number | undefined {
  const t = poseTags(pose);
  if (t != null) return t;
  const topic = resolveTagsTopic(st.topics, setting);
  return topic ? tagsFromValue(st.values[topic]) : undefined;
}

interface PoseSourceState {
  src: PoseSource;
  tags: number | undefined;
  /** The pose value last fed to the odometry tracker (identity). */
  val: unknown;
  clock: 'robot' | 'local' | null;
  from: string;
  to: string;
  t0: number;
  /** "Pose: tag fix (2 tags)" for the info box and the screen reader readout ('' = unknown). */
  text: string;
}

type Tool = 'none' | 'measure' | 'marker';

interface Shown {
  x: number;
  y: number;
  h: number;
}

function shortName(name: string) {
  const parts = name.split('/');
  return parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'robot' ? parts.slice(-2).join('/') : parts[parts.length - 1];
}

interface ToolSpec {
  key: string;
  icon: IconName;
  label: string;
  title: string;
  ariaLabel?: string;
  pressed?: boolean;
  /** A toggle shown with a check mark in the "More tools" menu (pressed = checked). */
  checkable?: boolean;
  disabled?: boolean;
  onClick(): void;
}

/** One parsed field overlay per topic, re-parsed only when the topic's JSON text changes. */
interface OverlayCacheEntry {
  src: unknown;
  ov?: FieldOverlay;
}

const CHIP = 30; // tool chip height (and the width of an icon-only chip), px
const CHIP_GAP = 6;
const TOOLS_GAP = 8; // between the tools and the field

function chipWidth(label: string): number {
  return 46 + Math.ceil(label.length * 6.9);
}

/**
 * Where the tool chips go so the square field stays as large as possible: a wrapping bar on top or a rail at the
 * left, with labels when that costs little field (under a tenth), icons only (the label stays as the tooltip and the
 * accessible name) when the card is small.
 */
function planTools(w: number, h: number, labels: string[]): { side: boolean; iconOnly: boolean; rows: number; field: number } {
  const n = labels.length;
  const measure = (side: boolean, iconOnly: boolean) => {
    const widths = labels.map((l) => (iconOnly ? CHIP : chipWidth(l)));
    if (side) {
      const rows = Math.max(1, Math.min(n, Math.floor((h + CHIP_GAP) / (CHIP + CHIP_GAP))));
      const cols = Math.ceil(n / rows);
      let rail = 0;
      for (let c = 0; c < cols; c++) rail += Math.max(...widths.slice(c * rows, (c + 1) * rows)) + (c ? CHIP_GAP : 0);
      return { side, iconOnly, rows, field: Math.min(w - rail - TOOLS_GAP, h) };
    }
    let rows = 1;
    let x = 0;
    for (const cw of widths) {
      if (x > 0 && x + CHIP_GAP + cw > w) {
        rows++;
        x = cw;
      } else x += (x > 0 ? CHIP_GAP : 0) + cw;
    }
    return { side, iconOnly, rows, field: Math.min(w, h - rows * CHIP - (rows - 1) * CHIP_GAP - TOOLS_GAP) };
  };
  const better = (a: ReturnType<typeof measure>, b: ReturnType<typeof measure>) => (b.field > a.field ? b : a);
  const labeled = better(measure(false, false), measure(true, false));
  const icons = better(measure(false, true), measure(true, true));
  return labeled.field >= Math.max(labeled.field, icons.field) * 0.9 ? labeled : icons;
}

/** Tools that move into the "More tools" menu first when the card is small (they are also in the widget settings). */
const VIEW_TOOLS = new Set(['rotate', 'mirror']);

/**
 * Which tools stay as chips and which go into the "More tools" menu, so the field keeps at least about 70 % of the
 * short side of the card: all chips when they fit, then the view tools (rotate, mirror) move into the menu, then
 * everything but Measure (and the active tool, so it can be seen and stopped).
 */
function splitTools(w: number, h: number, tools: ToolSpec[], more: ToolSpec) {
  const short = Math.max(0, Math.min(w, h));
  const attempt = (direct: ToolSpec[], overflow: ToolSpec[]) => {
    const shown = overflow.length ? [...direct, more] : direct;
    return { direct: shown, overflow, plan: planTools(w, h, shown.map((t) => t.label)) };
  };
  const all = attempt(tools, []);
  if (all.plan.field >= short * 0.8) return all;
  const lessView = attempt(
    tools.filter((t) => !VIEW_TOOLS.has(t.key)),
    tools.filter((t) => VIEW_TOOLS.has(t.key)),
  );
  if (lessView.overflow.length && lessView.plan.field >= short * 0.7) return lessView;
  const keep = (t: ToolSpec) => t.key === 'measure' || (!!t.pressed && !t.checkable);
  const minimal = attempt(tools.filter(keep), tools.filter((t) => !keep(t)));
  return [all, lessView, minimal].reduce((a, b) => (b.plan.field > a.plan.field ? b : a));
}

/** A measured size in screen px, as CSS px (same object while the zoom is 1, so effects keyed on it stay quiet). */
function cssSize(s: { width: number; height: number }, zoom: number): { width: number; height: number } {
  return zoom === 1 ? s : { width: s.width / zoom, height: s.height / zoom };
}

export function FieldView({
  config: raw,
  setConfig,
  compact,
  flush,
}: {
  config: FieldConfig;
  setConfig(p: Partial<FieldConfig>): void;
  compact?: boolean;
  /** Inside a widget card without body padding: the view keeps its own small inset. */
  flush?: boolean;
}) {
  const [appDefaults] = useFieldAppDefaults();
  const config = resolveFieldConfig(raw, appDefaults);
  // Every size below is in CSS px.  useElementSize measures screen px, which differ from CSS px only under the CSS
  // zoom fallback of the UI scale (a plain browser; the desktop app zooms the page itself and cssZoom is 1).  Dividing
  // it out keeps the layout thresholds, the drawing, and the label sizes the same as in the desktop app, where the
  // drawing grows with the UI scale like the rest of the interface.
  const zoom = useUiScale((s) => s.cssZoom) || 1;
  const [rootRef, rootPx] = useElementSize<HTMLDivElement>();
  const [boxRef, sizePx] = useElementSize<HTMLDivElement>();
  /** The state line and readout under the field, measured (its rows wrap; the tools plan with its real height). */
  const [footRef, footPx] = useElementSize<HTMLDivElement>();
  const root = cssSize(rootPx, zoom);
  const size = cssSize(sizePx, zoom);
  const foot = cssSize(footPx, zoom);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const autoPoses = useTopicNamesOfKind('pose');
  const autoPaths = useTopicNamesOfKind('path');
  const autoOverlays = useTopicNamesOfKind('field');
  const autoRoutes = useTopicNamesOfKind('route');
  const poseTopics = pick(config.poseTopics, autoPoses).filter((n) => n !== config.compareTopic);
  const pathTopics = pick(config.pathTopics, autoPaths);
  const overlayTopics = pick(config.overlayTopics, autoOverlays);
  const allRouteTopics = pick(config.routeTopics, autoRoutes);
  const routeTopics = config.showRoute ? allRouteTopics : [];
  const [tool, setTool] = useState<Tool>('none');
  /** The text readout: one row per pose, the pose source, and one per route (rows wrap; the full text is also the
   *  canvas's accessible name). */
  const [readoutRows, setReadoutRows] = useState<string[]>([]);
  const [readoutFull, setReadoutFull] = useState('');
  const readout = readoutFull;

  const hover = useRef<[number, number] | null>(null);
  const measure = useRef<{ a: [number, number] | null; b: [number, number] | null }>({ a: null, b: null });
  const shown = useRef(new Map<string, Shown>());
  const lastFrame = useRef(performance.now());
  const lastTrailVersion = useRef(-1);
  const viewRef = useRef<View | null>(null);
  const placerRef = useRef<Placer | null>(null);
  const overlayCache = useRef(new Map<string, OverlayCacheEntry>());
  /** The route hover targets of the last frame (badge spots are known once its labels are placed). */
  const lastHits = useRef<RouteHit[]>([]);
  /** The info box's corner of the last frame (it moves only when another corner is clearly freer). */
  const infoCorner = useRef<Corner>('br');
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreClosedAt = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  /** Per route topic: the progress step last seen and when it changed (for the capped pulse). */
  const progressSeen = useRef(new Map<string, { step: number; t: number }>());
  const odo = useRef(new OdoUncertainty());
  const poseSrc = useRef<PoseSourceState>({ src: 'unknown', tags: undefined, val: undefined, clock: null, from: '', to: '', t0: 0, text: '' });
  const cfgRef = useRef(config);
  cfgRef.current = config;
  const listsRef = useRef({ poseTopics, pathTopics, overlayTopics, routeTopics, allRouteTopics });
  listsRef.current = { poseTopics, pathTopics, overlayTopics, routeTopics, allRouteTopics };
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    if (config.compareTopic) trackPose(config.compareTopic);
  }, [config.compareTopic]);

  const mainTopic = poseTopics[0];

  function frameOf(topic: TopicInfo | undefined): Frame {
    return topicFrameOf(topic, cfgRef.current.frame);
  }
  /** The readout frame right now (with 'auto': the main pose topic's frame). */
  function displayFrame(): Frame {
    const main = listsRef.current.poseTopics[0];
    return displayFrameOf(cfgRef.current.frame, main ? useRobot.getState().topics[main] : undefined);
  }

  const markDirty = useCanvasLoop(() => {
    const canvas = canvasRef.current;
    const { width: w, height: h } = sizeRef.current;
    if (!canvas || w < 4 || h < 4) return;
    // Backing store at full screen resolution; the context draws in CSS px (the zoom folded into its transform).
    const z = zoomRef.current;
    const ctx = prepCanvas(canvas, w * z, h * z);
    if (!ctx) return;
    if (z !== 1) ctx.scale(z, z);
    const c = cfgRef.current;
    const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays, routeTopics: routes, allRouteTopics } = listsRef.current;
    const S = fieldSizeOf(c);
    // The tile letters and numbers get a band outside the field when the canvas has room (makeView decides).
    const v = makeView(w, h, S, c.rotation, c.mirror, 10, TILE_BAND);
    viewRef.current = v;
    const st = useRobot.getState();
    const P = palette();
    const disp = displayFrame();
    const rs = robotSizeOf(c, st, poses, allRouteTopics);
    const tiles = tilesOf(c);
    ctx.clearRect(0, 0, w, h);
    // One label layout for the whole frame: every layer below registers what it draws (lines, dots, footprints,
    // boxes) and asks for its labels with a priority; flush() at the end places and draws them all, highest first.
    // One placer per widget, reset every frame: its grid, records, and candidate lists are reused (no garbage per frame).
    const placer = (placerRef.current ??= new Placer(w, h, { deferred: true })).reset(w, h);
    const preset = fieldPreset(c.preset);
    drawField(ctx, v, tiles, P, disp, placer);
    if (preset) {
      // Text only where it is readable (about 500 px of field or more); shapes always.
      const labels = v.scale >= 3.5;
      for (const op of preset.ops) if (labels || op.op !== 'text') drawOp(ctx, v, op, 'pedro', rs.w, rs.l, placer, 30);
    }

    // overlays (JSON text is parsed once per new value, not on every redraw)
    const cache = overlayCache.current;
    for (const key of [...cache.keys()]) if (!overlays.includes(key)) cache.delete(key);
    for (const name of overlays) {
      const val = st.values[name] as FieldOverlay | string | undefined;
      let entry = cache.get(name);
      if (!entry || entry.src !== val) {
        let parsed: FieldOverlay | undefined;
        if (typeof val === 'string') {
          try {
            parsed = JSON.parse(val);
          } catch {
            parsed = undefined;
          }
        } else parsed = val;
        entry = { src: val, ov: parsed };
        cache.set(name, entry);
      }
      const ov = entry.ov;
      if (!ov || !Array.isArray(ov.ops)) continue;
      const frame = asFieldFrame(ov.frame) ?? frameOf(st.topics[name]);
      for (const op of ov.ops) drawOp(ctx, v, op, frame, rs.w, rs.l, placer, 40);
    }

    // paths
    paths.forEach((name, i) => {
      const pts = numArray(st.values[name]);
      if (!pts || pts.length < 4) return;
      const info = st.topics[name];
      const frame = frameOf(info);
      const conv: number[] = [];
      const scr: number[] = [];
      for (let k = 0; k + 1 < pts.length; k += 2) {
        const p = fromFrame(frame, S, pts[k], pts[k + 1]);
        conv.push(...p);
        scr.push(...toScreen(v, p[0], p[1]));
      }
      placer.path(scr, false, 0.8);
      ctx.save();
      ctx.strokeStyle = resolveColor(info?.meta?.color, SERIES_COLORS[(i + 1) % SERIES_COLORS.length]);
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 5]);
      poly(ctx, v, conv, false);
      ctx.stroke();
      ctx.restore();
    });

    let animating = false;
    const tNow = performance.now();
    const dt = Math.min(0.2, (tNow - lastFrame.current) / 1000);
    lastFrame.current = tNow;
    /** prio: on small fields only the one line with the lowest prio is kept (0 = measure, 1 = hovered step, 2 =
     *  pointer position); lines without one (pose source, compare, reference) stay out there, they would cover the field. */
    const info: { text: string; color?: string; prio?: number }[] = [];
    const RC = routeColors(P);
    const fieldPx = S * v.scale;
    const small = fieldPx < SMALL_FIELD;
    const reduceMotion = prefersReducedMotion();
    const chipFont = uiFont(LABEL_MIN_PX, 600);

    // planned routes (kind 'route'; parsed once per value by parseRoutePlan): above overlays and paths, below
    // markers, trails, and robots
    const legendKinds = new Set<LegendKind>();
    let legendInk = P.accent;
    const hitLists: RouteHit[][] = [];
    const seen = progressSeen.current;
    for (const key of [...seen.keys()]) if (!routes.includes(key)) seen.delete(key);
    routes.forEach((name, ri) => {
      const plan = parseRoutePlan(st.values[name]);
      if (!plan || !plan.steps.length) return;
      const topic = st.topics[name];
      const frame: Frame = plan.frame ?? frameOf(topic);
      const allianceInk = plan.alliance === 'red' ? RC.red : plan.alliance === 'blue' ? RC.blue : resolveColor(topic?.meta?.color, P.accent);
      const ink = resolveColor(plan.color, allianceInk);
      if (ri === 0) legendInk = ink;
      const cur = num(st.values[progressTopicName(name)]);
      const curStep = cur != null && cur >= 0 ? Math.floor(cur) : -1;
      let prog = seen.get(name);
      if (!prog || prog.step !== curStep) {
        prog = { step: curStep, t: tNow };
        seen.set(name, prog);
      }
      let pulse: number | null = null;
      const since = tNow - prog.t;
      // Only while a step of this plan is current (not after the last step, e.g. "finished"): nothing would pulse.
      if (!reduceMotion && curStep >= 0 && since < PULSE_MS && plan.steps.some((s) => s.index === curStep)) {
        pulse = (since % 1000) / 1000;
        animating = true;
      }
      const r = drawRoute(
        ctx,
        { topic: name, plan, frame, ink, robotW: rs.w, robotL: rs.l, current: cur, pulse },
        { view: v, colors: RC, placer, labels: c.routeLabels && fieldPx >= LABEL_FIELD, small },
      );
      // the list fills up at flush (badge spots), so keep the list itself
      hitLists.push(r.hits);
      r.kinds.forEach((k) => legendKinds.add(k));
    });

    // hovered step: a ring on the canvas and its tooltip first in the info box.  Badge spots are only known after the
    // labels are placed (at the end of the frame), so the pointer is matched against the last frame's targets; they
    // stay put from one frame to the next.
    let hoverHit: RouteHit | null = null;
    if (hover.current && hitLists.length) {
      const [hx, hy] = toScreen(v, hover.current[0], hover.current[1]);
      let best = Infinity;
      for (const hit of lastHits.current.length ? lastHits.current : hitLists.flat()) {
        const d = Math.hypot(hit.x - hx, hit.y - hy);
        if (d <= hit.r && d < best) {
          best = d;
          hoverHit = hit;
        }
      }
    }
    if (hoverHit) {
      ctx.save();
      ctx.strokeStyle = P.bg;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(hoverHit.x, hoverHit.y, hoverHit.r + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = P.text;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      info.push({ text: hoverHit.text, color: P.text, prio: 1 });
    }
    stageRef.current?.classList.toggle('route-hover', !!hoverHit);

    // markers (a rounded pin with its label on a chip above it, or beside it where that is taken)
    const accent = P.accent;
    for (const m of c.markers) {
      const [sx, sy] = toScreen(v, m.x, m.y);
      ctx.fillStyle = P.warn;
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 6, sy - 12);
      ctx.lineTo(sx + 6, sy - 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      placer.block(sx, sy - 7, 7);
      if (m.label) {
        const label = m.label;
        const b = chipBox(ctx, chipFont, label, 4, 1);
        // above the pin first, then right, left, below, the corners, and further out
        const ac = aroundCands(sx, sy - 7, 7, b.w, b.h, 3, placer);
        const a1 = ac[1];
        ac[1] = ac[2];
        ac[2] = ac[3];
        ac[3] = a1;
        placer.label({
          prio: 70,
          w: b.w,
          h: b.h,
          text: b.text,
          em: LABEL_MIN_PX,
          group: 'marker',
          cands: ac,
          lineCost: 0.3,
          softCost: 0.3,
          keep: true,
          draw: (box) => drawChipText(ctx, label, box, { font: chipFont, color: P.text, bg: P.panel, border: P.warn, padX: 4, padY: 1, radius: 4, src: 'field:marker' }),
        });
      }
    }

    // reference ("zero here")
    if (c.reference) {
      const [rx, ry] = toScreen(v, c.reference.x, c.reference.y);
      ctx.strokeStyle = P.alt;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rx - 9, ry);
      ctx.lineTo(rx + 9, ry);
      ctx.moveTo(rx, ry - 9);
      ctx.lineTo(rx, ry + 9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rx, ry, 5, 0, Math.PI * 2);
      ctx.stroke();
      placer.block(rx, ry, 9);
    }

    // trails + robots
    const now = robotNowMs();
    const trailMs = Math.max(0, c.trailSeconds) * 1000;
    let mainShown: Shown | null = null;
    let mainSource = 'unknown' as PoseSource;

    poses.forEach((name, i) => {
      const topic = st.topics[name];
      const frame = frameOf(topic);
      const color = resolveColor(topic?.meta?.color, SERIES_COLORS[i % SERIES_COLORS.length]);
      if (trailMs > 0) {
        const trail = getTrail(name);
        const ref = now > 0 ? now : trail.length ? trail[trail.length - 1].t : 0;
        ctx.save();
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        for (let k = trail.length - 1; k > 0; k--) {
          const p1 = trail[k];
          const age = ref - p1.t;
          if (age > trailMs) break;
          const p0 = trail[k - 1];
          const a = 1 - age / trailMs;
          const [x0, y0] = fromFrame(frame, S, p0.x, p0.y);
          const [x1, y1] = fromFrame(frame, S, p1.x, p1.y);
          const segDt = (p1.t - p0.t) / 1000;
          const speed = segDt > 0 ? Math.hypot(x1 - x0, y1 - y0) / segDt : 0;
          ctx.strokeStyle = c.trailBySpeed ? speedColor(speed, 60) : color;
          ctx.globalAlpha = Math.max(0.05, a * 0.9);
          const [s0x, s0y] = toScreen(v, x0, y0);
          const [s1x, s1y] = toScreen(v, x1, y1);
          ctx.beginPath();
          ctx.moveTo(s0x, s0y);
          ctx.lineTo(s1x, s1y);
          ctx.stroke();
          // a faint line for the layout: a label over the trail gets its chip
          placer.line(s0x, s0y, s1x, s1y, 0.2);
        }
        ctx.restore();
      }
      if (c.showStartGhost && i === 0) {
        const sp = getStartPose(name);
        if (sp) {
          const [gx, gy] = fromFrame(frame, S, sp.x, sp.y);
          drawRobot(ctx, v, gx, gy, frameHeadingToPedro(frame, sp.h), {
            color: P.muted,
            w: rs.w,
            l: rs.l,
            ghost: true,
            label: c.showLabels ? 'start' : undefined,
            labelBelow: true,
            placer,
            labelPrio: 50,
            // left out rather than drawn over the live robot's label when the robot is still near its start
            labelOptional: true,
          });
        }
      }
      const pose = numArray(st.values[name]);
      if (!pose || pose.length < 2) return;
      const [tx, ty] = fromFrame(frame, S, pose[0], pose[1]);
      const th = frameHeadingToPedro(frame, pose[2] ?? 0);
      let sh = shown.current.get(name);
      if (!sh || !c.smooth || Math.hypot(sh.x - tx, sh.y - ty) > 30) {
        sh = { x: tx, y: ty, h: th };
      } else {
        const k = 1 - Math.exp(-dt / 0.045);
        let dh = th - sh.h;
        while (dh > Math.PI) dh -= 2 * Math.PI;
        while (dh < -Math.PI) dh += 2 * Math.PI;
        sh = { x: sh.x + (tx - sh.x) * k, y: sh.y + (ty - sh.y) * k, h: sh.h + dh * k };
        if (Math.hypot(sh.x - tx, sh.y - ty) > 0.02 || Math.abs(dh) > 0.001) animating = true;
      }
      shown.current.set(name, sh);
      if (i !== 0) {
        drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, w: rs.w, l: rs.l, label: c.showLabels ? shortName(name) : undefined, placer, labelPrio: 90 });
        return;
      }
      mainShown = sh;

      // Pose source of the main robot: tag fix (green, solid, tag glyph) vs odometry only (amber, dashed, ring).
      const ps = poseSrc.current;
      const tags = c.poseSource === 'off' ? undefined : readTags(st, pose, c.tagsTopic);
      const src = poseSourceOf(tags);
      mainSource = src;
      const robotNow = robotNowMs();
      const clock = robotNow > 0 ? 'robot' : 'local';
      const clk = robotNow > 0 ? robotNow : tNow;
      if (ps.clock !== clock) {
        odo.current.reset();
        ps.clock = clock;
        ps.val = undefined;
      }
      if (pose !== ps.val || src !== odo.current.source) {
        // The robot re-sends a value only when it changes, so a fix holds until the value that ends it: count the
        // time since tags from now, not from when the (possibly long-standing) fix was first seen.
        if (src === 'odometry' && odo.current.source === 'fix') odo.current.update('fix', tx, ty, clk);
        odo.current.update(src, tx, ty, clk);
        ps.val = pose;
      }
      ps.src = src;
      ps.tags = tags;
      const target = src === 'fix' ? RC.fix : src === 'odometry' ? RC.odo : color;
      if (target !== ps.to) {
        const shownNow = ps.to ? mixColor(ps.from, ps.to, Math.min(1, (tNow - ps.t0) / FADE_MS)) : target;
        ps.from = reduceMotion ? target : shownNow;
        ps.to = target;
        ps.t0 = tNow;
      }
      const k = Math.min(1, (tNow - ps.t0) / FADE_MS);
      if (k < 1 && !reduceMotion) animating = true;
      const drawColor = reduceMotion ? target : mixColor(ps.from, ps.to, k);
      const [rsx, rsy] = toScreen(v, sh.x, sh.y);
      const halfDiag = Math.hypot(rs.w, rs.l) / 2;
      if (src === 'odometry') {
        // The ring sits outside the footprint by the uncertainty, so it is visible from the first inch.
        const rr = (halfDiag + odo.current.radiusIn(clk)) * v.scale;
        ctx.save();
        ctx.fillStyle = withAlpha(RC.odo, 0.07);
        ctx.strokeStyle = RC.odo;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(rsx, rsy, rr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        // the ring for the layout too (as a 24-sided polygon): a label crossing it gets its chip or moves off it
        const ring: number[] = [];
        for (let k = 0; k < 24; k++) ring.push(rsx + Math.cos((k * Math.PI) / 12) * rr, rsy + Math.sin((k * Math.PI) / 12) * rr);
        placer.path(ring, true, 0.5);
      }
      let suffix = '';
      let line = '';
      if (src === 'fix') {
        const n = Math.max(1, Math.round(tags ?? 1));
        suffix = ` · tags ${n}`;
        line = `Pose: tag fix (${n} tag${n === 1 ? '' : 's'})`;
      } else if (src === 'odometry') {
        const since = odo.current.sinceFixSec(clk);
        suffix = since != null ? ` · odometry ${fmt1(since)} s` : ' · odometry';
        line = since != null ? `Pose: odometry only, ${fmt1(since)} s since tags` : 'Pose: odometry only, no tag fix yet';
      }
      ps.text = line;
      if (src === 'fix') {
        // the tag glyph first, so the robot label (placed at the flush) keeps off it
        const gs = small ? 7 : 9;
        const gx = rsx + halfDiag * v.scale * 0.72 + gs * 0.3;
        const gy = rsy + halfDiag * v.scale * 0.72 + gs * 0.3;
        placer.block(gx, gy, gs / 2 + 2.5);
      }
      drawRobot(ctx, v, sh.x, sh.y, sh.h, {
        color: drawColor,
        w: rs.w,
        l: rs.l,
        dash: src === 'odometry' ? [6, 4] : undefined,
        fillAlpha: src === 'odometry' ? 0.12 : undefined,
        label: c.showLabels ? shortName(name) + (small ? '' : suffix) : undefined,
        placer,
        labelPrio: 100,
      });
      if (src === 'fix') {
        const gs = small ? 7 : 9;
        tagGlyph(ctx, rsx + halfDiag * v.scale * 0.72 + gs * 0.3, rsy + halfDiag * v.scale * 0.72 + gs * 0.3, gs, drawColor, P.panel, P.bg);
      }
      // In the info box from INFO_POSE_FIELD up; on smaller fields the box would sit on the robot, and the robot's label
      // ("· tags 2", "· odometry 1.4 s") and the readout row under the field already say it.
      if (line && fieldPx >= INFO_POSE_FIELD) info.push({ text: line, color: target });
    });
    if (!mainShown) poseSrc.current.text = '';

    // vision / second pose comparison
    if (c.compareTopic) {
      const cp = numArray(st.values[c.compareTopic]);
      if (cp && cp.length >= 2) {
        const frame = frameOf(st.topics[c.compareTopic]);
        const [cx, cy] = fromFrame(frame, S, cp[0], cp[1]);
        const ch = frameHeadingToPedro(frame, cp[2] ?? 0);
        const col = P.alt;
        drawRobot(ctx, v, cx, cy, ch, {
          color: col,
          w: rs.w,
          l: rs.l,
          ghost: true,
          label: c.showLabels ? shortName(c.compareTopic) : undefined,
          labelBelow: true,
          placer,
          labelPrio: 80,
        });
        const mainName = poses[0];
        const main = mainName ? numArray(st.values[mainName]) : undefined;
        if (mainName && main && main.length >= 2) {
          const mainFrame = frameOf(st.topics[mainName]);
          const [mx, my] = fromFrame(mainFrame, S, main[0], main[1]);
          const [a0, a1] = toScreen(v, mx, my);
          const [b0, b1] = toScreen(v, cx, cy);
          ctx.save();
          ctx.strokeStyle = col;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(a0, a1);
          ctx.lineTo(b0, b1);
          ctx.stroke();
          ctx.restore();
          placer.line(a0, a1, b0, b1, 0.8);
          const d = Math.hypot(cx - mx, cy - my);
          const dh = wrapDeg(deg(ch - frameHeadingToPedro(mainFrame, main[2] ?? 0)));
          info.push({ text: `${shortName(c.compareTopic)} vs ${shortName(mainName)}: ${d.toFixed(1)} in, ${dh.toFixed(1)}°`, color: col });
        }
      }
    }

    if (c.reference && mainShown) {
      const m = mainShown as Shown;
      // pedro displacement, shown in the readout frame
      const [dx, dy] = pedroVectorToFrame(disp, m.x - c.reference.x, m.y - c.reference.y);
      info.push({
        text: `From reference: ${Math.hypot(dx, dy).toFixed(1)} in (dx ${dx.toFixed(1)}, dy ${dy.toFixed(1)}), ${wrapDeg(deg(m.h - c.reference.h)).toFixed(1)}°`,
        color: P.alt,
      });
    }

    // measure tool (its distance on a chip by the middle of the line; above everything but the robot label)
    const ms = measure.current;
    const b = ms.b ?? (toolRef.current === 'measure' ? hover.current : null);
    if (ms.a) {
      const [ax, ay] = toScreen(v, ms.a[0], ms.a[1]);
      ctx.save();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(ax, ay, 4, 0, Math.PI * 2);
      ctx.fill();
      placer.block(ax, ay, 4);
      if (b) {
        const [bx, by] = toScreen(v, b[0], b[1]);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.setLineDash(ms.b ? [] : [5, 4]);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
        placer.line(ax, ay, bx, by, 1);
        placer.block(bx, by, 4);
        const [dx, dy] = pedroVectorToFrame(disp, b[0] - ms.a[0], b[1] - ms.a[1]);
        const d = Math.hypot(dx, dy);
        const ang = deg(Math.atan2(dy, dx));
        const label = `${d.toFixed(1)} in`;
        const font = '700 13px ' + (cssVar('--font-mono') || 'monospace');
        const cb = chipBox(ctx, font, label, 5, 2);
        const mxp = (ax + bx) / 2;
        const myp = (ay + by) / 2;
        placer.label({
          prio: 97,
          w: cb.w,
          h: cb.h,
          text: cb.text,
          em: 13,
          group: 'measure',
          cands: aroundCands(mxp, myp, 4, cb.w, cb.h, 4, placer),
          lineCost: 1,
          keep: true,
          draw: (box) => drawChipText(ctx, label, box, { font, color: P.text, bg: P.panel, border: accent, padX: 5, padY: 2, radius: 5, src: 'field:measure' }),
        });
        info.push({
          text: small
            ? `${d.toFixed(1)} in, ${ang.toFixed(0)}°`
            : `Measure: ${d.toFixed(2)} in, angle ${ang.toFixed(1)}° (dx ${dx.toFixed(1)}, dy ${dy.toFixed(1)})`,
          color: accent,
          prio: 0,
        });
      }
      ctx.restore();
    }

    // hover readout (in the readout frame; tile names follow the drawing)
    const hp = hover.current;
    if (hp && hp[0] >= 0 && hp[1] >= 0 && hp[0] <= S && hp[1] <= S) {
      const [fx0, fy0] = toFrame(disp, S, hp[0], hp[1]);
      info.push({
        text: small ? `x ${fx0.toFixed(0)} y ${fy0.toFixed(0)}` : `x ${fx0.toFixed(1)}  y ${fy0.toFixed(1)} in  ${tileName(S, tiles, hp[0], hp[1])}`,
        prio: 2,
      });
    }
    // Small fields (under about 220 px): one short line in small type, and only while the pointer or a tool asks for
    // it; at 150 to 200 px a full box would cover a third of the field.
    let shownInfo = info;
    if (small) {
      const best = info.filter((l) => l.prio != null).sort((a, b) => a.prio! - b.prio!)[0];
      shownInfo = best ? [best] : [];
    }
    // The boxes sit in the field's corners where the tile labels have a band (cornerAnchor), so they never cover them;
    // they are registered in the placer, so no label is placed under them.
    // With bands they stay inside the field (bounds) and wrap their lines to at most about 60 % of its width, so the
    // other corners (the origin's axis glyphs, the legend) keep their room.
    const fr = fieldRect(v);
    const bounds = v.tileBand ? { x: fr.x + 6, y: fr.y + 6, w: fr.w - 12, h: fr.h - 12 } : undefined;
    const maxW = Math.max(220, fieldPx * 0.6);
    const infoOpts = small ? { small: true, maxLines: 1, placer } : { placer, bounds, maxW };
    // The corner with the least under it (the robot's footprint above all, then marks and boxes), so the box does not
    // cover the robot it describes; it keeps its corner until another is clearly freer, so it does not hop around
    // while the robot drives.  The tool tip owns the top-right corner while a tool is on.
    let corner = infoCorner.current;
    if (shownInfo.length) {
      const corners = INFO_CORNERS.filter((k) => toolRef.current === 'none' || k !== 'tr');
      const costOf = (k: Corner) => {
        const [ax, ay] = cornerAnchor(v, w, h, k, 6);
        const box = drawInfoBox(ctx, shownInfo, ax, ay, k, P, { ...infoOpts, dry: true });
        return box ? placer.areaCost(box) + corners.indexOf(k) * 0.5 : Infinity;
      };
      let best = corners[0];
      let bestCost = Infinity;
      for (const k of corners) {
        const cost = costOf(k);
        if (cost < bestCost) {
          best = k;
          bestCost = cost;
        }
      }
      if (!corners.includes(corner) || costOf(corner) > bestCost + 2) corner = best;
      infoCorner.current = corner;
    }
    const [ibx, iby] = cornerAnchor(v, w, h, corner, 6);
    const infoBox = drawInfoBox(ctx, shownInfo, ibx, iby, corner, P, infoOpts);
    let tipBox: ReturnType<typeof drawInfoBox> = null;
    if (toolRef.current !== 'none') {
      const wide = w >= 330;
      const tip =
        toolRef.current === 'measure'
          ? wide
            ? 'Measure: click two points (Esc to stop)'
            : 'Click two points'
          : wide
            ? 'Marker: click to add, click a marker to remove'
            : 'Click to add or remove';
      const [tbx, tby] = cornerAnchor(v, w, h, 'tr', 8);
      tipBox = drawInfoBox(ctx, [{ text: tip, color: accent }], tbx, tby, 'tr', P, { placer, bounds, maxW });
    }

    // legend: only the kinds on the field, plus the pose sources while the source is known (from LABEL_FIELD up, like
    // the step labels: on smaller fields a legend box would cover what it explains), in the least crowded corner
    if (c.showLegend && fieldPx >= LABEL_FIELD) {
      if (mainSource !== 'unknown') {
        legendKinds.add('fix');
        legendKinds.add('odo');
      }
      drawLegend(ctx, legendKinds, legendInk, RC, P, w, h, [infoBox, tipBox], { placer, view: v });
    }

    // last: every label of the frame, highest priority first (robot labels, the current step, badges, field text, tiles)
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    placer.flush();
    lastHits.current = hitLists.flat();
    return animating;
  });

  // Redraw on data, size, config, and trail changes.  Only this widget's own topics count: the store's values
  // object changes on every flush (about 50 Hz) even when only unrelated telemetry moved.
  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        if (s.topics !== p.topics) return markDirty();
        if (s.values === p.values) return;
        // every route topic, also when routes are hidden: a plan's robot size sets the footprint
        const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays, allRouteTopics: routes } = listsRef.current;
        for (const n of poses) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of paths) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of overlays) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of routes) {
          if (s.values[n] !== p.values[n]) return markDirty();
          const step = progressTopicName(n);
          if (s.values[step] !== p.values[step]) return markDirty();
        }
        const cmp = cfgRef.current.compareTopic;
        if (cmp && s.values[cmp] !== p.values[cmp]) return markDirty();
        if (cfgRef.current.poseSource !== 'off') {
          const tt = resolveTagsTopic(s.topics, cfgRef.current.tagsTopic);
          if (tt && s.values[tt] !== p.values[tt]) markDirty();
        }
      }),
    [markDirty],
  );
  useEffect(markDirty, [
    size.width,
    size.height,
    zoom,
    JSON.stringify(config),
    poseTopics.join(),
    pathTopics.join(),
    overlayTopics.join(),
    routeTopics.join(),
    allRouteTopics.join(),
    tool,
    markDirty,
  ]);
  useInterval(() => {
    const v = trailVersion();
    // Odometry only: the uncertainty ring and "s since tags" grow with time even while the robot stands still.
    if (v !== lastTrailVersion.current || cfgRef.current.trailSeconds > 0 || poseSrc.current.src === 'odometry') {
      lastTrailVersion.current = v;
      markDirty();
    }
  }, 100);

  // text readout for screen readers and quick reading (4 Hz): rows under the field (pose, pose source, route), and
  // the full text (with where the route ends) as the canvas's accessible name and the rows' tooltip
  useInterval(() => {
    const st = useRobot.getState();
    const rows: string[] = [];
    const full: string[] = [];
    const disp = displayFrame();
    for (const name of listsRef.current.poseTopics.slice(0, 3)) {
      const p = numArray(st.values[name]);
      if (!p || p.length < 2) continue;
      const S = fieldSizeOf(cfgRef.current);
      const tf = frameOf(st.topics[name]);
      const [x, y] = toFrame(disp, S, ...fromFrame(tf, S, p[0], p[1]));
      const hd = pedroHeadingToFrame(disp, frameHeadingToPedro(tf, p[2] ?? 0));
      rows.push(`${shortName(name)}: x ${fx(x)}, y ${fx(y)}, heading ${fx(wrapDeg(deg(hd)))}°`);
    }
    // No pose: the state line under the field says so (and why); the accessible name gets the same words.
    if (!rows.length) full.push(st.status === 'connected' || st.source === 'replay' ? 'No robot pose yet' : 'Waiting for the robot');
    if (poseSrc.current.text) rows.push(poseSrc.current.text);
    full.push(...rows);
    for (const name of listsRef.current.routeTopics.slice(0, 2)) {
      const plan = parseRoutePlan(st.values[name]);
      if (!plan) continue;
      let tail = '';
      const cur = num(st.values[progressTopicName(name)]);
      if (cur != null && cur >= 0) {
        const step = plan.steps.find((x) => x.index === Math.floor(cur));
        if (step) tail += ` Now on step ${step.number}: ${step.text.replace(/[.\s]+$/, '')}.`;
      }
      // the amber "!" on the canvas, in words
      const flagged = plan.steps.filter((x) => x.error).map((x) => x.number);
      if (flagged.length) {
        const list = flagged.length < 3 ? flagged.join(' and ') : `${flagged.slice(0, -1).join(', ')}, and ${flagged[flagged.length - 1]}`;
        tail += ` Flagged by the checker: step${flagged.length === 1 ? '' : 's'} ${list}.`;
      }
      rows.push(planSummary(plan, { end: false }) + tail);
      full.push(planSummary(plan) + tail);
    }
    setReadoutRows((r) => (r.length === rows.length && r.every((x, i) => x === rows[i]) ? r : rows));
    const text = full.join(' · ');
    setReadoutFull((r) => (r === text ? r : text));
  }, 250);

  // Escape stops the active tool
  useEffect(() => {
    if (tool === 'none') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTool('none');
        measure.current = { a: null, b: null };
        markDirty();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, markDirty]);

  function fieldPoint(e: React.PointerEvent | React.MouseEvent): [number, number] | null {
    const v = viewRef.current;
    const el = canvasRef.current;
    if (!v || !el) return null;
    const r = el.getBoundingClientRect();
    const z = zoomRef.current; // screen px -> the drawing's CSS px
    return toField(v, (e.clientX - r.left) / z, (e.clientY - r.top) / z);
  }

  function snap(p: [number, number]): [number, number] {
    // snap to a robot center or marker within 3 in (tape-measure checks start from the robot)
    const st = useRobot.getState();
    const S = fieldSizeOf(config);
    const cands: [number, number][] = config.markers.map((m) => [m.x, m.y]);
    for (const name of poseTopics) {
      const pose = numArray(st.values[name]);
      if (pose && pose.length >= 2) cands.push(fromFrame(frameOf(st.topics[name]), S, pose[0], pose[1]));
    }
    for (const c of cands) if (Math.hypot(c[0] - p[0], c[1] - p[1]) < 3) return c;
    return p;
  }

  async function onClick(e: React.MouseEvent) {
    const p = fieldPoint(e);
    if (!p) return;
    if (tool === 'measure') {
      const m = measure.current;
      const q = snap(p);
      if (!m.a || m.b) measure.current = { a: q, b: null };
      else measure.current = { a: m.a, b: q };
      markDirty();
    } else if (tool === 'marker') {
      const near = config.markers.findIndex((m) => Math.hypot(m.x - p[0], m.y - p[1]) < 3);
      if (near >= 0) {
        setConfig({ markers: config.markers.filter((_, i) => i !== near) });
        return;
      }
      const label = await askText({ title: 'Add a marker', label: 'Label (optional)', placeholder: 'e.g. start, shot spot 2', okLabel: 'Add marker' });
      if (label === null) return;
      setConfig({ markers: [...config.markers, { x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, label: label.trim() }] });
    }
  }

  function zeroHere() {
    const st = useRobot.getState();
    if (!mainTopic) return;
    const pose = numArray(st.values[mainTopic]);
    if (!pose || pose.length < 2) return;
    const tf = frameOf(st.topics[mainTopic]);
    const [x, y] = fromFrame(tf, fieldSizeOf(config), pose[0], pose[1]);
    // stored in the pedro (drawing) frame, like markers
    setConfig({ reference: { x, y, h: frameHeadingToPedro(tf, pose[2] ?? 0) } });
  }

  // Empty state: the field keeps drawing; a state line under it (never over it) says why there is no robot and how to
  // get one.
  const live = useRobot((s) => s.status === 'connected' || s.source === 'replay');
  const hasPose = useRobot((s) =>
    poseTopics.some((n) => {
      const v = s.values[n];
      return Array.isArray(v) && v.length >= 2;
    }),
  );
  const opModeSeen = useOpModeSeen();
  let chip: { kind: WidgetStateKind; title: string; hint: string; icon?: StateIconName } | null = null;
  if (!hasPose) {
    if (!live) chip = { kind: 'offline', title: 'Waiting for the robot', hint: 'Connect to the robot, or replay a recording, to see it on the field.' };
    else if (!poseTopics.length)
      chip = opModeSeen
        ? { kind: 'empty', title: 'This robot publishes no pose', hint: POSE_HINT, icon: 'field' }
        : { kind: 'waiting', title: 'No robot pose yet', hint: `Poses usually appear once an OpMode runs. ${POSE_HINT}`, icon: 'field' };
    else
      chip = {
        kind: 'waiting',
        title: 'No robot pose yet',
        hint: `${poseTopics[0]} shows on the field as soon as the robot sends it, usually once an OpMode runs.`,
        icon: 'field',
      };
  }

  const routeCount = routeTopics.length ? `, ${routeTopics.length} planned route${routeTopics.length === 1 ? '' : 's'}` : '';
  const ariaLabel = `Field view, ${poseTopics.length} robot pose${poseTopics.length === 1 ? '' : 's'}, ${pathTopics.length} path${pathTopics.length === 1 ? '' : 's'}${routeCount}. ${readout}${chip ? ` ${chip.hint}` : ''}`;
  const poseSourceAvail = useRobot((s) => {
    if (config.poseSource === 'off' || !mainTopic) return false;
    const p = s.values[mainTopic];
    return (Array.isArray(p) && p.length >= 4) || !!resolveTagsTopic(s.topics, config.tagsTopic);
  });

  const tools: ToolSpec[] = [
    {
      key: 'measure',
      icon: 'ruler',
      label: 'Measure',
      title: 'Measure: click two points for the distance (inches) and angle; Esc stops',
      pressed: tool === 'measure',
      onClick: () => {
        setTool(tool === 'measure' ? 'none' : 'measure');
        measure.current = { a: null, b: null };
      },
    },
    {
      key: 'marker',
      icon: 'flag',
      label: 'Marker',
      title: 'Markers: click the field to drop a labeled marker; click a marker to remove it',
      pressed: tool === 'marker',
      onClick: () => setTool(tool === 'marker' ? 'none' : 'marker'),
    },
    {
      key: 'zero',
      icon: 'crosshair',
      label: 'Zero here',
      title: "Remember the robot's pose now; the readout shows how far it is from here (drift check)",
      disabled: !mainTopic,
      onClick: zeroHere,
    },
  ];
  if (config.reference) tools.push({ key: 'clearRef', icon: 'x', label: 'Clear ref', title: 'Forget the reference point', onClick: () => setConfig({ reference: null }) });
  tools.push({ key: 'trail', icon: 'eraser', label: 'Clear trail', title: 'Clear the trail of every robot', onClick: () => clearTrails() });
  if (routeTopics.length > 0 || poseSourceAvail) {
    tools.push({
      key: 'legend',
      icon: 'sort',
      label: 'Legend',
      title: 'Show or hide the legend: route step shapes and the pose source (hidden on very small fields)',
      ariaLabel: 'Legend',
      pressed: config.showLegend,
      checkable: true,
      onClick: () => setConfig({ showLegend: !config.showLegend }),
    });
  }
  if (!compact) {
    tools.push({
      key: 'rotate',
      icon: 'rotate',
      label: `${config.rotation}°`,
      title: `Rotate the view 90° (now ${config.rotation}°)`,
      ariaLabel: `Rotate view (now ${config.rotation}°)`,
      onClick: () => setConfig({ rotation: (((config.rotation + 90) % 360) as Rotation) }),
    });
    tools.push({
      key: 'mirror',
      icon: 'mirror',
      label: 'Mirror',
      title: 'Mirror the view left/right',
      pressed: config.mirror,
      checkable: true,
      onClick: () => setConfig({ mirror: !config.mirror }),
    });
  }

  const pad = flush ? 8 : 0;
  const innerW = Math.max(0, root.width - pad * 2);
  const innerH = Math.max(0, root.height - pad * 2);
  const showReadout = innerH >= 300 && innerW >= 240;
  // Under the field, across the whole card (also beside a tool rail, so its width never depends on where the tools
  // go): the state line while there is no pose, then the readout rows.  Both wrap instead of being cut; the tools plan
  // with the height the browser measured (a ResizeObserver, not a read per frame).
  const visibleRows = showReadout ? readoutRows : [];
  const footShown = !!chip || visibleRows.length > 0;
  const stateHint = !!chip && showReadout && innerW >= 320;
  const footH = footShown ? Math.ceil(foot.height) + FOOT_GAP : 0;
  const moreTool: ToolSpec = {
    key: 'more',
    icon: 'more',
    label: 'More tools',
    title: 'More field tools',
    onClick: () => {
      // A click on the button while its menu is open closes the menu (mousedown) and must not reopen it.
      if (performance.now() - moreClosedAt.current < 250) return;
      const r = moreBtnRef.current?.getBoundingClientRect();
      if (r) setMoreAt({ x: r.left, y: r.bottom + 4 });
    },
  };
  const { direct, overflow, plan } = splitTools(innerW, innerH - footH, tools, moreTool);
  const overflowItems: MenuEntry[] = overflow.map((t) => ({
    label: t.ariaLabel ?? t.label,
    text: t.ariaLabel ?? t.label,
    desc: t.title,
    icon: <Icon name={t.icon} size={15} />,
    disabled: t.disabled,
    checked: t.checkable ? !!t.pressed : undefined,
    onSelect: t.onClick,
  }));
  const hasOverflow = overflow.length > 0;
  useEffect(() => {
    if (!hasOverflow) setMoreAt(null);
  }, [hasOverflow]);
  const closeMore = () => {
    moreClosedAt.current = performance.now();
    setMoreAt(null);
    moreBtnRef.current?.focus();
  };

  return (
    <div ref={rootRef} className={`sp-field ${plan.side ? 'side' : ''} ${flush ? 'pad' : ''}`}>
      <div className="sp-field-main">
        <div
          className={`sp-tools ${plan.side ? 'rail' : ''}`}
          role="group"
          aria-label="Field tools"
          style={plan.side ? { gridTemplateRows: `repeat(${plan.rows}, ${CHIP}px)` } : undefined}
        >
          {direct.map((t) =>
            t.key === 'more' ? (
              <Tool
                key={t.key}
                ref={moreBtnRef}
                icon={t.icon}
                label={t.label}
                title={t.title}
                aria-haspopup="menu"
                aria-expanded={!!moreAt}
                on={!!moreAt}
                iconOnly={plan.iconOnly}
                onClick={t.onClick}
              />
            ) : (
              <Tool
                key={t.key}
                icon={t.icon}
                label={t.label}
                title={t.title}
                aria-label={t.ariaLabel}
                aria-pressed={t.pressed}
                on={!!t.pressed}
                iconOnly={plan.iconOnly}
                disabled={t.disabled}
                onClick={t.onClick}
              />
            ),
          )}
        </div>
        <div ref={stageRef} className={`sp-field-stage ${tool === 'none' ? '' : 'tool'}`}>
          <div ref={boxRef} className="sp-abs">
            <canvas
              ref={canvasRef}
              className="sp-canvas"
              tabIndex={0}
              role="img"
              aria-label={ariaLabel}
              onPointerMove={(e) => {
                hover.current = fieldPoint(e);
                markDirty();
              }}
              onPointerLeave={() => {
                hover.current = null;
                markDirty();
              }}
              onClick={onClick}
            />
          </div>
        </div>
      </div>
      {moreAt && overflowItems.length > 0 && (
        <PopupMenu x={moreAt.x} y={moreAt.y} items={overflowItems} onClose={closeMore} label="More field tools" minWidth={220} />
      )}
      <div ref={footRef} className="sp-field-foot" style={footShown ? undefined : { display: 'none' }}>
        {chip && (
          <div className="sp-field-state">
            {/* A narrow card has no room for the words: the tile alone, the title in its tooltip and read out. */}
            <WidgetState kind={chip.kind} title={chip.title} hint={chip.hint} icon={chip.icon} compact action={null} className={innerW >= 150 ? undefined : 'ws-tile-only'} />
            {stateHint && (
              <span className="sp-field-state-hint" aria-hidden>
                {chip.hint}
              </span>
            )}
          </div>
        )}
        {/* Each row wraps (never cut); the canvas's accessible name has the full text, ends of routes included. */}
        {visibleRows.length > 0 && (
          <div className="sp-field-readout" title={readout} aria-live="off">
            {visibleRows.map((r, i) => (
              <div key={i} className="sp-field-readout-row">
                {r}
              </div>
            ))}
          </div>
        )}
      </div>
      {!showReadout && readoutRows.length > 0 && (
        <div className="sp-sr-only" aria-live="off">
          {readoutRows.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
        </div>
      )}
    </div>
  );
}

function FieldWidget({ config, setConfig }: WidgetProps<FieldConfig>) {
  return <FieldView config={config} setConfig={setConfig} compact={false} flush />;
}

const FRAME_OPTIONS: { value: FrameSetting; label: string }[] = [
  { value: 'auto', label: 'Automatic: the frame the robot code names, else Pedro' },
  { value: 'pedro', label: 'Pedro: origin in the red audience corner, 0 to 144 in' },
  { value: 'ftc', label: 'FTC field frame: origin at the center, -72 to 72 in' },
];

/** The robot size the field would use without its own override (for the settings hint). */
function useAutoRobotSize(app: FieldAppDefaults, poseSetting: string[] | null, routeSetting: string[] | null): { w: number; l: number; source: RobotSizeSource } {
  const autoPoses = useTopicNamesOfKind('pose');
  const autoRoutes = useTopicNamesOfKind('route');
  const poses = pick(poseSetting, autoPoses);
  const routes = pick(routeSetting, autoRoutes);
  // a string, so the selector result compares by value
  const key = useRobot((s) => {
    const r = robotSizeOf({ appRobot: app.robotW && app.robotL ? { w: app.robotW, l: app.robotL } : undefined }, s, poses, routes);
    return `${r.w}|${r.l}|${r.source}`;
  });
  const [w, l, source] = key.split('|');
  return { w: Number(w), l: Number(l), source: source as RobotSizeSource };
}

export function FieldSettings({ config: raw, setConfig }: WidgetSettingsProps<FieldConfig>) {
  const [app] = useFieldAppDefaults();
  const config = { ...FIELD_DEFAULTS, ...raw };
  const resolved = resolveFieldConfig(raw, app);
  const autoSize = useAutoRobotSize(app, config.poseTopics, config.routeTopics);
  const customSize = !!(config.robotW && config.robotL);
  const appPresetName = FIELD_PRESETS.find((p) => p.id === (app.preset ?? DEFAULT_FIELD_PRESET))?.name ?? 'Plain tiles';
  const appFrameName = { auto: 'Automatic', pedro: 'Pedro', ftc: 'FTC field frame' }[app.frame ?? 'auto'];
  const overridden = config.frame !== undefined || config.preset !== undefined || customSize;
  return (
    <div className="form-grid">
      <Row label="Robots (pose topics)">
        <TopicListInput value={config.poseTopics} onChange={(v) => setConfig({ poseTopics: v })} autoText="Automatic: every pose topic" filter={(t) => t.kind === 'pose' || t.type === 'double[]'} />
      </Row>
      <Row label="Paths">
        <TopicListInput value={config.pathTopics} onChange={(v) => setConfig({ pathTopics: v })} autoText="Automatic: every path topic" filter={(t) => t.kind === 'path' || t.type === 'double[]'} />
      </Row>
      <Row label="Overlays">
        <TopicListInput value={config.overlayTopics} onChange={(v) => setConfig({ overlayTopics: v })} autoText="Automatic: every field overlay topic" filter={(t) => t.kind === 'field' || t.type === 'json'} />
      </Row>
      <Row
        label="Routes"
        hint="Planned autonomous routes (topic kind route): drive lines, intake and score spots, waits, park, and the end pose. The robot's progress topic (the route name plus Step) dims finished steps and highlights the current one."
      >
        <TopicListInput value={config.routeTopics} onChange={(v) => setConfig({ routeTopics: v })} autoText="Automatic: every route topic" filter={(t) => t.kind === 'route' || t.type === 'json'} />
      </Row>
      <Row label="Route display" hint="Labels and the legend are left out when the field is too small to read them; the shapes stay.">
        <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showRoute} onChange={(e) => setConfig({ showRoute: e.target.checked })} /> Show routes
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.routeLabels} onChange={(e) => setConfig({ routeLabels: e.target.checked })} /> Step labels
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showLegend} onChange={(e) => setConfig({ showLegend: e.target.checked })} /> Legend
          </label>
        </div>
      </Row>
      <Row
        label="Pose source"
        hint="Tag fix: the first robot is drawn green and solid with a tag glyph while AprilTags confirm its pose. Odometry only: amber and dashed, with a ring that grows with the distance and time since the last fix. The tag count comes from the pose's 4th value, else the tags topic (automatic: Limelight/tagCount, else Limelight/valid)."
      >
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Seg
            ariaLabel="Pose source"
            value={config.poseSource}
            onChange={(v) => setConfig({ poseSource: v })}
            options={[
              { value: 'auto', label: 'Show' },
              { value: 'off', label: 'Off' },
            ]}
          />
          <TopicInput value={config.tagsTopic} onChange={(v) => setConfig({ tagsTopic: v })} placeholder="Tags topic: automatic" />
        </div>
      </Row>
      <Row label="Compare with" hint="A second pose, e.g. the vision estimate, drawn dashed with its distance to the first robot. Empty = off.">
        <TopicInput value={config.compareTopic} onChange={(v) => setConfig({ compareTopic: v })} placeholder="Field/Vision" />
      </Row>
      <Row
        label="Frame"
        hint="Topics whose robot code names a frame (Kinetic.setFieldFrame) always use it; this frame is for the others and for the readouts. The FTC field frame is the official one (Road Runner, SparkFun OTOS, and SDK AprilTag poses): +y from the red wall toward blue, turned 90° from Pedro."
      >
        <select
          className="select"
          value={config.frame ?? ''}
          onChange={(e) => setConfig({ frame: (e.target.value || undefined) as FrameSetting | undefined })}
          aria-label="Frame"
          style={{ maxWidth: '100%' }}
        >
          <option value="">App default ({appFrameName})</option>
          {FRAME_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label="View" hint="Rotate and mirror to look at the field from the red or blue driver side.">
        <div className="row" style={{ gap: 14 }}>
          <Seg
            ariaLabel="View rotation"
            value={config.rotation}
            onChange={(v) => setConfig({ rotation: v })}
            options={[0, 90, 180, 270].map((r) => ({ value: r as Rotation, label: `${r}°` }))}
          />
          <label className="checkbox">
            <input type="checkbox" checked={config.mirror} onChange={(e) => setConfig({ mirror: e.target.checked })} /> Mirror
          </label>
        </div>
      </Row>
      <Row
        label="Robot size (in)"
        hint={
          customSize
            ? 'Width (side to side) and length (front to back), for this field only.'
            : `Automatic: ${robotSizeText(autoSize)}. The robot code can publish its size with Kinetic.setRobotSize(width, length).`
        }
      >
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Seg
            ariaLabel="Robot size"
            value={customSize ? 'custom' : 'auto'}
            onChange={(v) => {
              if (v === 'auto') setConfig({ robotW: undefined, robotL: undefined });
              else setConfig({ robotW: autoSize.w, robotL: autoSize.l });
            }}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          {customSize && (
            <span className="row" style={{ gap: 6 }}>
              <NumberInput value={config.robotW!} onChange={(v) => setConfig({ robotW: v })} min={1} max={40} step={0.1} width={80} ariaLabel="Robot width (in)" /> ×
              <NumberInput value={config.robotL!} onChange={(v) => setConfig({ robotL: v })} min={1} max={40} step={0.1} width={80} ariaLabel="Robot length (in)" />
            </span>
          )}
        </div>
      </Row>
      <Row
        label="Field drawing"
        hint="BIOBUZZ 2026-27 is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed), in the Pedro frame. Your code's coordinates place the robot, so check a known start pose against it. Choose Plain tiles for another season or a practice field."
      >
        <select
          className="select"
          value={config.preset ?? ''}
          onChange={(e) => setConfig({ preset: e.target.value || undefined })}
          aria-label="Field drawing"
          style={{ maxWidth: '100%' }}
        >
          <option value="">App default ({appPresetName})</option>
          {FIELD_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Row>
      {!fieldPreset(resolved.preset) && (
        <Row label="Plain field size">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <NumberInput value={config.fieldSize} onChange={(v) => setConfig({ fieldSize: v })} min={24} max={400} ariaLabel="Field size (in)" /> in,
            <NumberInput value={config.tiles} onChange={(v) => setConfig({ tiles: Math.round(v) })} min={1} max={20} width={72} ariaLabel="Tiles per side" /> tiles per side
          </div>
        </Row>
      )}
      <Row label="Defaults" hint="The app defaults are in Settings > Project > Field and robot.">
        <div className="row">
          <button
            className="btn small"
            disabled={!overridden}
            onClick={() => setConfig({ frame: undefined, preset: undefined, robotW: undefined, robotL: undefined })}
          >
            Use the app defaults
          </button>
        </div>
      </Row>
      <Row label="Trail">
        <div className="row" style={{ gap: 10 }}>
          <NumberInput value={config.trailSeconds} onChange={(v) => setConfig({ trailSeconds: v })} min={0} max={120} width={76} ariaLabel="Trail length (s)" /> s
          <label className="checkbox">
            <input type="checkbox" checked={config.trailBySpeed} onChange={(e) => setConfig({ trailBySpeed: e.target.checked })} /> Color by speed
          </label>
        </div>
      </Row>
      <Row label="Show">
        <div className="row" style={{ gap: 14 }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showStartGhost} onChange={(e) => setConfig({ showStartGhost: e.target.checked })} /> Start-pose ghost
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showLabels} onChange={(e) => setConfig({ showLabels: e.target.checked })} /> Labels
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.smooth} onChange={(e) => setConfig({ smooth: e.target.checked })} /> Smooth motion
          </label>
        </div>
      </Row>
      <Row label="Markers">
        <div className="row">
          <span className="muted">
            {config.markers.length} marker{config.markers.length === 1 ? '' : 's'}
          </span>
          <button className="btn small" disabled={!config.markers.length} onClick={() => setConfig({ markers: [] })}>
            Remove all
          </button>
        </div>
      </Row>
    </div>
  );
}

export const fieldWidget: WidgetDefinition<FieldConfig> = {
  type: 'field',
  name: 'Field',
  category: 'Field & Vision',
  description:
    'Top view of the field: robot poses (tag fix or odometry), planned auto routes, paths, overlays, a fading trail, a measure tool, markers, and drift checks.',
  defaultSize: { w: 6, h: 6 },
  minSize: { w: 3, h: 3 },
  bodyPadding: 0,
  icon: '🗺️',
  defaultConfig(topic) {
    if (!topic) return { ...FIELD_DEFAULTS };
    if (topic.kind === 'path') return { ...FIELD_DEFAULTS, pathTopics: [topic.name] };
    if (topic.kind === 'field') return { ...FIELD_DEFAULTS, overlayTopics: [topic.name] };
    if (topic.kind === 'route') return { ...FIELD_DEFAULTS, routeTopics: [topic.name] };
    return { ...FIELD_DEFAULTS, poseTopics: [topic.name] };
  },
  fit(topic) {
    if (topic.kind === 'pose' || topic.kind === 'path' || topic.kind === 'field' || topic.kind === 'route') return 10;
    return 0;
  },
  component: FieldWidget,
  settings: FieldSettings,
};
