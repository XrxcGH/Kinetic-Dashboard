// Field widget: the 144 x 144 in field with every robot pose, paths, overlays, a fading trail, a measure tool,
// markers, a "zero here" reference (drift checks), the start-pose ghost, and odometry vs vision comparison.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AUTO_TOPICS, roleMetaOf, type DashCanvasOp, type FieldOp, type FieldOverlay, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { robotNowMs, useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { cssVar, SERIES_COLORS, useTheme } from '../../lib/theme';
import { askConfirm, askText } from '../../components/Modal';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { useUiScale } from '../../lib/uiScale';
import { pick, useRankedPoseTopics, useRoleGroups, useTopicNames, useTopicNamesOfKind } from '../../robot/discover';
import {
  aroundCands, chipBox, cornerAnchor, drawCanvasOps, drawChipText, fieldRect, drawInfoBox, drawRobot, drawTargetLegend, drawTargetPose, frameHeadingToPedro, fromFrame, LABEL_MIN_PX, pedroHeadingToFrame,
  pedroVectorToFrame, Placer, readableInk, speedColor, tileName, toField, toFrame, toScreen, type Frame, type Rotation, type View,
} from '../../field/fieldView';
import { drawFieldScene, LABEL_FIELD, makeFramePlacer, sceneView, SMALL_FIELD, type FieldScene, type OverlayDraw, type PathDraw, type SceneColors } from '../../field/fieldScene';
import { fieldPreset } from '../../field/presets';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import { auditText } from '../../lib/canvasAudit';
import { drawEnvelopeOutline } from '../../field/envelopeDraw';
import { currentPathfind, drawPathfindLive, pathfindTrail, usePathfindText } from '../../field/pathfindDraw';
import { PATHFIND_PATH_TOPIC, pathfindText, plannedPath } from '../../field/pathfindLive';
import { opModeKind } from '../../robot/opMode';
import { clearTrails, getStartPose, getTrail, getTravel, trackPose, trailVersion } from '../../robot/poseTrail';
import { fitScaleOf, palette, prepCanvas, resolveColorWith, uiFont, useCanvasLoop, useElementSize, withAlpha } from '../../lib/canvas';
import { useInterval } from '../../lib/hooks';
import { deg, fx, num, numArray, wrapDeg } from '../../lib/num';
import { Icon, Tool } from '../../components/panelKit';
import { LineIcon, LINE_ICONS } from '../../components/LineIcon';
import { prefersReducedMotion } from '../../lib/a11y';
import {
  asFieldFrame, boxCenterAt, fmt1, footprintReach, fusedDecisionOf, fusedDecisionTopic, OdoUncertainty, parseRoutePlan, planSummary, poseSourceOf, poseTags, progressTopicName, resolveTagsTopic,
  tagsFromValue, type PoseSource,
} from '../../field/routePlan';
import { fusedLabel, fusedMarker, fusedReadoutRow, fusedTraceSegments, fusedTraceTopics } from './fusedTrace'; // v2-fuse
import { drawLegend, mixColor, routeColors, tagGlyph, type RouteDrawInput, type RouteHit } from '../../field/routeDraw';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { useOpModeSeen, WidgetState, type StateIconName, type WidgetStateKind } from '../basic/common';
import { listText, plural } from '../../lib/text';
import { leafName } from '../../lib/format';
import type { RouteSheetData, RouteSheetField } from '../../field/fieldSheet';
import type { RouteSheetOptions } from '../../field/fieldSheetLayout';
import { ExportPngDialog } from '../../components/export/ExportPngDialog';
import { exportSave } from '../../components/export/exportActions';
import { readExportOptions } from '../../components/export/exportOptions';
import { makeRouteSheetAdapter, type RouteSheetSource } from '../../components/export/routeSheetAdapter';
import type { SheetAdapter } from '../../components/export/types';
import {
  displayFrameOf, FIELD_DEFAULTS, fieldOverlayTopics, fieldPosePair, fieldPoseTopics, fieldSizeOf, fieldToolsShown, ghostCaptureAgeTopic, ghostReadoutText, ghostState, ghostValidTopic, keepOutAlliance,
  keepOutsFit, fieldStatusLine, fieldToolsMode, inchesText, NEW_FIELD_TOOLS, OVERLAY_LAYER_ROLES, overlayLayerLabel, overlayLayerPrefixes, overlayLayerShown, overlayPrefixOf, overlayTopicShown, projectFootprint, resolveFieldConfig, robotSizeOf, tilesOf,
  toggleOverlayLayer, topicFrameOf, type FieldConfig, type ResolvedFieldConfig,
} from './fieldConfig';
import { CHIP, splitTools, ZERO_HERE_CONFIRM, type ToolSpec } from './fieldToolbar';
import PoseLegend from '../../field/poseLegend';
import { actualEstimateLegend, estimateErrorShort, estimateErrorText, POSE_KIND_WORD, poseKindLabel, posePairError, samePose, type PedroPose, type PoseKind } from '../../field/poseStyle';
import { truthPoseTopic } from '../../robot/poseRank';
import { VISION_POSE_ROLES } from '../../robot/roles';
import { useAllianceView } from './useAllianceView';
import { FieldCardSettings, useAppRobotExtents, useCompareTopic } from './FieldSettings';
import '../../components/panelKit.css';
import './field.css';

// Dev builds: window.__kineticFieldParity for scripts/ui-audit/field-parity.mjs (left out of production builds).
if (import.meta.env.DEV) void import('../../field/fieldParity.dev');

// The config and its defaults (fieldConfig.ts) and the settings form (FieldSettings.tsx) live beside this file; the
// Autos page and the widget registry import them from here.
export {
  displayFrameOf, FIELD_DEFAULTS, fieldSizeOf, resolveFieldConfig, robotSizeOf, robotSizeText, topicFrameOf,
  type FieldConfig, type FieldMarker, type FrameSetting, type ResolvedFieldConfig, type RobotSizeSource,
} from './fieldConfig';
export { FieldSettings } from './FieldSettings';

/** How to publish a pose, for the empty state and the screen reader readout. */
export const POSE_HINT =
  'Publish one from the robot code: Kinetic.pose("Robot", x, y, headingRad) in the OpMode loop, and Kinetic.setFieldFrame("pedro") or ("ftc") to name its frame. See Robot API in Help.';

/** The current step's pulse runs this long after the step changes, then holds a static highlight (no endless 60 fps). */
const PULSE_MS = 2000;
/** Pose source color cross-fade. */
const FADE_MS = 200;
// SMALL_FIELD (no labels, counts, or legend under it) and LABEL_FIELD (step labels from it) live in field/fieldScene.ts.
/** Field side (px) from which the pose source line is also in the info box. */
const INFO_POSE_FIELD = 300;
/** Space (px) between the field (with its tools) and the state line and readout under it (.sp-field gap). */
const FOOT_GAP = 6;
/** The tool plan of a card whose tools are hidden: no chips and no More tools menu. */
const NO_TOOLS: ReturnType<typeof splitTools> = { direct: [], overflow: [], plan: { side: false, iconOnly: false, rows: 0, field: 0 } };
type Corner = 'br' | 'bl' | 'tr' | 'tl';
/** The info box's corners, in order of preference (bottom right first, as before). */
const INFO_CORNERS: readonly Corner[] = ['br', 'bl', 'tr', 'tl'];
/**
 * Inset (px) of the info box and tool tip from a tile label band at the field's left or right (cornerAnchor): their
 * lines share rows with the band's numbers or letters (centered in the 20 px band, up to about 13 px wide), and their
 * 12 px text (9 px padding) keeps two em (24 px) from them.
 */
const INFO_BAND_INSET = 12;

/**
 * The main pose's tag count: the pose's 4th value when it has one (protocol.ts: the widget only falls back to its
 * tags topic when that value is absent), else the tags topic (setting, else Limelight/tagCount, else
 * Limelight/valid); undefined = unknown.
 */
function readTags(st: { topics: Record<string, TopicInfo>; values: Record<string, unknown> }, pose: readonly number[], setting: string, main?: string): number | undefined {
  const t = poseTags(pose);
  if (t != null) return t;
  const topic = resolveTagsTopic(st.topics, setting, main);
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

/** A pose topic's label: its last part, or the last two for a ".../Robot" topic ("Vision/Robot"). */
function poseLabel(name: string) {
  const parts = name.split('/');
  return parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'robot' ? parts.slice(-2).join('/') : parts[parts.length - 1];
}

/** One parsed field overlay per topic, re-parsed only when the topic's JSON text changes. */
interface OverlayCacheEntry {
  src: unknown;
  ov?: FieldOverlay;
}

/** A measured size in screen px, as CSS px (same object while the zoom is 1, so effects keyed on it stay quiet). */
function cssSize(s: { width: number; height: number }, zoom: number): { width: number; height: number } {
  return zoom === 1 ? s : { width: s.width / zoom, height: s.height / zoom };
}

// ------------------------------------------------------------------------------------------------ PNG export

/** The topic lists a field view shows (as FieldView picks them). */
interface ViewTopics {
  poseTopics: string[];
  pathTopics: string[];
  overlayTopics: string[];
  /** The routes shown (none when routes are hidden). */
  routeTopics: string[];
  allRouteTopics: string[];
}

/** A field overlay topic's value (an object or JSON text), or undefined when it is not one. */
function overlayOf(val: unknown): FieldOverlay | undefined {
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

/** A follower's target pose (kind pose, role targetPose, INTEROP-SPEC §4.4): drawn as a dashed outline, never as a robot. */
const isTargetPoseTopic = (t: TopicInfo) => t.kind === 'pose' && roleMetaOf(t).role === 'targetPose';
/** A follower's pose error (role poseError: [x, y, heading] of the target, relative to the robot): a readout row. */
const isPoseErrorTopic = (t: TopicInfo) => roleMetaOf(t).role === 'poseError';

/**
 * The group a pose, target, or error topic belongs to: its meta.group, else the folder of "Field/<group>/Target" or
 * "<group>/Error", else the leaf without a "Target" or "Error" ending (Pedro's "Field/<poseName>Target").
 */
function topicGroupOf(name: string, t: TopicInfo | undefined): string {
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
function poseErrorText(group: string, e: readonly number[], t: TopicInfo | undefined): string {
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
function poseErrorShort(group: string, e: readonly number[], t: TopicInfo | undefined): string {
  const u = (typeof t?.meta?.units === 'string' && t.meta.units.split(',')[0].trim()) || 'in';
  return `${group ? `${group} pose error` : 'Pose error'} ${fx(Math.hypot(e[0], e[1]))} ${u}`;
}

/** One FTC Dashboard canvas to draw (FieldOverlay.canvas): its ops and frame ('ftc' unless the overlay names one). */
interface CanvasDraw {
  ops: DashCanvasOp[];
  frame: Frame;
}

/**
 * What this view shows now, as route sheets (CONTROLLERS-SPEC 8.1): its field (preset, size, rotation, mirror, frame,
 * robot size), its overlays and paths, and one source per route it shows, with the robot's pose and the route progress
 * at click time (drawn only when the export options include them), and the project's no-go areas exactly as this view
 * draws them (its "No-go areas" setting, the field size check, the alliance, and the match period; the export's own
 * switch is not read).  `empty` is the field without a route.
 */
function viewSheetSources(c: ResolvedFieldConfig, t: ViewTopics): { sources: RouteSheetSource[]; empty: RouteSheetData } {
  const st = useRobot.getState();
  const S = fieldSizeOf(c);
  const frameOfTopic = (name: string): Frame => topicFrameOf(st.topics[name], c.frame);
  const main = t.poseTopics[0];
  const rs = robotSizeOf(c, st, t.poseTopics, t.allRouteTopics);
  const field: RouteSheetField = {
    S,
    tiles: tilesOf(c),
    presetId: c.preset ?? null,
    frame: displayFrameOf(c.frame, main ? st.topics[main] : undefined),
    rot: c.rotation,
    mirror: c.mirror,
    robotW: rs.w,
    robotL: rs.l,
  };
  const overlays: OverlayDraw[] = [];
  for (const name of t.overlayTopics) {
    if (!overlayTopicShown(st.topics[name], c.hiddenOverlays)) continue;
    const ov = overlayOf(st.values[name]);
    if (ov && Array.isArray(ov.ops)) overlays.push({ ops: ov.ops, frame: asFieldFrame(ov.frame) ?? frameOfTopic(name) });
  }
  const paths: PathDraw[] = [];
  t.pathTopics.forEach((name, i) => {
    const pts = numArray(st.values[name]);
    if (pts && pts.length >= 4) paths.push({ pts, frame: frameOfTopic(name), color: st.topics[name]?.meta?.color, index: i });
  });
  let robot: RouteSheetData['robot'] = null;
  const pose = main ? numArray(st.values[main]) : undefined;
  if (main && pose && pose.length >= 2) {
    const frame = frameOfTopic(main);
    const [px, py] = fromFrame(frame, S, pose[0], pose[1]);
    const h = frameHeadingToPedro(frame, pose[2] ?? 0);
    const source = c.poseSource === 'off' ? 'unknown' : poseSourceOf(readTags(st, pose, c.tagsTopic, main), fusedDecisionOf(st, main));
    // the sheet draws a centered box at (x, y): pass the box center, as the live Field does (off-center turning point)
    const [x, y] = boxCenterAt(px, py, h, rs.center);
    robot = { x, y, h, source };
  }
  // the same rule as the scene FieldView draws (keepOuts there)
  const project = useFieldProject.getState().project;
  const keepOuts: RouteSheetData['keepOuts'] =
    c.showKeepOuts && project && keepOutsFit(project, S)
      ? { areas: project.keepOuts, alliance: keepOutAlliance(st, t.allRouteTopics, project), autoNow: opModeKind(st.opModeState, st.opModes) !== 'teleop', byOption: false }
      : null;
  const sources: RouteSheetSource[] = [];
  for (const name of t.routeTopics) {
    const plan = parseRoutePlan(st.values[name]);
    if (!plan) continue;
    const data: RouteSheetData = {
      plan,
      name: leafName(name),
      topic: name,
      color: st.topics[name]?.meta?.color,
      field,
      overlays,
      paths,
      progress: num(st.values[progressTopicName(name)]) ?? undefined,
      robot,
      keepOuts,
    };
    sources.push({ key: `live:${name}`, name: plan.name ?? plan.id ?? leafName(name), kind: 'live', perAlliance: false, ownAlliance: plan.alliance ?? null, sheet: () => data });
  }
  return { sources, empty: { plan: null, name: 'Field', topic: '', field, overlays, paths, robot, keepOuts } };
}

/**
 * The PNG export of a field view (the Field widget's "Export PNG" tool and the Autos & Field header button): the route
 * sheet adapter for this view's routes (one sheet per route; the export options pick which), the live sources for
 * "All routes…", the alliance to start that dialog on, and the view's rotation and mirror (so "As on screen" draws the
 * project's autos as this view shows the field).  Takes the view's stored config, as FieldView does.
 */
export function useFieldSheetExport(raw: FieldConfig): {
  adapter: SheetAdapter<RouteSheetOptions>;
  sources(): RouteSheetSource[];
  alliance(): 'red' | 'blue';
  view(): { rot: Rotation; mirror: boolean };
} {
  const [appDefaults] = useFieldAppDefaults();
  const fp = useFieldProject();
  const appExtents = useAppRobotExtents();
  const config = resolveFieldConfig(raw, appDefaults, projectFootprint(fp.project), appExtents);
  const compareTopic = useCompareTopic(config.compareTopic, config.poseTopics);
  const rankedPoses = useRankedPoseTopics();
  const topicMap = useRobot((s) => s.topics);
  const autoPaths = useTopicNamesOfKind('path');
  const autoOverlays = useTopicNamesOfKind('field');
  const layerOverlays = useTopicNames(isOverlayLayerTopic);
  const autoRoutes = useTopicNamesOfKind('route');
  const allRouteTopics = pick(config.routeTopics, autoRoutes);
  // a target pose is never the robot (the same rule as FieldView's pose list)
  const targetTopics = useTopicNames(isTargetPoseTopic);
  const topics: ViewTopics = {
    poseTopics: fieldPoseTopics(config.poseTopics, rankedPoses, compareTopic, topicMap).filter((n) => !targetTopics.includes(n)),
    pathTopics: pick(config.pathTopics, autoPaths),
    overlayTopics: fieldOverlayTopics(pick(config.overlayTopics, autoOverlays), layerOverlays),
    routeTopics: config.showRoute ? allRouteTopics : [],
    allRouteTopics,
  };
  const ref = useRef({ config, topics });
  ref.current = { config, topics };
  const get = useCallback(() => viewSheetSources(ref.current.config, ref.current.topics), []);
  // The route picker's choices: the shown routes by name (the first is the default, value '').  The hook follows the
  // route topics' values only (a route is published once, not streamed), so a route that arrives after the view opened
  // is listed; the choices are compared by their text, so the adapter (and the dialog's preview) stays put otherwise.
  const routeValues = useRobot(useShallow((st) => topics.routeTopics.map((n) => st.values[n])));
  const choices = topics.routeTopics
    .map((n, i) => ({ n, plan: parseRoutePlan(routeValues[i]) }))
    .filter((x) => x.plan)
    .map((x, i) => ({ value: i === 0 ? '' : `live:${x.n}`, label: x.plan?.name ?? x.plan?.id ?? leafName(x.n) }));
  const choicesKey = JSON.stringify(choices);
  const adapter = useMemo(
    () => makeRouteSheetAdapter({ title: 'Export field PNG', sources: () => get().sources, empty: () => get().empty, routeChoices: JSON.parse(choicesKey), live: true }),
    [choicesKey, get],
  );
  const sources = useCallback(() => get().sources, [get]);
  const alliance = useCallback(() => keepOutAlliance(useRobot.getState(), ref.current.topics.allRouteTopics, { defaultAlliance: 'red' }), []);
  const view = useCallback(() => ({ rot: ref.current.config.rotation, mirror: ref.current.config.mirror }), []);
  return { adapter, sources, alliance, view };
}

/**
 * A drawing the page adds to the field (the Autos page's shot map), drawn with the robot's overlays and in their label
 * layout.  `ops` gets the field's drawn size (px) and side (in) on every frame, so a layer can coarsen on a small field;
 * keep it cheap (cache by those two).  A new `layers` array redraws the field.
 */
export interface FieldLayer {
  frame: Frame;
  ops(fieldPx: number, fieldIn: number): readonly FieldOp[];
}

export function FieldView({
  config: raw,
  setConfig,
  compact,
  flush,
  hideTools,
  editTools,
  locked,
  briefState,
  omitTools,
  layers,
}: {
  config: FieldConfig;
  setConfig(p: Partial<FieldConfig>): void;
  compact?: boolean;
  /** Inside a widget card without body padding: the view keeps its own small inset. */
  flush?: boolean;
  /**
   * No tool chips (the card's Tools setting with the layout's lock, fieldToolsShown): they reserve no room, and an
   * active tool and its menus close.  Only the dashboard card sets it; the Autos page keeps its tools.
   */
  hideTools?: boolean;
  /** The tool chips are behind one Edit chip (the card's Tools setting 'edit'). */
  editTools?: boolean;
  /** On a dashboard card while the layout is locked: the empty state shows its title without the hint. */
  locked?: boolean;
  /**
   * A page that explains pose publishing in a card of its own (the Autos page's Robot pose): the no-pose state under
   * the field gives a one-line hint instead of POSE_HINT, so the long paragraph is not shown twice.
   */
  briefState?: boolean;
  /** Tool keys to leave out ('export' on the Autos page, whose header already has Export PNG). */
  omitTools?: readonly string[];
  /** Drawings the page adds (FieldLayer), over the robot's overlays. */
  layers?: readonly FieldLayer[];
}) {
  const [appDefaults] = useFieldAppDefaults();
  // The Auto Builder project (robot size and no-go areas), published by autobuilder/fieldBridge.ts
  const fp = useFieldProject();
  const appExtents = useAppRobotExtents();
  const config = resolveFieldConfig(raw, appDefaults, projectFootprint(fp.project), appExtents);
  // Every size below is in CSS px.  useElementSize measures screen px, which differ from CSS px only under the CSS
  // zoom fallback of the UI scale (a plain browser; the desktop app zooms the page itself and cssZoom is 1).  Dividing
  // it out keeps the layout thresholds, the drawing, and the label sizes the same as in the desktop app, where the
  // drawing grows with the UI scale like the rest of the interface.
  const zoom = useUiScale((s) => s.cssZoom) || 1;
  const [rootRef, rootPx] = useElementSize<HTMLDivElement>();
  /** The canvas box.  Its size is measured right after layout, not kept in React state (see fitCanvas below). */
  const boxRef = useRef<HTMLDivElement>(null);
  /** The state line and readout under the field, measured (its rows wrap; the tools plan with its real height). */
  const [footRef, footPx] = useElementSize<HTMLDivElement>();
  const root = cssSize(rootPx, zoom);
  const foot = cssSize(footPx, zoom);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The main pose is the best ranked one (an odometry pose before a planned or vision pose); the vision pose is the
  // ghost (automatic: by role), unless it is the robot's only pose.
  const compareTopic = useCompareTopic(config.compareTopic, config.poseTopics);
  const rankedPoses = useRankedPoseTopics();
  const topicMap = useRobot((s) => s.topics);
  const autoPaths = useTopicNamesOfKind('path');
  const autoOverlays = useTopicNamesOfKind('field');
  const layerOverlays = useTopicNames(isOverlayLayerTopic);
  // one toggle per overlay prefix (topics with role fieldOverlay, such as the FTC Dashboard mirror "Field/Dash/Overlay")
  const layerGroups = useRoleGroups(OVERLAY_LAYER_ROLES);
  const overlayLayers = useMemo(() => overlayLayerPrefixes(layerGroups), [layerGroups]);
  const autoRoutes = useTopicNamesOfKind('route');
  // target poses and pose errors (INTEROP-SPEC §4.4): a target is drawn as a dashed outline, so it is never one of the
  // robots, even in a typed pose list
  const targetTopics = useTopicNames(isTargetPoseTopic);
  const errorTopics = useTopicNames(isPoseErrorTopic);
  const poseTopics = fieldPoseTopics(config.poseTopics, rankedPoses, compareTopic, topicMap).filter((n) => !targetTopics.includes(n));
  // f-pose: the actual pose (solid) and its estimate (see-through, dashed), when the drawn poses have both
  const truthTopic = useMemo(() => truthPoseTopic(topicMap), [topicMap]);
  const posePair = fieldPosePair(poseTopics, truthTopic);
  const pathTopics = pick(config.pathTopics, autoPaths);
  const overlayTopics = fieldOverlayTopics(pick(config.overlayTopics, autoOverlays), layerOverlays);
  const allRouteTopics = pick(config.routeTopics, autoRoutes);
  const routeTopics = config.showRoute ? allRouteTopics : [];
  const [tool, setTool] = useState<Tool>('none');
  /** With editTools: the Edit chip is on and the tools show. */
  const [editOpen, setEditOpen] = useState(false);
  // PNG export (the "Export PNG" tool): the route sheet of this view; the options dialog on first use
  const sheet = useFieldSheetExport(raw);
  const [exportOpen, setExportOpen] = useState(false);
  const exportPng = () => {
    const stored = readExportOptions(sheet.adapter);
    if (!stored.configured) setExportOpen(true);
    else void exportSave(sheet.adapter, stored);
  };
  /** The text readout: one row per pose, the pose source, and one per route (rows wrap; the full text is also the
   *  canvas's accessible name).  Under the field it is one status line (main pose, source, error), and Details has the
   *  rows the line does not say. */
  const [readoutRows, setReadoutRows] = useState<string[]>([]);
  const [statusLine, setStatusLine] = useState('');
  const [detailRows, setDetailRows] = useState<string[]>([]);
  /** The readout shows under the field, so the info box leaves out what it says. */
  const readoutShown = useRef(false);
  const detailsId = useId();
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
  /** The "Overlays" menu (one toggle per overlay prefix): where it is open, its chip, and when it last closed. */
  const [layersAt, setLayersAt] = useState<{ x: number; y: number } | null>(null);
  const layersBtnRef = useRef<HTMLButtonElement | null>(null);
  const layersClosedAt = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  /** Per route topic: the progress step last seen and when it changed (for the capped pulse). */
  const progressSeen = useRef(new Map<string, { step: number; t: number }>());
  const odo = useRef(new OdoUncertainty());
  const poseSrc = useRef<PoseSourceState>({ src: 'unknown', tags: undefined, val: undefined, clock: null, from: '', to: '', t0: 0, text: '' });
  const cfgRef = useRef(config);
  cfgRef.current = config;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const listsRef = useRef({ poseTopics, pathTopics, overlayTopics, routeTopics, allRouteTopics, compareTopic, targetTopics, errorTopics, posePair, truthTopic });
  listsRef.current = { poseTopics, pathTopics, overlayTopics, routeTopics, allRouteTopics, compareTopic, targetTopics, errorTopics, posePair, truthTopic };
  /** The legend under the field while the actual pose and its estimate are both drawn (f-pose; the 4 Hz readout sets it). */
  const [pairLegend, setPairLegend] = useState<{ measured: string; error: string } | null>(null);
  /** The vision ghost was drawn in the last frame (it fades and hides with its age, so it redraws while shown). */
  const ghostShown = useRef(false);
  /** The ghost's comparison with the main pose, for the canvas's accessible name ('' = no ghost). */
  const ghostText = useRef('');
  const toolRef = useRef(tool);
  toolRef.current = tool;
  /** The canvas box in CSS px, as last measured by fitCanvas (the size the canvas is drawn at). */
  const sizeRef = useRef({ width: 0, height: 0 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** Screen px per CSS px of the drawing at `el`: the UI zoom times the Dashboard's Fit to window scale (read now: it
   * changes without a resize). */
  const screenZoom = (el: Element | null) => zoomRef.current * fitScaleOf(el);
  /** The screen zoom the canvas was last drawn at, so a new Fit to window scale redraws it sharp. */
  const drawnZoomRef = useRef(0);
  const projectRef = useRef(fp.project);
  projectRef.current = fp.project;

  // Load the project once a field is shown, and again when the robot connects (the bridge skips repeats).
  const liveConnected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  useEffect(() => {
    requestFieldProject();
  }, [liveConnected]);

  useEffect(() => {
    if (compareTopic) trackPose(compareTopic);
  }, [compareTopic]);

  // --- v2-fuse --- fused poses (7c S23): the estimators' outputs this view does not draw as a robot or the ghost, each
  // drawn as its own labeled trace and marker (fusedTrace.ts); trailed even when a robot sends one without kind 'pose'
  const fusedTopics = fusedTraceTopics(topicMap, poseTopics, compareTopic);
  const fusedKey = fusedTopics.join();
  const fusedRef = useRef(fusedTopics);
  fusedRef.current = fusedTopics;
  useEffect(() => {
    for (const n of fusedRef.current) trackPose(n);
  }, [fusedKey]);
  // --- end v2-fuse ---

  const mainTopic = poseTopics[0];

  function frameOf(topic: TopicInfo | undefined): Frame {
    return topicFrameOf(topic, cfgRef.current.frame);
  }
  /** The readout frame right now (with 'auto': the main pose topic's frame). */
  function displayFrame(): Frame {
    const main = listsRef.current.poseTopics[0];
    return displayFrameOf(cfgRef.current.frame, main ? useRobot.getState().topics[main] : undefined);
  }

  /** A pose topic's value in the drawing (Pedro) frame, or null while it has none. */
  function pedroPose(st: ReturnType<typeof useRobot.getState>, name: string | undefined, S: number): PedroPose | null {
    const p = name ? numArray(st.values[name]) : undefined;
    if (!name || !p || p.length < 2) return null;
    const frame = frameOf(st.topics[name]);
    const [x, y] = fromFrame(frame, S, p[0], p[1]);
    return { x, y, h: frameHeadingToPedro(frame, p[2] ?? 0) };
  }
  /** What a drawn pose is (its label's first word): the actual pose, a camera's, or the robot's own main one. */
  function kindOf(name: string): PoseKind | null {
    const { poseTopics: poses, posePair: pair, truthTopic: truth, compareTopic: cmp } = listsRef.current;
    if (name === truth) return 'actual';
    const role = useRobot.getState().topics[name]?.meta?.role;
    if (name === cmp || (typeof role === 'string' && VISION_POSE_ROLES.includes(role))) return 'measured';
    return name === (pair?.estimate ?? poses[0]) ? 'estimate' : null;
  }
  /** A pose's label with its kind ("Estimate · Field/Robot"); on a small field the kind alone. */
  function kindLabel(name: string, short = false): string {
    const kind = kindOf(name);
    return kind ? poseKindLabel(kind, short ? undefined : poseLabel(name)) : poseLabel(name);
  }

  const drawFrame = (): boolean | void => {
    const canvas = canvasRef.current;
    const { width: w, height: h } = sizeRef.current;
    if (!canvas || w < 4 || h < 4) return;
    // Backing store at full screen resolution; the context draws in CSS px (the zoom folded into its transform, so the
    // backing store takes the device pixel ratio alone: the Fit to window scale is in z already).
    const z = screenZoom(canvas);
    drawnZoomRef.current = z;
    const ctx = prepCanvas(canvas, w * z, h * z, window.devicePixelRatio || 1);
    if (!ctx) return;
    if (z !== 1) ctx.scale(z, z);
    const c = cfgRef.current;
    const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays, routeTopics: routes, allRouteTopics, compareTopic: cmpTopic, targetTopics: targets } = listsRef.current;
    const S = fieldSizeOf(c);
    const st = useRobot.getState();
    // Colors from the document (an export passes exportPalette's instead): palette() is paletteFrom(the document,
    // SERIES_COLORS), and cssVar resolves a topic's "--accent" style color.
    const P = palette();
    const colors: SceneColors = { P, read: cssVar, RC: routeColors(P, cssVar, useTheme.getState().theme), series: SERIES_COLORS };
    const { read, RC, series } = colors;
    const disp = displayFrame();
    const rs = robotSizeOf(c, st, poses, allRouteTopics);
    // Every robot-sized shape below is drawn at its pose point with rs.center (drawRobot's center): the box is shifted
    // when the robot turns about an off-center point (Kinetic.setRobotExtents, or the project's tracking point), and
    // the dot and the heading arrow stay on the pose.  Pedro inches and radians.
    const center = rs.center;
    const tiles = tilesOf(c);

    // overlays (JSON text is parsed once per new value, not on every redraw)
    const cache = overlayCache.current;
    for (const key of [...cache.keys()]) if (!overlays.includes(key)) cache.delete(key);
    const overlayDraws: OverlayDraw[] = [];
    const canvasDraws: CanvasDraw[] = [];
    for (const name of overlays) {
      if (!overlayTopicShown(st.topics[name], c.hiddenOverlays)) continue;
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
        entry = { src: val, ov: isOverlay(parsed) ? parsed : undefined };
        cache.set(name, entry);
      }
      const ov = entry.ov;
      if (!ov) continue;
      if (Array.isArray(ov.ops) && ov.ops.length) overlayDraws.push({ ops: ov.ops, frame: asFieldFrame(ov.frame) ?? frameOf(st.topics[name]) });
      // an FTC Dashboard canvas is in the FTC frame unless the overlay names another (INTEROP-SPEC §5)
      if (Array.isArray(ov.canvas) && ov.canvas.length) canvasDraws.push({ ops: ov.canvas, frame: asFieldFrame(ov.frame) ?? 'ftc' });
    }

    // the page's own layers (the shot map), sized for the field as drawn: the same view the scene gets below
    const pageLayers = layersRef.current;
    if (pageLayers?.length) {
      const px = S * sceneView(w, h, { S, rot: c.rotation, mirror: c.mirror }).scale;
      for (const l of pageLayers) {
        const ops = l.ops(px, S);
        if (ops.length) overlayDraws.push({ ops, frame: l.frame });
      }
    }

    // paths (the series color after the pose's when a path has no color of its own)
    const pathDraws: PathDraw[] = [];
    paths.forEach((name, i) => {
      const pts = numArray(st.values[name]);
      if (!pts || pts.length < 4) return;
      const info = st.topics[name];
      pathDraws.push({ pts, frame: frameOf(info), color: info?.meta?.color, index: i });
    });

    let animating = false;
    const tNow = performance.now();
    const dt = Math.min(0.2, (tNow - lastFrame.current) / 1000);
    lastFrame.current = tNow;
    const reduceMotion = prefersReducedMotion();

    // planned routes (kind 'route'; parsed once per value by parseRoutePlan), with the current step's capped pulse
    let legendInk = P.accent;
    const routeDraws: RouteDrawInput[] = [];
    const seen = progressSeen.current;
    for (const key of [...seen.keys()]) if (!routes.includes(key)) seen.delete(key);
    routes.forEach((name, ri) => {
      const plan = parseRoutePlan(st.values[name]);
      if (!plan || !plan.steps.length) return;
      const topic = st.topics[name];
      const frame: Frame = plan.frame ?? frameOf(topic);
      const allianceInk = plan.alliance === 'red' ? RC.red : plan.alliance === 'blue' ? RC.blue : resolveColorWith(read, topic?.meta?.color, P.accent);
      const ink = resolveColorWith(read, plan.color, allianceInk);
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
      routeDraws.push({ topic: name, plan, frame, ink, robotW: rs.w, robotL: rs.l, current: cur, pulse });
    });

    // the Auto Builder project's no-go areas (only on a field of the size the project is for), under everything the
    // robot sends.  No OpMode running counts as AUTO (the planning view); AUTO-only areas are muted in TeleOp.
    const project = projectRef.current;
    const scene: FieldScene = {
      S,
      tiles,
      frame: disp,
      rot: c.rotation,
      mirror: c.mirror,
      preset: fieldPreset(c.preset) ?? null,
      robotW: rs.w,
      robotL: rs.l,
      keepOuts:
        c.showKeepOuts && project && keepOutsFit(project, S)
          ? { areas: project.keepOuts, alliance: keepOutAlliance(st, allRouteTopics, project), autoNow: opModeKind(st.opModeState, st.opModes) !== 'teleop' }
          : null,
      overlays: overlayDraws,
      paths: pathDraws,
      routes: routeDraws,
      legendInk,
    };
    // The tile letters and numbers get a band outside the field when the canvas has room (makeView decides).
    const v = sceneView(w, h, scene);
    viewRef.current = v;
    ctx.clearRect(0, 0, w, h);
    const fieldPx = S * v.scale;
    const small = fieldPx < SMALL_FIELD;
    // One label layout for the whole frame: every layer below registers what it draws (lines, dots, footprints,
    // boxes) and asks for its labels with a priority; flush() at the end places and draws them all, highest first.
    // One placer per widget, reset every frame: its grid, records, and candidate lists are reused (no garbage per frame).
    const placer = (placerRef.current = makeFramePlacer(w, h, placerRef.current));
    // field, preset, no-go areas, overlays, paths, and routes (field/fieldScene.ts, shared with the PNG export)
    const out = drawFieldScene(ctx, v, colors, placer, scene, { labels: c.routeLabels && fieldPx >= LABEL_FIELD, small });
    // FTC Dashboard canvases (FieldOverlay.canvas), over the scene and under the robots, text in the same label layout
    for (const cv of canvasDraws) drawCanvasOps(ctx, v, cv.ops, cv.frame, P, placer, 40);
    const hitLists = out.hits;
    const legendKinds = out.legendKinds;
    /** prio: on small fields only the one line with the lowest prio is kept (0 = measure, 1 = hovered step, 2 =
     *  pointer position); lines without one (pose source, compare, reference) stay out there, they would cover the field. */
    const info: { text: string; color?: string; prio?: number }[] = [];
    const chipFont = uiFont(LABEL_MIN_PX, 600);
    // the reference line follows the setting; the pose lines are also left out while the readout under the field says them
    const poseBox = c.showPoseBox !== false;
    const poseLines = poseBox && !readoutShown.current && fieldPx >= INFO_POSE_FIELD;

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

    // target poses (role targetPose): where a follower drives the robot, as a long-dashed outline with a cross at its
    // center, under the robots, in the color of the pose of its group (INTEROP-SPEC §4.4: Road Runner and Pedro use
    // opposite colors for target and actual, so the shape, its label, and the "Target" legend entry say which is which)
    let targetInk = '';
    targets.forEach((name, k) => {
      const tv = numArray(st.values[name]);
      if (!tv || tv.length < 2) return;
      const topic = st.topics[name];
      const frame = frameOf(topic);
      const g = topicGroupOf(name, topic);
      const lg = g.toLowerCase();
      const pi = poses.findIndex((n) => topicGroupOf(n, st.topics[n]).toLowerCase() === lg);
      const color = resolveColorWith(read, topic?.meta?.color, series[(pi >= 0 ? pi : poses.length + k) % series.length]);
      if (!targetInk) targetInk = color;
      const [gx, gy] = fromFrame(frame, S, tv[0], tv[1]);
      drawTargetPose(ctx, v, gx, gy, frameHeadingToPedro(frame, tv[2] ?? 0), {
        color,
        P,
        w: rs.w,
        l: rs.l,
        label: c.showLabels ? (g ? `${g} target` : 'Target') : undefined,
        center,
        labelBelow: true,
        placer,
        labelPrio: 60,
        // never pushed onto another label: the legend entry and the shape still say what it is
        labelOptional: true,
      });
    });

    // runtime pathfinding (field/pathfindDraw.ts): the leg's driven trail and goal; its planned path is a path above,
    // drawn here only when the widget's path list leaves Field/AutoTrajectory out
    const pf = currentPathfind(S);
    if (pf) {
      const planned = paths.includes(PATHFIND_PATH_TOPIC) ? undefined : plannedPath(st, S);
      drawPathfindLive(ctx, v, pf, { P, goalInk: P.text, trailInk: P.text2, plannedInk: P.text2, planned, trail: pathfindTrail(S), placer, label: fieldPx >= LABEL_FIELD });
      if (pf.status === 'failed') info.push({ text: pathfindText(pf), color: P.text });
    }

    // trails + robots
    const now = robotNowMs();
    const trailMs = Math.max(0, c.trailSeconds) * 1000;
    let mainShown: Shown | null = null;
    let mainSource = 'unknown' as PoseSource;

    // the pair holds only while the actual pose has a value (else the estimate is the solid robot, as before)
    const pairTopics = listsRef.current.posePair;
    const pair = pairTopics && (numArray(st.values[pairTopics.truth])?.length ?? 0) >= 2 ? pairTopics : null;
    // the main pose as sent: a pose lying on it (samePose) gets no label of its own, so the names do not stack
    const mainPose = pedroPose(st, pair?.estimate ?? poses[0], S);
    poses.forEach((name, i) => {
      const topic = st.topics[name];
      const frame = frameOf(topic);
      const color = resolveColorWith(read, topic?.meta?.color, series[i % series.length]);
      // f-pose: the estimate of an actual pose is drawn see-through and dashed (poseStyle.ts)
      const estimate = pair?.estimate === name ? true : undefined;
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
            P,
            w: rs.w,
            l: rs.l,
            center,
            ghost: true,
            label: c.showLabels ? 'Start' : undefined,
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
      if (pair?.truth === name) {
        // the actual pose: the solid robot
        const named = c.showLabels && !(mainPose && samePose({ x: tx, y: ty, h: th }, mainPose));
        drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, P, w: rs.w, l: rs.l, center, label: named ? kindLabel(name, small) : undefined, placer, labelPrio: 95 });
        return;
      }
      if (i !== 0) {
        drawRobot(ctx, v, sh.x, sh.y, sh.h, { color, P, w: rs.w, l: rs.l, center, estimate, label: c.showLabels ? kindLabel(name, small) : undefined, placer, labelPrio: 90 });
        return;
      }
      mainShown = sh;

      // Pose source of the main robot: tag fix (green, solid, tag glyph) vs odometry only (amber, dashed, ring).
      const ps = poseSrc.current;
      const tags = c.poseSource === 'off' ? undefined : readTags(st, pose, c.tagsTopic, name);
      const src = c.poseSource === 'off' ? 'unknown' : poseSourceOf(tags, fusedDecisionOf(st, name));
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
      // from the pose point to the farthest corner (half the diagonal for a centered box)
      const halfDiag = footprintReach(rs);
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
        suffix = ` · ${plural(n, 'tag')}`;
        line = `Pose: tag fix (${plural(n, 'tag')})`;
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
        P,
        w: rs.w,
        l: rs.l,
        center,
        dash: src === 'odometry' ? [6, 4] : undefined,
        fillAlpha: src === 'odometry' ? 0.12 : undefined,
        estimate,
        label: c.showLabels ? kindLabel(name, small) + (small ? '' : suffix) : undefined,
        placer,
        labelPrio: 100,
      });
      if (src === 'fix') {
        const gs = small ? 7 : 9;
        tagGlyph(ctx, rsx + halfDiag * v.scale * 0.72 + gs * 0.3, rsy + halfDiag * v.scale * 0.72 + gs * 0.3, gs, drawColor, P.panel, P.bg);
      }
      // S55: the open project's expansion check (PRACTICE-MATCH-SPEC §4.14, FieldProject.envelope from practice/legality.ts
      // envelopeCheck): while it says "risk", a dashed outline of the extensions' reach around this robot with a "!" badge
      // and the check's words (field/envelopeDraw.ts draws nothing for inside, unknown, or none).
      const env = projectRef.current?.envelope;
      if (env?.status === 'risk')
        drawEnvelopeOutline(
          ctx,
          { x: sh.x, y: sh.y, headingRad: sh.h, frame: 'pedro', fieldSizeIn: S, robot: { w: rs.w, l: rs.l }, center, sides: env.sides, status: env.status, text: env.text, shortText: env.shortText },
          {
            toScreen: (x, y) => toScreen(v, x, y),
            placer,
            measure: (text) => chipBox(ctx, chipFont, text, 4, 1),
            around: (cx, cy, r, bw, bh) => aroundCands(cx, cy, r, bw, bh, 3, placer),
            chip: (text, box) => drawChipText(ctx, text, box, { font: chipFont, color: P.text, bg: P.panel, border: P.warn, padX: 4, padY: 1, radius: 4, src: 'field:envelope' }),
            onText: (text, x, y) => auditText(ctx, text, x, y, 'field:envelope'),
            colors: { line: P.warn, fill: P.panel, glyph: P.text },
            badgeFont: uiFont(LABEL_MIN_PX, 800),
            badgeR: small ? 6 : 7,
            maxTextW: w - 16,
            short: small,
          },
        );
      // In the info box from INFO_POSE_FIELD up, while the readout under the field is not shown (poseLines); on smaller
      // fields the box would sit on the robot, and the robot's label ("· 2 tags", "· odometry 1.4 s") already says it.
      if (line && poseLines) info.push({ text: line, color: target });
    });
    if (!mainShown) poseSrc.current.text = '';

    // f-pose: the estimate's error against the actual pose, in the info box while the readout is not shown (its
    // status line has the error, and the canvas's accessible name always has it)
    if (pair && poseLines) {
      const err = posePairError(st.topics, st.values, pair.truth, pair.estimate, S, c.frame === 'auto' ? 'pedro' : c.frame);
      if (err) info.push({ text: estimateErrorText(err), color: P.text });
    }

    // --- v2-fuse --- fused poses (7c S23, VISION §3.4): each estimator output as a dotted trace (the robots' trail
    // window and fade) and a diamond marker with a heading tick, labeled "Fused" ("Fused (<name>)" when more than one),
    // so line style, shape, and words tell it from the robots, the ghost, and targets, not color alone.  Text ink by
    // default (a topic's meta.color wins, as for robots); each topic's meta.frame converts it like every other pose.
    const fusedNames = fusedRef.current;
    fusedNames.forEach((name) => {
      const topic = st.topics[name];
      const frame = frameOf(topic);
      const col = resolveColorWith(read, topic?.meta?.color, P.text);
      if (trailMs > 0) {
        const trail = getTrail(name);
        const ref = now > 0 ? now : trail.length ? trail[trail.length - 1].t : 0;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.setLineDash([1, 5]);
        // the dots run on from piece to piece and stay put on the field (a short piece would start each one over)
        for (const sg of fusedTraceSegments(trail, frame, S, ref, trailMs, getTravel(name))) {
          const [s0x, s0y] = toScreen(v, sg.x0, sg.y0);
          const [s1x, s1y] = toScreen(v, sg.x1, sg.y1);
          ctx.globalAlpha = sg.alpha;
          ctx.lineDashOffset = sg.along * v.scale;
          ctx.beginPath();
          ctx.moveTo(s0x, s0y);
          ctx.lineTo(s1x, s1y);
          ctx.stroke();
          placer.line(s0x, s0y, s1x, s1y, 0.2);
        }
        ctx.restore();
      }
      const m = fusedMarker(st.values[name], frame, S);
      if (!m) return;
      const [mx, my] = toScreen(v, m.x, m.y);
      const [hx, hy] = toScreen(v, m.x + Math.cos(m.h), m.y + Math.sin(m.h));
      const hl = Math.hypot(hx - mx, hy - my) || 1;
      const r = small ? 5 : 7;
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = col;
      ctx.fillStyle = withAlpha(P.panel, 0.85);
      ctx.beginPath();
      ctx.moveTo(mx, my - r);
      ctx.lineTo(mx + r, my);
      ctx.lineTo(mx, my + r);
      ctx.lineTo(mx - r, my);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + ((hx - mx) / hl) * r * 2, my + ((hy - my) / hl) * r * 2);
      ctx.stroke();
      ctx.restore();
      placer.block(mx, my, r + 2);
      if (c.showLabels) {
        const font = uiFont(LABEL_MIN_PX, 600);
        const text = fusedLabel(name, fusedNames.length);
        const cb = chipBox(ctx, font, text, 5, 2);
        placer.label({
          prio: 85,
          w: cb.w,
          h: cb.h,
          text: cb.text,
          em: LABEL_MIN_PX,
          group: 'robot',
          cands: aroundCands(mx, my, r + 2, cb.w, cb.h, 3, placer),
          lineCost: 0.2,
          keep: false,
          draw: (box) => drawChipText(ctx, text, box, { font, color: P.text, bg: P.panel, border: withAlpha(col, 0.9), padX: 5, padY: 2, radius: 6, src: 'field:fused' }),
        });
      }
    });
    // --- end v2-fuse ---

    // the vision ghost (VISION V3): the vision pose, dashed, with its distance to the main robot.  It fades with its age
    // and hides 1 s after the last pose, or at once when its camera says it sees no target (ghostState).
    let ghostOn = false;
    let ghostLine = '';
    if (cmpTopic) {
      const cp = numArray(st.values[cmpTopic]);
      const gs = ghostState(st, cmpTopic, now);
      if (cp && cp.length >= 2 && gs.show) {
        ghostOn = true;
        const frame = frameOf(st.topics[cmpTopic]);
        const [cx, cy] = fromFrame(frame, S, cp[0], cp[1]);
        const ch = frameHeadingToPedro(frame, cp[2] ?? 0);
        const col = P.alt;
        drawRobot(ctx, v, cx, cy, ch, {
          color: col,
          P,
          w: rs.w,
          l: rs.l,
          center,
          ghost: true,
          alpha: gs.alpha,
          label: c.showLabels && !(mainPose && samePose({ x: cx, y: cy, h: ch }, mainPose)) ? kindLabel(cmpTopic, small) : undefined,
          labelBelow: true,
          placer,
          labelPrio: 80,
        });
        // In the info box like the pose source line (poseLines).  The readout's Details and the canvas's accessible name
        // always have the comparison and its age (ghostText).
        const mainName = poses[0];
        const main = mainName ? numArray(st.values[mainName]) : undefined;
        if (mainName && main && main.length >= 2) {
          const mainFrame = frameOf(st.topics[mainName]);
          const [mx, my] = fromFrame(mainFrame, S, main[0], main[1]);
          const [a0, a1] = toScreen(v, mx, my);
          const [b0, b1] = toScreen(v, cx, cy);
          ctx.save();
          ctx.globalAlpha = gs.alpha;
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
          ghostLine = ghostReadoutText(poseLabel(cmpTopic), { main: poseLabel(mainName), d, dh }, gs.ageMs);
          if (poseLines) info.push({ text: ghostLine, color: col });
        } else {
          // no main pose to compare with (a typed topic need not be a camera's, so no "vision pose" here)
          ghostLine = ghostReadoutText(poseLabel(cmpTopic), null, gs.ageMs);
          if (gs.ageMs != null && poseLines) info.push({ text: ghostLine, color: col });
        }
      }
    }
    ghostShown.current = ghostOn;
    ghostText.current = ghostLine;

    if (c.reference && mainShown && poseBox) {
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
        text: small ? `x ${fx0.toFixed(0)}, y ${fy0.toFixed(0)}` : `x ${fx0.toFixed(1)}, y ${fy0.toFixed(1)} in · ${tileName(S, tiles, hp[0], hp[1])}`,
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
        const [ax, ay] = cornerAnchor(v, w, h, k, 6, INFO_BAND_INSET);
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
    const [ibx, iby] = cornerAnchor(v, w, h, corner, 6, INFO_BAND_INSET);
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
      const [tbx, tby] = cornerAnchor(v, w, h, 'tr', 8, INFO_BAND_INSET);
      tipBox = drawInfoBox(ctx, [{ text: tip, color: accent }], tbx, tby, 'tr', P, { placer, bounds, maxW });
    }

    // legend: only the kinds on the field, plus the pose sources while the source is known (from LABEL_FIELD up, like
    // the step labels: on smaller fields a legend box would cover what it explains), in the least crowded corner
    if (c.showLegend && fieldPx >= LABEL_FIELD) {
      if (mainSource !== 'unknown') {
        legendKinds.add('fix');
        legendKinds.add('odo');
      }
      const legendBox = drawLegend(ctx, legendKinds, legendInk, RC, P, w, h, [infoBox, tipBox], { placer, view: v });
      // "Target" (dashed outline plus the word) under the route legend, as wide as it, while a target pose is drawn;
      // its glyph holds 3:1 on the legend panel
      if (targetInk) drawTargetLegend(ctx, readableInk(targetInk, P.panel, P.text, 3), P, w, h, legendBox, [infoBox, tipBox], { placer, view: v });
    }

    // last: every label of the frame, highest priority first (robot labels, the current step, badges, field text, tiles)
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    placer.flush();
    lastHits.current = hitLists.flat();
    return animating;
  };
  const markDirty = useCanvasLoop(drawFrame);

  // The canvas is stretched to its box by CSS, so between a layout change and the next draw the old drawing shows
  // scaled to the new box, and its labels shrink under the readable size with it (the readout and the tools under and
  // beside the field change its size often: the readout arrives, its rows wrap, the tools rail gains labels).  So the
  // box is measured right after layout and the canvas redrawn at once, before anything is painted or read: after every
  // commit of this view (its own tools and readout move the box), and from a ResizeObserver for anything else (the
  // card or the window resized), whose callbacks run after layout and before paint.  Same size: nothing to do.
  const fitCanvas = () => {
    const el = boxRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const z = screenZoom(el);
    const width = r.width / z;
    const height = r.height / z;
    const s = sizeRef.current;
    if (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 && Math.abs(drawnZoomRef.current - z) < 0.001) return;
    sizeRef.current = { width, height };
    if (drawFrame()) markDirty();
  };
  const fitRef = useRef(fitCanvas);
  fitRef.current = fitCanvas;
  useLayoutEffect(() => fitRef.current());
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fitRef.current());
    ro.observe(el);
    // A new Fit to window scale is a transform (no resize): redraw at the new screen resolution.
    const grid = el.closest('.grid-wrap');
    const mo = grid && typeof MutationObserver !== 'undefined' ? new MutationObserver(() => fitRef.current()) : null;
    if (grid) mo?.observe(grid, { attributes: true, attributeFilter: ['data-fit-scale'] });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, []);

  // Redraw on data, config, and trail changes (a new size is drawn by fitCanvas).  Only this widget's own topics count: the store's values
  // object changes on every flush (about 50 Hz) even when only unrelated telemetry moved.
  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        if (s.topics !== p.topics) return markDirty();
        // no-go areas: AUTO-only ones follow the OpMode
        if (cfgRef.current.showKeepOuts && (s.opModeState !== p.opModeState || s.opModes !== p.opModes)) return markDirty();
        if (s.values === p.values) return;
        if (cfgRef.current.showKeepOuts && s.values[AUTO_TOPICS.alliance] !== p.values[AUTO_TOPICS.alliance]) return markDirty();
        // every route topic, also when routes are hidden: a plan's robot size sets the footprint
        const { poseTopics: poses, pathTopics: paths, overlayTopics: overlays, allRouteTopics: routes, targetTopics: targets } = listsRef.current;
        for (const n of poses) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of targets) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of paths) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of overlays) if (s.values[n] !== p.values[n]) return markDirty();
        for (const n of routes) {
          if (s.values[n] !== p.values[n]) return markDirty();
          const step = progressTopicName(n);
          if (s.values[step] !== p.values[step]) return markDirty();
        }
        // the vision ghost: its pose, its camera's validity, and its capture age
        const cmp = listsRef.current.compareTopic;
        if (cmp) {
          if (s.values[cmp] !== p.values[cmp]) return markDirty();
          const valid = ghostValidTopic(s.topics, cmp);
          if (valid && s.values[valid] !== p.values[valid]) return markDirty();
          const cap = ghostCaptureAgeTopic(s.topics, cmp);
          if (cap && s.values[cap] !== p.values[cap]) return markDirty();
        }
        for (const n of fusedRef.current) if (s.values[n] !== p.values[n]) return markDirty(); // v2-fuse: fused traces
        if (cfgRef.current.poseSource !== 'off') {
          const tt = resolveTagsTopic(s.topics, cfgRef.current.tagsTopic, listsRef.current.poseTopics[0]);
          if (tt && s.values[tt] !== p.values[tt]) markDirty();
          const fd = fusedDecisionTopic(s.topics, listsRef.current.poseTopics[0]); // v2-fuse: a fused main pose's decision
          if (fd && s.values[fd] !== p.values[fd]) markDirty();
        }
      }),
    [markDirty],
  );
  useEffect(markDirty, [
    zoom,
    JSON.stringify(config),
    poseTopics.join(),
    targetTopics.join(),
    compareTopic,
    pathTopics.join(),
    overlayTopics.join(),
    routeTopics.join(),
    allRouteTopics.join(),
    tool,
    fp.project,
    layers,
    markDirty,
  ]);
  useInterval(() => {
    const v = trailVersion();
    // Odometry only: the uncertainty ring and "s since tags" grow with time even while the robot stands still.  The
    // vision ghost fades with its age and hides once it is 1 s old, also when no new value arrives.
    if (v !== lastTrailVersion.current || cfgRef.current.trailSeconds > 0 || poseSrc.current.src === 'odometry' || ghostShown.current) {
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
    // the status line's parts, and the rows it already says (left out of Details)
    const mainName = listsRef.current.posePair?.estimate ?? listsRef.current.poseTopics[0];
    let mainAt: { x: number; y: number; heading: number } | null = null;
    let error = '';
    const said = new Set<string>();
    for (const name of listsRef.current.poseTopics.slice(0, 3)) {
      const p = numArray(st.values[name]);
      if (!p || p.length < 2) continue;
      const S = fieldSizeOf(cfgRef.current);
      const tf = frameOf(st.topics[name]);
      const [x, y] = toFrame(disp, S, ...fromFrame(tf, S, p[0], p[1]));
      const hd = pedroHeadingToFrame(disp, frameHeadingToPedro(tf, p[2] ?? 0));
      const heading = wrapDeg(deg(hd));
      const row = `${kindLabel(name)}: x ${fx(x)}, y ${fx(y)}, heading ${fx(heading)}°`;
      rows.push(row);
      if (name === mainName) {
        mainAt = { x, y, heading };
        said.add(row);
      }
    }
    // No pose: the state line under the field says so (and why); the accessible name gets the same words.
    if (!rows.length) full.push(st.status === 'connected' || st.source === 'replay' ? 'No robot pose yet' : 'Waiting for the robot');
    if (poseSrc.current.text) {
      rows.push(poseSrc.current.text);
      said.add(poseSrc.current.text);
    }
    // pose errors (role poseError): how far the robot is from its follower's target, in the topic's units
    for (const name of listsRef.current.errorTopics.slice(0, 2)) {
      const e = numArray(st.values[name]);
      if (!e || e.length < 2) continue;
      const t = st.topics[name];
      rows.push(poseErrorText(topicGroupOf(name, t), e, t));
      if (!error) error = poseErrorShort(topicGroupOf(name, t), e, t);
    }
    // the vision ghost while it shows, with its age (VISION V3): a row under the field and in the accessible name, at
    // every field size (the info box on the field shows it only from INFO_POSE_FIELD up).  Once a vision pose has
    // arrived the row stays while the ghost hides (no target, or 1 s old), so the field does not jump by a row each
    // time the camera finds or loses its tags.
    const cmp = listsRef.current.compareTopic;
    if (ghostText.current) rows.push(`${POSE_KIND_WORD.measured}: ${ghostText.current}`);
    else if (cmp && (numArray(st.values[cmp])?.length ?? 0) >= 2) rows.push(`${POSE_KIND_WORD.measured}: ${poseLabel(cmp)}, hidden (no fresh pose)`);
    // f-pose: the actual pose and its estimate: the legend under the field (with the error) while both have a pose, and
    // the error in the accessible name after the rows
    let pairError = '';
    {
      const pair = listsRef.current.posePair;
      const fc = cfgRef.current;
      const err = pair ? posePairError(st.topics, st.values, pair.truth, pair.estimate, fieldSizeOf(fc), fc.frame === 'auto' ? 'pedro' : fc.frame) : null;
      const next = pair && err ? { measured: ghostShown.current && cmp ? cmp : '', error: estimateErrorShort(err) } : null;
      if (err) {
        pairError = estimateErrorText(err);
        error = `Error ${err.d.toFixed(1)} in`; // how far the pose is off goes before a follower's error; Details has the heading
      }
      setPairLegend((was) => (was?.measured === next?.measured && was?.error === next?.error ? was : next));
    }
    // --- v2-fuse --- up to two fused poses, with their distance to the main robot (fusedTrace.ts)
    {
      const S = fieldSizeOf(cfgRef.current);
      const mp = mainName ? fusedMarker(st.values[mainName], frameOf(st.topics[mainName]), S) : null;
      const fused = fusedRef.current;
      for (const name of fused.slice(0, 2)) {
        const row = fusedReadoutRow(fusedLabel(name, fused.length), fusedMarker(st.values[name], frameOf(st.topics[name]), S), disp, S, mp && mainName ? { label: poseLabel(mainName), pose: mp } : null);
        if (row) rows.push(row);
      }
    }
    // --- end v2-fuse ---
    full.push(...rows);
    if (pairError) full.push(pairError);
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
        const list = listText(flagged.map(String));
        tail += ` Flagged by the checker: step${flagged.length === 1 ? '' : 's'} ${list}.`;
      }
      rows.push(planSummary(plan, { end: false }) + tail);
      full.push(planSummary(plan) + tail);
    }
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
    setReadoutRows((r) => (same(r, rows) ? r : rows));
    const more = rows.filter((r) => !said.has(r));
    setDetailRows((r) => (same(r, more) ? r : more));
    setStatusLine(mainAt && mainName ? fieldStatusLine(mainAt, poseSrc.current.text, poseLabel(mainName), error) : '');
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

  // The tools hide (the layout was locked, or the Tools setting changed): the active tool stops, its measure line and
  // tip go, and the More tools and Overlays menus close.
  useEffect(() => {
    if (!hideTools) return;
    setEditOpen(false);
    setTool('none');
    measure.current = { a: null, b: null };
    setMoreAt(null);
    setLayersAt(null);
    markDirty();
  }, [hideTools, markDirty]);

  function fieldPoint(e: React.PointerEvent | React.MouseEvent): [number, number] | null {
    const v = viewRef.current;
    const el = canvasRef.current;
    if (!v || !el) return null;
    const r = el.getBoundingClientRect();
    const z = screenZoom(el); // screen px -> the drawing's CSS px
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
      const label = await askText({ title: 'Add a marker', label: 'Label (optional)', placeholder: 'For example: start or shot spot 2', okLabel: 'Add marker' });
      if (label === null) return;
      setConfig({ markers: [...config.markers, { x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, label: label.trim() }] });
    }
  }

  async function zeroHere() {
    if (!mainTopic) return;
    const posed = () => {
      const p = numArray(useRobot.getState().values[mainTopic]);
      return p && p.length >= 2 ? p : null;
    };
    if (!posed()) return;
    // Asks first (Escape cancels) only when it would replace a reference point, then reads the pose of the moment OK
    // is pressed; the first one is set at once.
    if (config.reference && !(await askConfirm(ZERO_HERE_CONFIRM))) return;
    const st = useRobot.getState();
    const pose = posed();
    if (!pose) return;
    const tf = frameOf(st.topics[mainTopic]);
    const [x, y] = fromFrame(tf, fieldSizeOf(config), pose[0], pose[1]);
    // stored in the pedro (drawing) frame, like markers
    setConfig({ reference: { x, y, h: frameHeadingToPedro(tf, pose[2] ?? 0) } });
  }

  // Empty state: the field keeps drawing; a state line under it (never over it) says why there is no robot and how to
  // get one.
  const live = useRobotLive();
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
        ? { kind: 'empty', title: 'This robot publishes no pose', hint: briefState ? 'The Robot pose card says how to publish one.' : POSE_HINT, icon: 'field' }
        : {
            kind: 'waiting',
            title: 'No robot pose yet',
            hint: briefState ? 'Poses appear once an OpMode runs.' : `Poses usually appear once an OpMode runs. ${POSE_HINT}`,
            icon: 'field',
          };
    else
      chip = {
        kind: 'waiting',
        title: 'No robot pose yet',
        hint: `${poseTopics[0]} shows on the field as soon as the robot sends it, usually once an OpMode runs.`,
        icon: 'field',
      };
  }

  const routeCount = routeTopics.length ? `, ${plural(routeTopics.length, 'planned route')}` : '';
  const enabledKeepOuts = fp.project ? fp.project.keepOuts.filter((k) => k.enabled).length : 0;
  const keepOutsFitHere = !!fp.project && keepOutsFit(fp.project, fieldSizeOf(config));
  const keepOutsShown = config.showKeepOuts && keepOutsFitHere ? enabledKeepOuts : 0;
  const keepOutCount = keepOutsShown ? `, ${plural(keepOutsShown, 'no-go area')} shown` : '';
  const pathfindLine = usePathfindText(fieldSizeOf(config));
  const ariaLabel = `Field view, ${plural(poseTopics.length, 'robot pose')}, ${plural(pathTopics.length, 'path')}${routeCount}${keepOutCount}. ${readout}${pathfindLine ? ` ${pathfindLine}.` : ''}${chip ? ` ${chip.hint}` : ''}`;
  const poseSourceAvail = useRobot((s) => {
    if (config.poseSource === 'off' || !mainTopic) return false;
    const p = s.values[mainTopic];
    return (Array.isArray(p) && p.length >= 4) || !!resolveTagsTopic(s.topics, config.tagsTopic, mainTopic) || !!fusedDecisionTopic(s.topics, mainTopic);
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
    { key: 'trail', icon: 'eraser', label: 'Clear trail', title: 'Clear the trail of every robot', onClick: () => clearTrails() },
    {
      key: 'zero',
      icon: 'crosshair',
      label: 'Zero here',
      title: "Remember the robot's pose now; the readout shows how far it is from here (drift check)",
      disabled: !mainTopic,
      onClick: () => void zeroHere(),
    },
  ];
  if (config.reference) tools.push({ key: 'clearRef', icon: 'x', label: 'Clear ref', title: 'Forget the reference point', onClick: () => setConfig({ reference: null }) });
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
  if (enabledKeepOuts > 0 && fp.project) {
    tools.push({
      key: 'keepOuts',
      icon: 'nogo',
      label: 'No-go areas',
      title: keepOutsFitHere
        ? `Show or hide the no-go areas from ${fp.project.label}: hatched and named where the robot must not drive`
        : `The no-go areas from ${fp.project.label} are for a ${inchesText(fp.project.fieldSizeIn)} in field; this field is ${inchesText(fieldSizeOf(config))} in`,
      ariaLabel: 'No-go areas',
      pressed: config.showKeepOuts,
      checkable: true,
      onClick: () => setConfig({ showKeepOuts: !config.showKeepOuts }),
    });
  }
  if (overlayLayers.length > 0) {
    tools.push({
      key: 'layers',
      icon: 'sliders',
      label: 'Overlays',
      title: 'Overlays: show or hide each drawing the robot code sends for the field, such as an FTC Dashboard field overlay',
      onClick: () => {
        // A click on the chip while its menu is open closes the menu (mousedown) and must not reopen it.
        if (performance.now() - layersClosedAt.current < 250) return;
        // from the "More tools" menu the chip is not on screen: open under the More tools button
        const r = (layersBtnRef.current?.isConnected ? layersBtnRef.current : moreBtnRef.current)?.getBoundingClientRect();
        if (r) setLayersAt({ x: r.left, y: r.bottom + 4 });
      },
    });
  }
  if (!omitTools?.includes('export'))
    tools.push({
      key: 'export',
      icon: 'download',
      label: 'Export PNG',
      title: 'Export PNG: this field and its route as an image to print or share (the first time, choose the options)',
      onClick: exportPng,
    });
  if (!compact) {
    tools.push({
      key: 'rotate',
      icon: 'rotate',
      label: 'Rotate',
      note: `now ${config.rotation}°`,
      title: `Rotate the view 90° (now ${config.rotation}°)`,
      ariaLabel: `Rotate (now ${config.rotation}°)`,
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

  // The Edit chip: closing it also stops the active tool and closes the Overlays menu, like hiding the tools.
  const editTool: ToolSpec = {
    key: 'edit',
    icon: 'pencil',
    label: 'Edit',
    title: editOpen ? 'Hide the field tools' : 'Show the field tools: measure, markers, the reference point, the view, and image export',
    pressed: editOpen,
    onClick: () => {
      setEditOpen(!editOpen);
      if (!editOpen) return;
      setTool('none');
      measure.current = { a: null, b: null };
      setMoreAt(null);
      setLayersAt(null);
      markDirty();
    },
  };
  const shownTools = !editTools ? tools : editOpen ? [editTool, ...tools] : [editTool];

  const pad = flush ? 8 : 0;
  const innerW = Math.max(0, root.width - pad * 2);
  const innerH = Math.max(0, root.height - pad * 2);
  // The readout and the state hint need a large card; the readout can also be turned off in the settings (the screen
  // reader rows below and the canvas's accessible name keep the text either way).
  const roomy = innerH >= 300 && innerW >= 240;
  const showReadout = roomy && config.showReadout !== false;
  // Under the field, across the whole card (also beside a tool rail, so its width never depends on where the tools
  // go): the state line while there is no pose, then the readout rows.  Both wrap instead of being cut; the tools plan
  // with the height the browser measured (a ResizeObserver, not a read per frame).
  // The readout is one status line; its Details hold the other rows and the pose legend.
  readoutShown.current = showReadout;
  const pairShown = !!pairLegend && !!posePair;
  const hasDetails = detailRows.length > 0 || pairShown;
  const detailsOpen = showReadout && !!config.showDetails && hasDetails;
  const barShown = showReadout && (!!statusLine || hasDetails);
  const visibleRows = detailsOpen ? detailRows : [];
  // f-pose: the pose legend (with the error) while the actual pose and its estimate are drawn, on all but the smallest cards: in
  // Details, or by itself where there is no readout
  const legendShown = pairShown && innerW >= 180 && innerH >= 180 && (detailsOpen || !showReadout);
  const footShown = !!chip || barShown || legendShown;
  // While the layout is locked an empty state is its title alone; offline and waiting keep the hint (it says what to do).
  const stateHint = !!chip && roomy && innerW >= 320 && !(locked && chip.kind === 'empty');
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
  // Hidden tools are not planned at all: splitTools would still reserve a row (or a rail) for an empty list.
  const { direct, overflow, plan } = hideTools ? NO_TOOLS : splitTools(innerW, innerH - footH, shownTools, moreTool);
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
  const layerItems: MenuEntry[] = overlayLayers.map((g) => ({
    label: overlayLayerLabel(g),
    text: overlayLayerLabel(g),
    checked: overlayLayerShown(config.hiddenOverlays, g),
    onSelect: () => setConfig({ hiddenOverlays: toggleOverlayLayer(config.hiddenOverlays, g) }),
  }));
  const hasLayers = overlayLayers.length > 0;
  useEffect(() => {
    if (!hasLayers) setLayersAt(null);
  }, [hasLayers]);
  const closeLayers = () => {
    layersClosedAt.current = performance.now();
    setLayersAt(null);
    (layersBtnRef.current?.isConnected ? layersBtnRef.current : moreBtnRef.current)?.focus();
  };

  return (
    <div ref={rootRef} className={`sp-field ${plan.side ? 'side' : ''} ${flush ? 'pad' : ''}`}>
      <div className="sp-field-main">
        {!hideTools && (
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
              ) : t.key === 'layers' ? (
                <Tool
                  key={t.key}
                  ref={layersBtnRef}
                  icon={t.icon}
                  label={t.label}
                  title={t.title}
                  aria-haspopup="menu"
                  aria-expanded={!!layersAt}
                  on={!!layersAt}
                  iconOnly={plan.iconOnly}
                  onClick={t.onClick}
                />
              ) : (
                <Tool
                  key={t.key}
                  icon={t.icon}
                  label={t.label}
                  title={t.title}
                  note={t.note}
                  aria-label={t.ariaLabel}
                  aria-pressed={t.key === 'edit' ? undefined : t.pressed}
                  aria-expanded={t.key === 'edit' ? editOpen : undefined}
                  on={!!t.pressed}
                  iconOnly={plan.iconOnly}
                  disabled={t.disabled}
                  onClick={t.onClick}
                />
              ),
            )}
          </div>
        )}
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
      {layersAt && layerItems.length > 0 && (
        <PopupMenu x={layersAt.x} y={layersAt.y} items={layerItems} onClose={closeLayers} label="Overlays" minWidth={220} />
      )}
      <ExportPngDialog adapter={sheet.adapter} open={exportOpen} onClose={() => setExportOpen(false)} />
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
        {barShown && (
          <div className="sp-field-bar">
            <span className="sp-field-status" title={readout}>
              {statusLine}
            </span>
            {hasDetails && (
              <button
                type="button"
                className="sp-field-details"
                aria-expanded={detailsOpen}
                aria-controls={visibleRows.length > 0 ? detailsId : undefined}
                title={detailsOpen ? 'Hide the other poses, errors, and routes' : 'Show the other poses, errors, and routes'}
                onClick={() => setConfig({ showDetails: !detailsOpen })}
              >
                Details
                <LineIcon d={LINE_ICONS.chevron} size={12} className="sp-field-details-ic" />
              </button>
            )}
          </div>
        )}
        {legendShown && pairLegend && posePair && (
          <PoseLegend items={actualEstimateLegend(posePair.truth, posePair.estimate, pairLegend.measured || undefined)} error={pairLegend.error} />
        )}
        {/* Each row wraps (never cut); the canvas's accessible name has the full text, ends of routes included. */}
        {visibleRows.length > 0 && (
          <div id={detailsId} className="sp-field-readout" title={readout} aria-live="off">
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

function FieldWidget({ config: stored, setConfig: setStored, editing }: WidgetProps<FieldConfig>) {
  // The field turns to the match-wide alliance's side unless the card is pinned to a fixed view.
  const [config, setConfig] = useAllianceView(stored, setStored);
  return <FieldView config={config} setConfig={setConfig} compact={false} flush hideTools={!fieldToolsShown(config.tools, !editing)} locked={!editing} editTools={fieldToolsMode(config.tools) === 'edit'} />;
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
  // A new card keeps its tools behind the Edit chip; saved layouts keep their Tools setting (without the key: always).
  defaultConfig(topic) {
    const base: FieldConfig = { ...FIELD_DEFAULTS, tools: NEW_FIELD_TOOLS };
    if (!topic) return base;
    if (topic.kind === 'path') return { ...base, pathTopics: [topic.name] };
    if (topic.kind === 'field') return { ...base, overlayTopics: [topic.name] };
    if (topic.kind === 'route') return { ...base, routeTopics: [topic.name] };
    return { ...base, poseTopics: [topic.name] };
  },
  fit(topic) {
    if (topic.kind === 'pose' || topic.kind === 'path' || topic.kind === 'field' || topic.kind === 'route') return 10;
    return 0;
  },
  component: FieldWidget,
  settings: FieldCardSettings,
};
