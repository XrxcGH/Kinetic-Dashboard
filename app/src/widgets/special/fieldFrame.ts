// One frame of the live field: reads the robot's topics into a scene, then draws the scene and the live layers over it
// (fieldRobots.ts and fieldMarks.ts), with every label in one layout.
import type { DashCanvasOp, FieldOp, FieldOverlay } from '@shared/protocol';
import { drawFieldScene, LABEL_FIELD, makeFramePlacer, sceneView, SMALL_FIELD, type FieldScene, type OverlayDraw, type PathDraw, type SceneColors } from '../../field/fieldScene';
import { LABEL_MIN_PX } from '../../field/fieldText';
import { legendAside, type Frame, type View } from '../../field/fieldView';
import { drawCanvasOps } from '../../field/overlayDraw';
import type { Placer } from '../../field/placer';
import { currentPathfind, drawPathfindLive, pathfindTrail } from '../../field/pathfindDraw';
import { PATHFIND_PATH_TOPIC, pathfindText, plannedPath } from '../../field/pathfindLive';
import type { PedroPose } from '../../field/poseStyle';
import { fieldPreset } from '../../field/presets';
import type { FieldProject } from '../../field/projectInfo';
import type { RouteDrawInput, RouteHit } from '../../field/routeDraw';
import { asFieldFrame, OdoUncertainty, parseRoutePlan, progressTopicName, type PoseSource } from '../../field/routePlan';
import { prefersReducedMotion } from '../../lib/a11y';
import { resolveColorWith, uiFont } from '../../lib/canvas';
import { num, numArray } from '../../lib/num';
import { opModeKind } from '../../robot/opMode';
import { robotNowMs, useRobot } from '../../robot/store';
import { fieldSizeOf, keepOutAlliance, keepOutsFit, overlayTopicShown, robotSizeOf, tilesOf, topicFrameOf, type ResolvedFieldConfig } from './fieldConfig';
import { drawHoveredStep, drawInfoAndLegend, drawMarkers, drawMeasure, drawReference, drawTargets } from './fieldMarks';
import { drawFusedPoses, drawPoses, drawVisionGhost } from './fieldRobots';
import { displayFrame, overlayOf, pedroPose, type LiveTopics, type RobotState } from './fieldTopics';

/** The current step's pulse runs this long after the step changes, then holds a static highlight (no endless 60 fps). */
const PULSE_MS = 2000;
/** Field side (px) from which the pose source line is also in the info box. */
const INFO_POSE_FIELD = 300;

export type FieldTool = 'none' | 'measure' | 'marker';
export type Corner = 'br' | 'bl' | 'tr' | 'tl';

/**
 * A drawing the page adds to the field (the Autos page's shot map), drawn with the robot's overlays and in their label
 * layout.  `ops` gets the field's drawn size (px) and side (in) on every frame, so a layer can coarsen on a small field;
 * keep it cheap (cache by those two).  A new `layers` array redraws the field.
 */
export interface FieldLayer {
  frame: Frame;
  ops(fieldPx: number, fieldIn: number): readonly FieldOp[];
}

/** The main robot's pose source and the cross-fade of its color. */
export interface PoseSourceState {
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

/** A robot as drawn (Pedro inches and radians), eased toward its pose. */
export interface Shown {
  x: number;
  y: number;
  h: number;
}

/** What the drawing keeps from one frame to the next. */
export interface FrameState {
  /** The view of the last frame (pointer positions map through it). */
  view: View | null;
  placer: Placer | null;
  time: number;
  /** One parsed field overlay per topic, parsed again only when the topic's value changes. */
  overlays: Map<string, { src: unknown; ov?: FieldOverlay }>;
  /** The route hover targets (badge spots are known once the labels are placed). */
  hits: RouteHit[];
  /** The info box's corner (it moves only when another corner is clearly freer). */
  infoCorner: Corner;
  /** The legend's corner, kept the same way (-1: none yet). */
  legendCorner: { corner: number };
  /** Per route topic: the progress step last seen and when it changed (for the capped pulse). */
  progress: Map<string, { step: number; t: number }>;
  shown: Map<string, Shown>;
  odo: OdoUncertainty;
  poseSource: PoseSourceState;
  /** The vision ghost was drawn (it fades and hides with its age, so it redraws while shown). */
  ghostShown: boolean;
  /** The ghost's comparison with the main pose, for the canvas's accessible name ('' = no ghost). */
  ghostText: string;
}

export const newFrameState = (): FrameState => ({
  view: null,
  placer: null,
  time: performance.now(),
  overlays: new Map(),
  hits: [],
  infoCorner: 'br',
  legendCorner: { corner: -1 },
  progress: new Map(),
  shown: new Map(),
  odo: new OdoUncertainty(),
  poseSource: { src: 'unknown', tags: undefined, val: undefined, clock: null, from: '', to: '', t0: 0, text: '' },
  ghostShown: false,
  ghostText: '',
});

export interface FrameInput {
  /** The canvas, in CSS px. */
  w: number;
  h: number;
  config: ResolvedFieldConfig;
  topics: LiveTopics;
  /** Drawings the page adds. */
  layers: readonly FieldLayer[] | undefined;
  project: FieldProject | null;
  tool: FieldTool;
  /** Esc also stops the robot now (robot/autoStop.ts), for the tool's tip. */
  escStops: boolean;
  /** The pointer, in Pedro inches. */
  hover: [number, number] | null;
  measure: { a: [number, number] | null; b: [number, number] | null };
  /** The readout shows under the field, so the info box leaves out what it says. */
  readoutShown: boolean;
}

/**
 * A line of the info box. On small fields only the one with the lowest prio is kept (0 = measure, 1 = hovered step, 2 =
 * pointer position); lines without one (pose source, compare, reference) stay out there, they would cover the field.
 */
export interface InfoLine {
  text: string;
  color?: string;
  prio?: number;
}

/** The frame being drawn, as its layers see it. */
export interface FieldFrame extends FrameInput {
  ctx: CanvasRenderingContext2D;
  /** The robot state this frame draws. */
  st: RobotState;
  v: View;
  /** Field side (Pedro inches), and as drawn (px). */
  S: number;
  fieldPx: number;
  small: boolean;
  /** The readout frame. */
  disp: Frame;
  /**
   * The robot's size, and its center from the pose point: the box is shifted when the robot turns about an off-center
   * point, and the dot and the heading arrow stay on the pose.
   */
  rs: ReturnType<typeof robotSizeOf>;
  colors: SceneColors;
  placer: Placer;
  chipFont: string;
  state: FrameState;
  tNow: number;
  /** Seconds since the last frame. */
  dt: number;
  /** The robot's clock (ms). */
  now: number;
  trailMs: number;
  reduceMotion: boolean;
  info: InfoLine[];
  /** The Pose box setting, and whether the box also gets the pose lines (not while the readout says them). */
  poseBox: boolean;
  poseLines: boolean;
  /** The actual pose and its estimate, while the actual pose has a value (else the estimate is the solid robot). */
  pair: LiveTopics['posePair'];
  /** The main pose as sent: a pose lying on it gets no label of its own, so the names do not stack. */
  mainPose: PedroPose | null;
}

/** One FTC Dashboard canvas to draw (FieldOverlay.canvas): its ops and frame ('ftc' unless the overlay names one). */
interface CanvasDraw {
  ops: DashCanvasOp[];
  frame: Frame;
}

/** The overlays shown: their field ops, and their FTC Dashboard canvases. */
function readOverlays(c: ResolvedFieldConfig, st: RobotState, overlays: readonly string[], cache: FrameState['overlays']): { ops: OverlayDraw[]; canvases: CanvasDraw[] } {
  for (const key of [...cache.keys()]) if (!overlays.includes(key)) cache.delete(key);
  const overlayDraws: OverlayDraw[] = [];
  const canvasDraws: CanvasDraw[] = [];
  for (const name of overlays) {
    if (!overlayTopicShown(st.topics[name], c.hiddenOverlays)) continue;
    const val = st.values[name] as FieldOverlay | string | undefined;
    let entry = cache.get(name);
    if (!entry || entry.src !== val) {
      entry = { src: val, ov: overlayOf(val) };
      cache.set(name, entry);
    }
    const ov = entry.ov;
    if (!ov) continue;
    if (Array.isArray(ov.ops) && ov.ops.length) overlayDraws.push({ ops: ov.ops, frame: asFieldFrame(ov.frame) ?? topicFrameOf(st.topics[name], c.frame) });
    // an FTC Dashboard canvas is in the FTC frame unless the overlay names another
    if (Array.isArray(ov.canvas) && ov.canvas.length) canvasDraws.push({ ops: ov.canvas, frame: asFieldFrame(ov.frame) ?? 'ftc' });
  }
  return { ops: overlayDraws, canvases: canvasDraws };
}

/** The planned routes shown, with the current step's capped pulse. */
function readRoutes(input: FrameInput, st: RobotState, colors: SceneColors, rs: FieldFrame['rs'], state: FrameState, tNow: number, reduceMotion: boolean): { draws: RouteDrawInput[]; legendInk: string; animating: boolean } {
  const { config: c, topics } = input;
  const { P, RC, read } = colors;
  const routes = topics.routeTopics;
  let animating = false;
  let legendInk = P.accent;
  const routeDraws: RouteDrawInput[] = [];
  const seen = state.progress;
  for (const key of [...seen.keys()]) if (!routes.includes(key)) seen.delete(key);
  routes.forEach((name, ri) => {
    const plan = parseRoutePlan(st.values[name]);
    if (!plan || !plan.steps.length) return;
    const topic = st.topics[name];
    const frame: Frame = plan.frame ?? topicFrameOf(topic, c.frame);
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
  return { draws: routeDraws, legendInk, animating };
}

/** Draws the live field. `animating`: something still eases, so draw again; `overStep`: the pointer is over a route step. */
export function drawFieldFrame(ctx: CanvasRenderingContext2D, input: FrameInput, colors: SceneColors, state: FrameState): { animating: boolean; overStep: boolean } {
  const { w, h, config: c, topics, project } = input;
  const { P } = colors;
  const { poseTopics: poses, pathTopics: paths, allRouteTopics } = topics;
  const S = fieldSizeOf(c);
  const st = useRobot.getState();
  const disp = displayFrame(c, topics, st);
  const rs = robotSizeOf(c, st, poses, allRouteTopics);
  const overlays = readOverlays(c, st, topics.overlayTopics, state.overlays);

  // the page's own layers (the shot map), sized for the field as drawn: the same view the scene gets below
  const pageLayers = input.layers;
  if (pageLayers?.length) {
    const px = S * sceneView(w, h, { S, rot: c.rotation, mirror: c.mirror }).scale;
    for (const l of pageLayers) {
      const ops = l.ops(px, S);
      if (ops.length) overlays.ops.push({ ops, frame: l.frame });
    }
  }

  // paths (the series color after the pose's when a path has no color of its own)
  const pathDraws: PathDraw[] = [];
  paths.forEach((name, i) => {
    const pts = numArray(st.values[name]);
    if (!pts || pts.length < 4) return;
    const info = st.topics[name];
    pathDraws.push({ pts, frame: topicFrameOf(info, c.frame), color: info?.meta?.color, index: i });
  });

  const tNow = performance.now();
  const dt = Math.min(0.2, (tNow - state.time) / 1000);
  state.time = tNow;
  const reduceMotion = prefersReducedMotion();
  const routes = readRoutes(input, st, colors, rs, state, tNow, reduceMotion);
  let animating = routes.animating;

  // the Auto Builder project's no-go areas (only on a field of the size the project is for), under everything the
  // robot sends.  No OpMode running counts as AUTO (the planning view); AUTO-only areas are muted in TeleOp.
  const scene: FieldScene = {
    S,
    tiles: tilesOf(c),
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
    overlays: overlays.ops,
    paths: pathDraws,
    routes: routes.draws,
    legendInk: routes.legendInk,
  };
  // The tile letters and numbers get a band outside the field when the canvas has room (makeView decides).
  // With a legend to show, the field moves aside for it when that is enough to keep it off the field.
  const full = sceneView(w, h, scene);
  const v = c.showLegend && (routes.draws.length > 0 || state.poseSource.src !== 'unknown') ? legendAside(full, w) : full;
  state.view = v;
  ctx.clearRect(0, 0, w, h);
  const fieldPx = S * v.scale;
  const small = fieldPx < SMALL_FIELD;
  // One label layout for the whole frame: every layer registers what it draws and asks for its labels with a priority,
  // and flush() at the end places and draws them all, highest first. The placer is reused, so frames make no garbage.
  const placer = (state.placer = makeFramePlacer(w, h, state.placer));
  // field, preset, no-go areas, overlays, paths, and routes (field/fieldScene.ts, shared with the PNG export)
  const out = drawFieldScene(ctx, v, colors, placer, scene, { labels: c.routeLabels && fieldPx >= LABEL_FIELD, small });
  // FTC Dashboard canvases (FieldOverlay.canvas), over the scene and under the robots, text in the same label layout
  // What moves registers as moving from here on, so the labels of the field and the route stay where they are.
  placer.moving = true;
  for (const cv of overlays.canvases) drawCanvasOps(ctx, v, cv.ops, cv.frame, P, placer, 40);

  // the reference line follows the setting; the pose lines are also left out while the readout under the field says them
  const poseBox = c.showPoseBox !== false;
  const poseLines = poseBox && !input.readoutShown && fieldPx >= INFO_POSE_FIELD;
  const pairTopics = topics.posePair;
  const pair = pairTopics && (numArray(st.values[pairTopics.truth])?.length ?? 0) >= 2 ? pairTopics : null;
  const f: FieldFrame = {
    ...input,
    ctx,
    st,
    v,
    S,
    fieldPx,
    small,
    disp,
    rs,
    colors,
    placer,
    chipFont: uiFont(LABEL_MIN_PX, 600),
    state,
    tNow,
    dt,
    now: robotNowMs(),
    trailMs: Math.max(0, c.trailSeconds) * 1000,
    reduceMotion,
    info: [],
    poseBox,
    poseLines,
    pair,
    mainPose: pedroPose(c, st, pair?.estimate ?? poses[0], S),
  };
  placer.moving = false;
  const overStep = drawHoveredStep(f, out.hits);
  drawMarkers(f);
  drawReference(f);
  placer.moving = true;
  const targetInk = drawTargets(f);

  // runtime pathfinding: the leg's driven trail and goal; its planned path is a path above,
  // drawn here only when the widget's path list leaves Field/AutoTrajectory out
  const pf = currentPathfind(S);
  if (pf) {
    const planned = paths.includes(PATHFIND_PATH_TOPIC) ? undefined : plannedPath(st, S);
    drawPathfindLive(ctx, v, pf, { P, goalInk: P.text, trailInk: P.text2, plannedInk: P.text2, planned, trail: pathfindTrail(S), placer, label: fieldPx >= LABEL_FIELD });
    if (pf.status === 'failed') f.info.push({ text: pathfindText(pf), color: P.text });
  }

  const main = drawPoses(f);
  if (main.animating) animating = true;
  drawFusedPoses(f);
  drawVisionGhost(f);
  placer.moving = false;
  drawMeasure(f, main.shown);
  drawInfoAndLegend(f, out.legendKinds, routes.legendInk, targetInk, main.source);

  // last: every label of the frame, highest priority first (robot labels, the current step, badges, field text, tiles)
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  placer.flush();
  state.hits = out.hits.flat();
  return { animating, overStep };
}
