// Imperative half of the Auto Builder field editor: draws the field and the open file on a device-pixel-ratio aware
// canvas, and turns pointer and keyboard input into store edits (store.editPath / editAuto / editProject with one
// gesture id per pointer-down, so a drag is one undo step).
//
// Performance: nothing here re-renders React.  The controller subscribes to the editor store and the robot store and
// requests ONE animation frame when something it draws changed; a drag stores the latest pointer position and applies
// it to the store at most once per frame (then draws).  Hit-testing uses the HitScene registered by the last frame.
//
// Design decisions:
// - The flipped alliance preview stays editable: pointer positions are flipped back to the file coordinates.
// - Keep-out interiors are clickable only while keep-outs are being edited (a keep-out selected, a keep-out tool, or
//   no file open); otherwise their outline and name label select them, so big areas never swallow clicks on the field.
// - Shift-snap of positions along the path (markers, zone ends, rotation targets) uses steps of 0.05 waypoint units.
// - Right-click deletes the item under the pointer; `[` and `]` step the selection through the file's items (keyboard
//   users), Escape cancels a drag (one undo step), leaves a tool, then clears the selection.
// - Double-clicking a path of an open auto opens that path.
import { AUTO_TOPICS, type AllianceColor, type KAuto, type KKeepOut, type KPath, type KPoint, type KProject, type KRobotConfig } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import {
  anchorCands,
  aroundInto,
  chipBox,
  cornerAnchor,
  drawChipText,
  drawField,
  drawInfoBox,
  drawOp,
  drawRobot,
  FIELD_TILE_BAND,
  fieldRect,
  fitText,
  frameHeadingToPedro,
  fromFrame,
  LABEL_MIN_PX,
  makeView,
  Placer,
  putCand,
  readableInk,
  toField,
  toScreen,
  type BoxRect,
  type View,
} from '../../field/fieldView';
import { POSE_KIND_WORD } from '../../field/poseStyle';
import { fieldPreset } from '../../field/presets';
import { drawLegend, drawRoute, routeColors, type LegendKind } from '../../field/routeDraw';
import { asFieldFrame, parseRoutePlan, type RoutePlanView } from '../../field/routePlan';
import { currentPathfind, drawPathfindLive, pathfindTrail } from '../../field/pathfindDraw';
import { PATHFIND_TOPICS, pathfindText, plannedPath } from '../../field/pathfindLive';
import { monoFont, palette, prepCanvas, uiFont, withAlpha } from '../../lib/canvas';
import { cssVar, useTheme } from '../../lib/theme';
import { numArray } from '../../lib/num';
import { truthPoseTopic } from '../../robot/poseRank';
import { autoTimeline, pathIssues, pathTrajectory } from '../derived';
import { angleBetween, dragShapeHandle, keepOutHandles, snapAngleDeg, snapAroundAnchor, snapPoint, translateShape, GUIDE_SNAP_PX, type KeepOutHandle, type SnapGuide } from '../math/editor';
import { collisionStretches, collidingObstacleIds, footprintCorners, shapePolygon, type CollisionIssue } from '../math/collision';
import { convertPoint, flipPath, flipPose, flipsFor, fromPedro, toPedro } from '../math/frames';
import { poseAtTime, routePlanFor, type AutoTimeline } from '../math/timeline';
import { physicalCaps, sampleAt, timeAtT, wrapDeg, type Trajectory } from '../math/trajectory';
import {
  addConstraintZone,
  addEventMarker,
  addPointTowardsZone,
  addRotationTarget,
  addWaypointAtEnd,
  applyLinkedMove,
  deleteWaypoint,
  insertWaypoint,
  moveAnchor,
  moveControl,
  LIST_KEY,
  nudgeWaypoint,
  removeItem,
  updateItem,
} from '../pathEdit';
import { round3 } from '../model';
import { activeEntry, allPaths, fileKey, undoTarget, useAutoBuilder, type AutoBuilderState, type HistoryKey, type Selection } from '../store';
import {
  alertBadge,
  drawAnchor,
  drawControl,
  drawCrosshair,
  drawDiamond,
  drawFootprint,
  drawKnob,
  drawNotes,
  drawPin,
  drawSpeedBand,
  drawSpeedLegend,
  drawStretch,
  drawZoneHandle,
  editorColors,
  haloText,
  hatch,
  hoverHalo,
  notesLayout,
  pathOf,
  ring,
  speedLegendBox,
  type EditorColors,
  type NoteLine,
  type ToScreen,
} from './draw';
import {
  circleFromDrag,
  clampInteriorT,
  clampT,
  closesPolygon,
  curvePolyline,
  curveRange,
  flipDisp,
  flipDispRotation,
  keepOutFromShape,
  nearestOnCurve,
  nextName,
  pointOnPath,
  rectFromCorners,
  roundShape,
  setKeepOutShape,
  snapT,
  type CurvePoint,
  type DisplayFlip,
} from './geometry';
import { cursorFor, emptyScene, HIT_PX, nearestOnScreenCurve, pickAt, PRIORITY, sameItem, type HitItem, type HitScene } from './hitTest';
import { IS_MAC, isModKey, redoKeys } from '../../lib/platform';

// ------------------------------------------------------------------------------------------------ model of one frame

interface PathModel {
  name: string;
  doc: KPath;
  /** The path as shown (flipped for the previewed alliance when needed). */
  disp: KPath;
  dflip: DisplayFlip;
  traj: Trajectory | null;
  trajError: string | null;
  /** Display-frame curve polyline with t. */
  curve: CurvePoint[];
  issues: CollisionIssue[];
  vPhys: number;
  holonomic: boolean;
  /** Display frame -> screen, screen -> display frame. */
  scr: ToScreen;
  inv(sx: number, sy: number): KPoint;
}

interface AutoModel {
  name: string;
  doc: KAuto;
  tl: AutoTimeline;
}

interface Model {
  s: AutoBuilderState;
  project: KProject;
  S: number;
  tiles: number;
  alliance: AllianceColor;
  flipping: boolean;
  view: View;
  /** Project frame -> screen and back. */
  pscr: ToScreen;
  pinv(sx: number, sy: number): KPoint;
  pm: PathModel | null;
  am: AutoModel | null;
}

const dispCache = new WeakMap<KPath, WeakMap<KProject, KPath>>();
function displayPath(p: KPath, project: KProject, flip: boolean): KPath {
  if (!flip) return p;
  let m = dispCache.get(p);
  if (!m) dispCache.set(p, (m = new WeakMap()));
  let d = m.get(project);
  if (!d) {
    d = flipPath(p, project);
    m.set(project, d);
  }
  return d;
}

const curveCache = new WeakMap<KPath, CurvePoint[]>();
function curveOf(p: KPath): CurvePoint[] {
  let c = curveCache.get(p);
  if (!c) curveCache.set(p, (c = curvePolyline(p, 40)));
  return c;
}

// ------------------------------------------------------------------------------------------------ drag state

type DragKind =
  | { kind: 'anchor'; index: number; dx: number; dy: number }
  | { kind: 'control'; index: number; which: 'prev' | 'next' }
  | { kind: 'rotKnob'; index: number }
  | { kind: 'rotTarget'; index: number }
  | { kind: 'stateKnob'; which: 'start' | 'end' }
  | { kind: 'marker'; index: number; end: boolean }
  | { kind: 'zoneEnd'; zone: 'constraint' | 'pointTowards'; index: number; end: 'min' | 'max' }
  | { kind: 'aim'; index: number; dx: number; dy: number }
  | { kind: 'startPose'; dx: number; dy: number }
  | { kind: 'startPoseKnob' }
  | { kind: 'keepOutHandle'; id: string; handle: KeepOutHandle }
  | { kind: 'keepOutBody'; id: string; start: KPoint; shape: KKeepOut['shape'] }
  | { kind: 'draftRect'; start: KPoint; end: KPoint }
  | { kind: 'draftCircle'; start: KPoint; end: KPoint }
  | { kind: 'zoneDraft'; zone: 'constraint' | 'pointTowards'; t0: number; t1: number }
  | { kind: 'measure' };

interface Drag {
  d: DragKind;
  pointerId: number;
  gesture: string;
  key: HistoryKey | null;
  edited: boolean;
  startX: number;
  startY: number;
  moved: boolean;
}

const HELP =
  'Drag waypoints, control handles, rotation knobs, markers, zone ends, and no-go area corners to edit them. ' +
  'Double-click the field to add a waypoint at the end, or double-click the path to insert one. ' +
  `Hold Shift to snap, and ${IS_MAC ? 'Option' : 'Alt'} to move one control handle on its own. ` +
  'Arrow keys move the selection by half an inch (Shift: one tile); left and right move items along the path, up and down turn rotation targets. ' +
  `Press the bracket keys to step through the items, Delete to remove the selection, Escape to cancel, and Ctrl+Z or ${redoKeys()} to undo or redo.`;
export const FIELD_EDITOR_HELP = HELP;

const TOOL_HINT: Partial<Record<AutoBuilderState['tool'], string>> = {
  addWaypoint: 'Click the field to add a waypoint at the end',
  rotationTarget: 'Click the path to add a rotation target',
  eventMarker: 'Click the path to add an event marker',
  constraintZone: 'Drag along the path to add a constraint zone',
  pointTowards: 'Drag along the path to add a point-towards zone',
  keepOutRect: 'Drag to draw a rectangular no-go area',
  keepOutCircle: 'Drag from the center to draw a round no-go area',
  keepOutPolygon: 'Click to add corners; click the first corner or press Enter to finish',
  measure: 'Drag to measure a distance',
};

/** A number with d decimals, or a dash when it is not finite (canvas text and the field's accessible summary). */
export const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');

/**
 * Weight of a line drawn AFTER the first flush (the open path, the routes of an auto, robots) for the labels placed
 * there.  Those labels are chips, so a line drawn before them (a tile line, a zone outline) stays under the chip, but a
 * line drawn later runs over the text.  Crossing one costs 4 (with the default line cost of 0.5): more than a field
 * chip may cost (3), so a field chip moves or, with no free spot, is left out rather than drawn under the path; a no-go
 * area's name takes any free spot in its area first.
 */
const OVER_WT = 8;

/**
 * Spots for a no-go area's name: on its anchor first (anchorCands), then anywhere inside a big enough area, nearest the
 * anchor first, so a name can leave a spot that a route or a path runs over.
 */
function keepOutCands(placer: Placer, ax: number, ay: number, w: number, h: number, area: BoxRect): [number, number][] {
  const out = anchorCands(ax, ay, w, h, placer);
  if (area.w < w + 8 || area.h < h + 8) return out;
  const extra: [number, number, number][] = [];
  const nx = Math.max(1, Math.min(8, Math.floor(area.w / 24)));
  const ny = Math.max(1, Math.min(8, Math.floor(area.h / 18)));
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++) {
      const x = area.x + 4 + ((area.w - w - 8) * i) / nx;
      const y = area.y + 4 + ((area.h - h - 8) * j) / ny;
      extra.push([x, y, Math.hypot(x + w / 2 - ax, y + h / 2 - ay)]);
    }
  extra.sort((a, b) => a[2] - b[2]);
  let n = out.length;
  for (const [x, y] of extra) n = putCand(out, n, x, y);
  out.length = n;
  return out;
}

/**
 * A chip's text rectangle grown by 1 px on each side: a line that only grazes the glyphs still counts as crossing
 * them (the audit measures the ink, which can start a pixel before the advance box).
 */
const inkMargin = (r: BoxRect): BoxRect => ({ x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 });

/**
 * Where a rotation knob sits for a robot at field point (x, y) turned rotRad, whose center is (cx, cy) on screen: beyond
 * the front edge, at least 26 px from the center.
 */
function knobPoint(scr: ToScreen, robot: KRobotConfig, cx: number, cy: number, rotRad: number, x: number, y: number): [number, number] {
  const reach = Math.max(robot.lengthIn, robot.widthIn) / 2 + robot.bumperIn + 5;
  const [ex, ey] = scr(x + Math.cos(rotRad) * reach, y + Math.sin(rotRad) * reach);
  const L = Math.hypot(ex - cx, ey - cy);
  const want = Math.max(26, L);
  return L < 1e-6 ? [cx + want, cy] : [cx + ((ex - cx) / L) * want, cy + ((ey - cy) / L) * want];
}

/** The route steps drawRoute draws a robot footprint for. */
const ROUTE_FOOTPRINT_KINDS = new Set(['start', 'intake', 'score', 'park', 'end']);

// ------------------------------------------------------------------------------------------------ controller

export class FieldEditorController {
  private w = 0;
  private h = 0;
  private raf = 0;
  private inFrame = false;
  private scene: HitScene = emptyScene();
  /**
   * The label layout of the frame, kept and reset each frame like the Field widget's: the field's tile labels and
   * preset text (LOAD, HIVE) become placed chips that keep off the tile numbers, the marks, the lines, the no-go areas,
   * and the open path, and the route labels keep off those chips.  Deferred: see draw() for the flushes.
   */
  private readonly placer = new Placer(1, 1, { deferred: true });
  private model: Model | null = null;
  private hover: HitItem | null = null;
  private hoverPt: { x: number; y: number } | null = null;
  private drag: Drag | null = null;
  private pending: { x: number; y: number; shift: boolean; alt: boolean } | null = null;
  private guides: { a: KPoint; b: KPoint; frame: 'path' | 'project' }[] = [];
  private seamLines: { frame: 'path' | 'project'; axis: 'x' | 'y'; value: number }[] = [];
  private dragReadout: string | null = null;
  private polygon: KPoint[] | null = null;
  private measure: { a: KPoint; b: KPoint } | null = null;
  private lastDown = { time: 0, x: 0, y: 0 };
  private lastHistoryKey: HistoryKey | null = null;
  private nudgeGesture = { id: '', at: 0 };
  private touch = false;
  private unsub: (() => void)[] = [];
  private ro: ResizeObserver | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly wrap: HTMLElement,
    private readonly live: HTMLElement | null,
  ) {
    const c = canvas;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointercancel', this.onCancel);
    c.addEventListener('pointerleave', this.onLeave);
    c.addEventListener('contextmenu', this.onContext);
    c.addEventListener('keydown', this.onKey);
    c.addEventListener('lostpointercapture', this.onLostCapture);
    window.addEventListener('resize', this.schedule);
    this.ro = new ResizeObserver(() => this.measureSize());
    this.ro.observe(wrap);
    this.measureSize();
    this.unsub.push(
      useAutoBuilder.subscribe((s, prev) => {
        if (s.tool !== prev.tool) {
          if (prev.tool === 'keepOutPolygon') this.polygon = null;
          if (prev.tool === 'measure') this.measure = null;
        }
        if (s.active !== prev.active) {
          this.hover = null;
          this.drag = null;
        }
        this.schedule();
      }),
    );
    this.unsub.push(
      useRobot.subscribe((s, prev) => {
        if (s.values === prev.values && s.status === prev.status && s.topics === prev.topics) return;
        const keys = [AUTO_TOPICS.pose, AUTO_TOPICS.target, AUTO_TOPICS.status, AUTO_TOPICS.name, AUTO_TOPICS.path, AUTO_TOPICS.trajectory, PATHFIND_TOPICS.status, PATHFIND_TOPICS.goal, PATHFIND_TOPICS.run];
        if (s.status !== prev.status || keys.some((k) => s.values[k] !== prev.values[k])) this.schedule();
      }),
    );
  }

  destroy() {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onCancel);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('contextmenu', this.onContext);
    c.removeEventListener('keydown', this.onKey);
    c.removeEventListener('lostpointercapture', this.onLostCapture);
    window.removeEventListener('resize', this.schedule);
    this.ro?.disconnect();
    this.unsub.forEach((u) => u());
    cancelAnimationFrame(this.raf);
  }

  private measureSize() {
    const r = this.wrap.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width));
    const h = Math.max(1, Math.floor(r.height));
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
    }
    this.schedule();
  }

  /** Requests one frame (no-op while a frame is pending or being drawn). */
  schedule = () => {
    if (this.raf || this.inFrame) return;
    this.raf = requestAnimationFrame(this.frame);
  };

  private frame = () => {
    this.raf = 0;
    this.inFrame = true;
    try {
      if (this.pending && this.drag) this.applyDrag();
      this.draw();
    } finally {
      this.inFrame = false;
    }
  };

  /** Draws now when a frame is pending (event handlers need the current hit scene). */
  private flush() {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.frame();
    } else if (!this.model) this.frame();
  }

  announce(text: string) {
    if (!this.live) return;
    // re-set so a repeated message is spoken again
    this.live.textContent = '';
    const el = this.live;
    window.setTimeout(() => {
      el.textContent = text;
    }, 30);
  }

  // ---------------------------------------------------------------------------------------------- model

  private buildModel(): Model {
    const s = useAutoBuilder.getState();
    const project = s.project;
    const S = project.fieldSizeIn;
    const tiles = Math.max(1, Math.round(project.fieldTiles || 6));
    const alliance: AllianceColor = s.view.alliance ?? project.defaultAlliance;
    const flipping = flipsFor(project, alliance);
    // The tile letters and numbers go in a band outside the field (as on the Field widget), so they never sit under
    // the field's own labels, the path, or a legend.
    const view = makeView(this.w, this.h, S, s.view.rot, s.view.mirror, 14, FIELD_TILE_BAND);
    const pscr: ToScreen = (x, y) => {
      const p = toPedro(project.frame, S, x, y);
      return toScreen(view, p.x, p.y);
    };
    const pinv = (sx: number, sy: number): KPoint => {
      const [x, y] = toField(view, sx, sy);
      return fromPedro(project.frame, S, x, y);
    };
    let pm: PathModel | null = null;
    let am: AutoModel | null = null;
    const e = activeEntry(s);
    if (e && e.kind === 'path') {
      const doc = e.doc as KPath;
      const disp = displayPath(doc, project, flipping);
      const tr = pathTrajectory(doc, project, alliance);
      const caps = physicalCaps(project);
      const frame = doc.frame;
      const scr: ToScreen = (x, y) => {
        const p = toPedro(frame, S, x, y);
        return toScreen(view, p.x, p.y);
      };
      const inv = (sx: number, sy: number): KPoint => {
        const [x, y] = toField(view, sx, sy);
        return fromPedro(frame, S, x, y);
      };
      let issues: CollisionIssue[] = [];
      try {
        issues = pathIssues(doc, project).filter((i) => i.alliance === alliance);
      } catch {
        issues = [];
      }
      pm = {
        name: e.name,
        doc,
        disp,
        dflip: { flip: flipping ? project.allianceFlip : null, frame, S },
        traj: tr.traj,
        trajError: tr.error,
        curve: curveOf(disp),
        issues,
        vPhys: Number.isFinite(caps.vPhys) && caps.vPhys > 0 ? caps.vPhys : 60,
        holonomic: doc.holonomic ?? project.holonomic,
        scr,
        inv,
      };
    } else if (e && e.kind === 'auto') {
      const doc = e.doc as KAuto;
      am = { name: e.name, doc, tl: autoTimeline(doc, allPaths(s), project, alliance) };
    }
    return { s, project, S, tiles, alliance, flipping, view, pscr, pinv, pm, am };
  }

  // ---------------------------------------------------------------------------------------------- drawing

  private draw() {
    const ctx = prepCanvas(this.canvas, this.w, this.h);
    if (!ctx) return;
    const m = this.buildModel();
    this.model = m;
    const scene = emptyScene();
    const P = palette();
    const C = editorColors(P);
    ctx.clearRect(0, 0, this.w, this.h);
    const { view: v, project, s } = m;
    // One deferred placer per frame.  The field layers (tile labels in their band, the preset's shapes, the no-go
    // areas, and the open path's line) register what they draw and queue their labels; the FIRST flush places the
    // field chips there, under the path, its anchors and handles, and the drafts, which the user must always be able
    // to grab.  The route of an open auto flushes AGAIN right after drawRoute, so its labels keep off the field chips
    // (the placer keeps its obstacles until the next reset).  A last flush places anything the HUD queued.
    const placer = this.placer.reset(this.w, this.h);
    // The HUD notes draw last, over everything: every label (the tile labels in their band too) keeps out from
    // under them, and a tile label with no other spot is left out rather than cut by the notes' edge.
    const notesBox = notesLayout(ctx, this.hudNotes(m, C), 8, 8, this.w - 16)?.box;
    if (notesBox) placer.box(notesBox, 2);
    // The speed legend draws with the HUD too: the field chips (the other paths' names) keep off it.
    const legend = this.speedLegendAt(m);
    if (legend) placer.box(speedLegendBox(ctx, legend.x, legend.y, legend.vMax, 'br', legend.compact), 2);
    drawField(ctx, v, m.tiles, P, project.frame, placer);
    const preset = fieldPreset(project.fieldPreset);
    const fieldPx = m.S * v.scale;
    if (preset && Math.abs(preset.size - m.S) < 0.5) {
      ctx.save();
      // the shapes at 0.85; the text becomes placed chips, drawn at the first flush
      ctx.globalAlpha = 0.85;
      const rw = project.robot.widthIn + 2 * project.robot.bumperIn;
      const rl = project.robot.lengthIn + 2 * project.robot.bumperIn;
      for (const op of preset.ops) if (fieldPx >= 380 || op.op !== 'text') drawOp(ctx, v, op, 'pedro', rw, rl, { P, read: cssVar }, placer, 30);
      ctx.restore();
    }

    const colliding = m.pm ? collidingObstacleIds(m.pm.issues) : new Set<string>();
    if (s.view.showKeepOuts) this.drawKeepOuts(ctx, m, C, scene, colliding, placer);
    // the other paths of the folder are context, drawn with the field: their names are chips of the first flush
    if (m.pm) this.drawOtherPaths(ctx, m, m.pm, C, placer);

    this.registerEditLayers(m, placer);
    placer.flush(); // first flush: the field chips, under every editing layer

    if (s.view.showKeepOuts) this.drawKeepOutHandles(ctx, m, C, scene);
    if (m.pm) this.drawPath(ctx, m, m.pm, C, scene, placer);
    else if (m.am) this.drawAuto(ctx, m, m.am, C, scene, placer);

    this.drawDrafts(ctx, m, C);
    this.drawLive(ctx, m, C);
    this.drawHud(ctx, m, C, scene, placer);
    placer.flush(); // last flush: the open path's marker names, and anything still queued
    this.scene = scene;
    this.updateCursor();
  }

  private keepOutEditing(m: Model): boolean {
    const s = m.s;
    return s.selection.kind === 'keepOut' || s.tool.startsWith('keepOut') || !s.active;
  }

  /**
   * Registers the editing layers that draw after the first flush (the open path, or each path of the open auto, and
   * their anchors), so the field chips keep off them: a chip under the line the user edits hides where it runs.
   */
  private registerEditLayers(m: Model, placer: Placer) {
    const pm = m.pm;
    const s = m.s;
    if (pm) {
      const pts: number[] = [];
      for (const p of pm.curve) pts.push(...pm.scr(p.x, p.y));
      placer.path(pts, false, OVER_WT);
      // soft: a chip may still sit near an anchor when nothing else fits (dropping LOAD while dragging would flicker)
      const n = pm.disp.waypoints.length;
      pm.disp.waypoints.forEach((wp, i) => {
        const [ax, ay] = pm.scr(wp.anchor.x, wp.anchor.y);
        placer.soft(ax, ay, 10, 2);
        // the control lines and handles (drawn over the chips; the handles must stay easy to grab)
        for (const c of [i > 0 ? wp.prevControl : null, i < n - 1 ? wp.nextControl : null]) {
          if (!c) continue;
          const [cx, cy] = pm.scr(c.x, c.y);
          placer.line(ax, ay, cx, cy, OVER_WT);
          placer.block(cx, cy, 7);
        }
      });
      for (const [x0, y0, x1, y1] of this.rotationTicks(m, pm)) placer.line(x0, y0, x1, y1, OVER_WT);
      // event marker pins (their heads sit above the path)
      for (const mk of pm.disp.eventMarkers) {
        const p = pointOnPath(pm.disp, mk.t);
        const [x, y] = pm.scr(p.x, p.y);
        placer.block(x, y - 9, 8);
      }
      for (const [x, y] of this.collisionBadges(pm)) placer.block(x, y, 9);
      // the robots drawPath draws: at the preview time, the start and end ghosts, and the rotation targets
      const traj = pm.traj;
      if (traj && s.view.showRobot) {
        const st = sampleAt(traj, Math.max(0, Math.min(traj.totalTimeS, s.preview.timeS)));
        this.registerFootprint(placer, this.footprintScreen(pm.scr, st.x, st.y, st.rotationDeg, m.project.robot));
      }
      // a rotation knob: its stem from the robot center and the knob (drawn over the chips, so it stays easy to grab)
      const knob = (x: number, y: number, rotDeg: number) => {
        const [cx, cy] = pm.scr(x, y);
        const [kx, ky] = knobPoint(pm.scr, m.project.robot, cx, cy, (rotDeg * Math.PI) / 180, x, y);
        placer.line(cx, cy, kx, ky, OVER_WT);
        placer.block(kx, ky, 8);
      };
      for (const [, i, rot] of this.endGhosts(pm)) {
        const a = pm.disp.waypoints[i].anchor;
        this.registerFootprint(placer, this.footprintScreen(pm.scr, a.x, a.y, rot, m.project.robot));
        if (pm.holonomic) knob(a.x, a.y, rot);
      }
      if (pm.holonomic)
        for (const rt of pm.disp.rotationTargets) {
          const p = pointOnPath(pm.disp, rt.t);
          this.registerFootprint(placer, this.footprintScreen(pm.scr, p.x, p.y, rt.rotationDeg, m.project.robot));
          knob(p.x, p.y, rt.rotationDeg);
        }
      return;
    }
    const am = m.am;
    if (!am) return;
    // the robot at the preview time (drawn after the route)
    if (s.view.showRobot) {
      const pose = poseAtTime(am.tl, s.preview.timeS);
      if (pose) this.registerFootprint(placer, this.footprintScreen(m.pscr, pose.x, pose.y, pose.rotationDeg, m.project.robot));
    }
    // the route's footprints (start, intake, score, park, end): drawRoute registers them only as it draws them
    const pv = this.routePlan(m, am);
    if (pv) {
      const frame = asFieldFrame(m.project.frame) ?? 'pedro';
      const r = m.project.robot;
      const hl = (r.lengthIn + 2 * r.bumperIn) / 2;
      const hw = (r.widthIn + 2 * r.bumperIn) / 2;
      const poses = pv.steps.filter((st) => st.pose && ROUTE_FOOTPRINT_KINDS.has(st.kind)).map((st) => st.pose!);
      if (!pv.hasExplicitEnd && pv.endPose) poses.push(pv.endPose);
      for (const pose of poses) {
        const [px, py] = fromFrame(frame, m.S, pose[0], pose[1]);
        const h = frameHeadingToPedro(frame, pose[2] ?? 0);
        const c = Math.cos(h);
        const sn = Math.sin(h);
        const pts: number[] = [];
        for (const [fx, ly] of [
          [hl, hw],
          [hl, -hw],
          [-hl, -hw],
          [-hl, hw],
        ])
          pts.push(...toScreen(m.view, px + fx * c - ly * sn, py + fx * sn + ly * c));
        const [cx, cy] = toScreen(m.view, px, py);
        this.registerFootprint(placer, { pts, cx, cy });
      }
      // the route's markers (the start mark, the park flag, and the end flag): drawRoute blocks them only as it draws
      // them, after the first flush, so the field chips (LOAD, HIVE) keep off the same circles here
      const fs = m.S * m.view.scale < 220 ? 12 : 16;
      const robotR = (Math.hypot(pv.robot?.w ?? 2 * hw, pv.robot?.l ?? 2 * hl) / 2) * m.view.scale;
      const markerAt = (pose: readonly number[], dx: number, r: number, error?: boolean) => {
        const [sx, sy] = toScreen(m.view, ...fromFrame(frame, m.S, pose[0], pose[1]));
        if (dx === 0) placer.block(sx, sy, error ? r + 5 : r);
        else placer.block(sx + fs * dx, sy - fs * 0.5, error ? r + 5 : r);
      };
      for (const st of pv.steps) {
        if (!st.pose) continue;
        if (st.kind === 'start') markerAt(st.pose, 0, Math.min(robotR, 14), !!st.error);
        else if (st.kind === 'park') markerAt(st.pose, 0.3, fs * 0.62, !!st.error);
        else if (st.kind === 'end') markerAt(st.pose, 0.35, fs * 0.62, !!st.error);
      }
      if (!pv.hasExplicitEnd && pv.endPose) markerAt(pv.endPose, 0.35, fs * 0.62);
    }
    for (const d of am.tl.drives) {
      const st = d.traj.states;
      const pts: number[] = [];
      // every third state (and the last): enough for a polyline the labels keep off, cheap every frame
      for (let i = 0; i < st.length; i++) {
        if (i % 3 !== 0 && i !== st.length - 1) continue;
        const p = toPedro(d.traj.frame, m.S, st[i].x, st[i].y);
        pts.push(...toScreen(m.view, p.x, p.y));
      }
      placer.path(pts, false, OVER_WT);
    }
    const sp = am.doc.startingPose;
    if (sp) {
      const pose = m.flipping ? flipPose(m.project.allianceFlip, m.project.frame, m.S, sp) : sp;
      placer.soft(...m.pscr(pose.x, pose.y), 12, 2);
    }
  }

  /** The handles of the selected no-go area, in screen px. */
  private keepOutHandlePoints(m: Model): { k: KKeepOut; hnd: KeepOutHandle; x: number; y: number }[] {
    const sel = m.s.selection.kind === 'keepOut' ? m.s.selection : null;
    if (!sel) return [];
    const k = m.project.keepOut.find((x) => x.id === sel.id);
    if (!k) return [];
    const knobIn = 22 / m.view.scale;
    return keepOutHandles(k.shape, knobIn).map((hnd) => {
      const [x, y] = m.pscr(hnd.x, hnd.y);
      return { k, hnd, x, y };
    });
  }

  private drawKeepOuts(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene, colliding: Set<string>, placer: Placer) {
    const { project, s } = m;
    const editing = this.keepOutEditing(m);
    const sel = s.selection.kind === 'keepOut' ? s.selection : null;
    const labels: { k: KKeepOut; x: number; y: number; active: boolean; area: BoxRect }[] = [];
    for (const k of project.keepOut) {
      const active = k.enabled && (k.alliance === 'both' || k.alliance === m.alliance);
      const isSel = sel?.id === k.id;
      const hovered = this.hover?.kind === 'keepOut' && this.hover.id === k.id;
      let poly: [number, number][] = [];
      let circle: { x: number; y: number; r: number } | null = null;
      if (k.shape.type === 'circle') {
        const [cx, cy] = m.pscr(k.shape.cx, k.shape.cy);
        circle = { x: cx, y: cy, r: k.shape.r * m.view.scale };
      } else {
        poly = (shapePolygon(k.shape) ?? []).map((p) => m.pscr(p.x, p.y));
      }
      const color = active ? C.keepOut : C.muted;
      const outline = () => {
        ctx.beginPath();
        if (circle) ctx.arc(circle.x, circle.y, Math.max(1, circle.r), 0, Math.PI * 2);
        else pathOf(ctx, poly, true);
      };
      ctx.save();
      // margin band (the clearance the robot must keep)
      if (k.marginIn > 0 && active) {
        outline();
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2 * k.marginIn * m.view.scale;
        ctx.strokeStyle = withAlpha(color, 0.14);
        ctx.stroke();
      }
      outline();
      ctx.fillStyle = withAlpha(color, active ? 0.1 : 0.04);
      ctx.fill();
      if (active) {
        ctx.fillStyle = hatch(ctx, color, 0.55);
        ctx.fill();
      }
      ctx.lineWidth = isSel ? 3 : 2;
      ctx.strokeStyle = color;
      if (!active) ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (hovered && !isSel) {
        ctx.lineWidth = 6;
        ctx.strokeStyle = withAlpha(C.accent, 0.35);
        outline();
        ctx.stroke();
      }
      ctx.restore();
      // the field chips keep off the outline (a circle is an area they should rather not cover)
      if (circle) placer.soft(circle.x, circle.y, circle.r, 2);
      else placer.path(poly.flat(), true, 0.6);
      // label position: the centroid of the screen shape
      let lx: number;
      let ly: number;
      if (circle) {
        lx = circle.x;
        ly = circle.y;
      } else {
        lx = poly.reduce((a, p) => a + p[0], 0) / Math.max(1, poly.length);
        ly = poly.reduce((a, p) => a + p[1], 0) / Math.max(1, poly.length);
      }
      // small shapes: the name goes above them; the selected one: above its center handle
      const ys = circle ? [circle.y - circle.r, circle.y + circle.r] : poly.map((p) => p[1]);
      const xs = circle ? [circle.x - circle.r, circle.x + circle.r] : poly.map((p) => p[0]);
      const bw = Math.max(...xs) - Math.min(...xs);
      const bh = Math.max(...ys) - Math.min(...ys);
      ctx.save();
      ctx.font = uiFont(11, 700);
      const nameW = ctx.measureText(k.name).width;
      ctx.restore();
      if (bh < 44 || bw < nameW + 12) ly = Math.min(...ys) - 11;
      else if (isSel) ly -= 18;
      labels.push({ k, x: lx, y: ly, active, area: { x: Math.min(...xs), y: Math.min(...ys), w: bw, h: bh } });
      const flatPoly = poly.flat();
      scene.bodies.push(
        editing
          ? { item: { kind: 'keepOut', id: k.id }, priority: PRIORITY.keepOutBody, poly: circle ? undefined : flatPoly, circle: circle ?? undefined }
          : { item: { kind: 'keepOut', id: k.id }, priority: PRIORITY.keepOutOutline, poly: circle ? undefined : flatPoly, circle: circle ?? undefined, outline: HIT_PX.outline },
      );
    }
    // Names on chips, placed at the first flush with the field's own labels (name; scope words so meaning never
    // depends on color).  The chip hides the tile lines and zone outlines under it; the placer keeps the names off
    // each other, off the field chips, and off the path and robots drawn later.  Areas often share a center line (a
    // structure inside a field half): the selected area and the ones that apply are placed first, so the off ones
    // move.  A name with no clear spot (a small field, or a path across the whole area) is left out rather than drawn
    // over another label or under the path; the area's own outline is still its hit target.  The selected area's name
    // always shows.
    const font = uiFont(LABEL_MIN_PX, 700);
    const panel = C.P.panel;
    for (const L of labels) {
      const { k } = L;
      const tags: string[] = [];
      if (!k.enabled) tags.push('off');
      else if (k.alliance !== 'both') tags.push(`${k.alliance} only`);
      if (k.autoOnly) tags.push('AUTO');
      const text = fitText(ctx, tags.length ? `${k.name} · ${tags.join(', ')}` : k.name, 180, font);
      const chip = chipBox(ctx, font, text, 4, 1);
      const badge = colliding.has(k.id) ? 20 : 0; // the "!" badge right of the chip
      const tone = L.active ? C.keepOut : C.muted;
      placer.label({
        prio: k.id === sel?.id ? 38 : L.active ? 34 : 32,
        w: chip.w + badge,
        h: chip.h,
        text: inkMargin(chip.text),
        em: LABEL_MIN_PX,
        group: 'ab:keepOut',
        cands: keepOutCands(placer, L.x + badge / 2, L.y, chip.w + badge, chip.h, L.area),
        // Far spots in the area are fine, but never one the path, a route, or a robot outline drawn later runs over
        // (one such line costs 16): with no such spot the name is left out.
        lineCost: 2,
        softCost: 4,
        maxCost: 12,
        keep: k.id === sel?.id,
        draw: (box) => {
          const chipRect = { x: box.x, y: box.y, w: chip.w, h: chip.h };
          drawChipText(ctx, text, chipRect, { font, color: readableInk(tone, panel, C.P.text), bg: panel, border: withAlpha(tone, 0.6), padX: 4, padY: 1, radius: 4, src: 'ab:keepOut' });
          if (badge) alertBadge(ctx, box.x + chip.w + 10, box.y + chip.h / 2, C);
        },
        placed: (box) => {
          const body = scene.bodies.find((b) => b.item.kind === 'keepOut' && b.item.id === k.id);
          if (body && box) body.box = { x: box.x, y: box.y, w: chip.w, h: chip.h };
        },
      });
    }
    // the handles of the selected area draw after the first flush (drawKeepOutHandles), over the field chips; the
    // chips keep off them
    for (const p of this.keepOutHandlePoints(m)) placer.block(p.x, p.y, p.hnd.kind === 'rotate' ? 10 : 7);
  }

  /** The handles of the selected no-go area: drawn over the field chips, so they can always be grabbed. */
  private drawKeepOutHandles(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene) {
    const sel = m.s.selection.kind === 'keepOut' ? m.s.selection : null;
    if (!sel) return;
    for (const { k, hnd, x, y } of this.keepOutHandlePoints(m)) {
      const item: HitItem = { kind: 'keepOutHandle', id: k.id, handle: hnd };
      const hovered = sameItem(this.hover, item);
      ctx.save();
      if (hovered) hoverHalo(ctx, x, y, 11, C);
      if (hnd.kind === 'rotate') {
        const c = k.shape.type === 'rect' ? m.pscr(k.shape.cx, k.shape.cy) : [x, y];
        drawKnob(ctx, c[0], c[1], x, y, C.keepOut, { selected: false, hovered: false }, C);
      } else {
        const isV = hnd.kind === 'vertex' && sel.vertex === hnd.index;
        ctx.fillStyle = isV ? C.keepOut : C.P.panel;
        ctx.strokeStyle = C.keepOut;
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (hnd.kind === 'center') ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        else ctx.rect(x - 4.5, y - 4.5, 9, 9);
        ctx.fill();
        ctx.stroke();
        if (isV) ring(ctx, x, y, 9, C.ink, 1.5);
      }
      ctx.restore();
      scene.points.push({ item, x, y, r: HIT_PX.vertex, priority: PRIORITY.keepOutHandle });
    }
  }

  private drawOtherPaths(ctx: CanvasRenderingContext2D, m: Model, pm: PathModel, C: EditorColors, placer: Placer) {
    const s = m.s;
    if (!s.view.showOtherPaths) return;
    const folder = pm.doc.folder ?? null;
    for (const f of Object.values(s.files)) {
      if (f.kind !== 'path' || f.name === pm.name) continue;
      const p = f.doc as KPath;
      if ((p.folder ?? null) !== folder) continue;
      const disp = displayPath(p, m.project, m.flipping);
      const pts = curveOf(disp).map((q) => {
        const a = toPedro(disp.frame, m.S, q.x, q.y);
        return toScreen(m.view, a.x, a.y);
      });
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = C.muted;
      ctx.lineWidth = 2;
      ctx.setLineDash([2, 4]);
      ctx.lineCap = 'round';
      pathOf(ctx, pts);
      ctx.stroke();
      ctx.restore();
      if (pts.length < 2) continue;
      // labels would rather not cover the faint line, but may (it is context, not something to grab)
      placer.path(pts.flat(), false, 0.3);
      // The name next to the middle of the curve (path ends sit on zones and starting spots that have labels of their
      // own), else next to a third of the way along: a chip, so a line under it stays under it.  Dropped when the
      // field is too crowded: the name is in the file list, and the curve is only context.
      const font = uiFont(LABEL_MIN_PX, 600);
      const text = fitText(ctx, p.name, 120, font);
      const chip = chipBox(ctx, font, text, 4, 1);
      const cands = placer.list();
      let n = 0;
      for (const f of [0.5, 0.35, 0.65]) {
        const [x, y] = pts[Math.min(pts.length - 1, Math.floor(pts.length * f))];
        n = aroundInto(cands, n, x, y, 4, chip.w, chip.h, 3);
      }
      cands.length = n;
      placer.label({
        prio: 20,
        w: chip.w,
        h: chip.h,
        text: inkMargin(chip.text),
        em: LABEL_MIN_PX,
        group: 'ab:otherPath',
        cands,
        maxCost: 3,
        draw: (box) => drawChipText(ctx, text, box, { font, color: C.muted, bg: C.P.panel, border: withAlpha(C.muted, 0.45), padX: 4, padY: 1, radius: 4, src: 'ab:otherPath' }),
      });
    }
  }

  /** Outline (screen px, flat) and center of a robot footprint at a pose of the path or project frame. */
  private footprintScreen(scr: ToScreen, x: number, y: number, rotationDeg: number, robot = this.model?.project.robot): { pts: number[]; cx: number; cy: number } | null {
    if (!robot) return null;
    const pts: number[] = [];
    for (const p of footprintCorners(robot, x, y, rotationDeg)) pts.push(...scr(p.x, p.y));
    const [cx, cy] = scr(x, y);
    return { pts, cx, cy };
  }

  /** Registers a robot footprint drawn after the first flush: labels keep off its outline and would rather not cover it. */
  private registerFootprint(placer: Placer, fp: { pts: number[]; cx: number; cy: number } | null) {
    if (!fp) return;
    placer.path(fp.pts, true, OVER_WT);
    let r = 0;
    for (let i = 0; i + 1 < fp.pts.length; i += 2) r = Math.max(r, Math.hypot(fp.pts[i] - fp.cx, fp.pts[i + 1] - fp.cy));
    placer.soft(fp.cx, fp.cy, r, 1);
  }

  /** The rotation ticks of the open path (holonomic, trajectory shown): the robot's facing every ~16 in, 9 px long. */
  private rotationTicks(m: Model, pm: PathModel): [number, number, number, number][] {
    const traj = pm.traj;
    const out: [number, number, number, number][] = [];
    if (!traj || !pm.holonomic || !m.s.view.showTrajectory || traj.lengthIn <= 1) return out;
    const step = 16;
    for (let d = step; d < traj.lengthIn - step / 2; d += step) {
      const st = sampleAt(traj, timeAtDistanceSafe(traj, d));
      const [x0, y0] = pm.scr(st.x, st.y);
      const r = (st.rotationDeg * Math.PI) / 180;
      const [x1, y1] = pm.scr(st.x + Math.cos(r) * 4, st.y + Math.sin(r) * 4);
      const L = Math.hypot(x1 - x0, y1 - y0) || 1;
      out.push([x0, y0, x0 + ((x1 - x0) / L) * 9, y0 + ((y1 - y0) / L) * 9]);
    }
    return out;
  }

  /** Centers of the "!" badges of the open path's colliding stretches: 16 px left of travel, at the middle of each. */
  private collisionBadges(pm: PathModel): [number, number][] {
    return collisionStretches(pm.issues).map((st) => {
      const mid = pointOnPath(pm.disp, (st.tStart + st.tEnd) / 2);
      const [x, y] = pm.scr(mid.x, mid.y);
      const a = (mid.headingDeg * Math.PI) / 180;
      const [qx, qy] = pm.scr(mid.x + Math.cos(a), mid.y + Math.sin(a));
      const L = Math.hypot(qx - x, qy - y) || 1;
      return [x + (-(qy - y) / L) * 16, y + ((qx - x) / L) * 16];
    });
  }

  /** The start and end robot ghosts of the open path: which, waypoint index, rotation (deg). */
  private endGhosts(pm: PathModel): ['start' | 'end', number, number][] {
    const n = pm.disp.waypoints.length;
    if (n < 2) return [];
    return [
      ['start', 0, pm.holonomic ? pm.disp.idealStartingState.rotationDeg : this.travelRotation(pm, 0)],
      ['end', n - 1, pm.holonomic ? pm.disp.goalEndState.rotationDeg : this.travelRotation(pm, n - 1)],
    ];
  }

  private drawPath(ctx: CanvasRenderingContext2D, m: Model, pm: PathModel, C: EditorColors, scene: HitScene, placer: Placer) {
    const { s, project } = m;
    const sel = s.selection;
    const disp = pm.disp;
    const n = disp.waypoints.length;
    const scr = pm.scr;
    const hov = this.hover;
    const isHov = (it: HitItem) => sameItem(hov, it);
    const curveScr = pm.curve.map((p) => ({ ...p, sx: 0, sy: 0 }));
    for (const p of curveScr) [p.sx, p.sy] = scr(p.x, p.y);
    const scrPts = curveScr.map((p) => [p.sx, p.sy] as [number, number]);
    const rangeScr = (t0: number, t1: number) => curveRange(pm.curve, t0, t1).map((p) => scr(p.x, p.y));
    const posAt = (t: number) => pointOnPath(disp, t);

    // zones under everything else of the path
    disp.constraintZones.forEach((z) => drawStretch(ctx, rangeScr(z.minT, z.maxT), C.zone, 16, 0.3));
    disp.pointTowardsZones.forEach((z) => drawStretch(ctx, rangeScr(z.minT, z.maxT), C.aim, 16, 0.28, [2, 6]));

    // trajectory colored by speed
    const traj = pm.traj;
    if (traj && s.view.showTrajectory) {
      const pts = traj.states.map((st) => scr(st.x, st.y));
      drawSpeedBand(ctx, pts, traj.states.map((st) => st.velIn), pm.vPhys, 7);
    }
    // the Bezier curve
    ctx.save();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = traj && s.view.showTrajectory ? 1.5 : 2;
    ctx.lineJoin = 'round';
    pathOf(ctx, scrPts);
    ctx.stroke();
    ctx.restore();
    scene.curves.push({ pts: curveScr.map((p) => ({ x: p.sx, y: p.sy, t: p.t })), r: HIT_PX.curve, priority: PRIORITY.curve, make: (t) => ({ kind: 'curve', t }) });

    // rotation ticks: the robot's facing every ~16 in (holonomic only)
    const ticks = this.rotationTicks(m, pm);
    if (ticks.length) {
      ctx.save();
      ctx.strokeStyle = withAlpha(C.ink, 0.55);
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      for (const [x0, y0, x1, y1] of ticks) {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      ctx.restore();
    }

    // colliding stretches (the alliance on screen): dashed warn overlay + "!" badge
    for (const st of collisionStretches(pm.issues)) {
      const pts = rangeScr(st.tStart, st.tEnd);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = 7;
      pathOf(ctx, pts);
      ctx.stroke();
      ctx.strokeStyle = C.warn;
      ctx.lineWidth = 4;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.restore();
    }
    for (const [x, y] of this.collisionBadges(pm)) alertBadge(ctx, x, y, C);

    const robot = project.robot;

    // robot at the preview time (under the handles, so they stay visible and grabbable)
    if (traj && s.view.showRobot) {
      const st = sampleAt(traj, Math.max(0, Math.min(traj.totalTimeS, s.preview.timeS)));
      drawFootprint(ctx, scr, robot, st.x, st.y, st.rotationDeg, { color: C.robot, mechanisms: true, labels: true, scale: m.view.scale }, C);
    }
    const knobDist = (cxs: number, cys: number, r: number, x: number, y: number) => knobPoint(scr, robot, cxs, cys, r, x, y);

    // start and end robot ghosts with rotation knobs (holonomic)
    if (n >= 2) {
      for (const [which, i, rot] of this.endGhosts(pm)) {
        const a = disp.waypoints[i].anchor;
        drawFootprint(ctx, scr, robot, a.x, a.y, rot, { color: which === 'start' ? C.P.go : C.ink, ghost: true, scale: m.view.scale, alpha: 0.9 }, C);
        if (pm.holonomic) {
          const [cx, cy] = scr(a.x, a.y);
          const [kx, ky] = knobDist(cx, cy, (rot * Math.PI) / 180, a.x, a.y);
          const item: HitItem = { kind: 'stateKnob', which };
          const selected = sel.kind === 'waypoint' && sel.index === i && sel.handle === 'anchor';
          drawKnob(ctx, cx, cy, kx, ky, which === 'start' ? C.P.go : C.ink, { selected: false, hovered: isHov(item) }, C);
          if (selected || isHov(item)) haloText(ctx, `${fmt(rot, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
          scene.points.push({ item, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.stateKnob });
        }
      }
    }

    // rotation targets: ghost robots on the path, a diamond to drag along, a knob to turn
    if (pm.holonomic) {
      disp.rotationTargets.forEach((rt, i) => {
        const p = posAt(rt.t);
        const selected = sel.kind === 'rotationTarget' && sel.index === i;
        drawFootprint(ctx, scr, robot, p.x, p.y, rt.rotationDeg, { color: C.rot, ghost: true, scale: m.view.scale, weight: selected ? 1.4 : 1 }, C);
        const [cx, cy] = scr(p.x, p.y);
        const [kx, ky] = knobDist(cx, cy, (rt.rotationDeg * Math.PI) / 180, p.x, p.y);
        const knob: HitItem = { kind: 'rotKnob', index: i };
        const pos: HitItem = { kind: 'rotTarget', index: i };
        drawKnob(ctx, cx, cy, kx, ky, C.rot, { selected, hovered: isHov(knob) }, C);
        drawDiamond(ctx, cx, cy, C.rot, { selected, hovered: isHov(pos) }, C);
        if (selected || isHov(knob) || isHov(pos)) haloText(ctx, `${fmt(rt.rotationDeg, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
        scene.points.push({ item: knob, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.rotKnob });
        scene.points.push({ item: pos, x: cx, y: cy, r: HIT_PX.marker, priority: PRIORITY.rotTarget });
      });
    } else if (disp.rotationTargets.length) {
      // non-holonomic: targets are ignored by the math (the validator warns); show them muted
      disp.rotationTargets.forEach((rt) => {
        const p = posAt(rt.t);
        const [cx, cy] = scr(p.x, p.y);
        ctx.save();
        ctx.globalAlpha = 0.5;
        drawDiamond(ctx, cx, cy, C.muted, { selected: false, hovered: false }, C);
        ctx.restore();
      });
    }

    // zone end handles and names
    const zoneHandles = (zone: 'constraint' | 'pointTowards', list: { name: string; minT: number; maxT: number }[], color: string) => {
      list.forEach((z, i) => {
        const selected = sel.kind === (zone === 'constraint' ? 'constraintZone' : 'pointTowardsZone') && sel.index === i;
        for (const end of ['min', 'max'] as const) {
          const t = end === 'min' ? z.minT : z.maxT;
          const p = posAt(t);
          const [x, y] = scr(p.x, p.y);
          const [qx, qy] = scr(p.x + Math.cos((p.headingDeg * Math.PI) / 180), p.y + Math.sin((p.headingDeg * Math.PI) / 180));
          const item: HitItem = { kind: 'zoneEnd', zone, index: i, end };
          drawZoneHandle(ctx, x, y, Math.atan2(qy - y, qx - x), color, { selected, hovered: isHov(item) }, C);
          scene.points.push({ item, x, y, r: HIT_PX.zoneEnd, priority: PRIORITY.zoneEnd });
        }
        const mid = posAt((z.minT + z.maxT) / 2);
        const [x, y] = scr(mid.x, mid.y);
        const [qx, qy] = scr(mid.x + Math.cos((mid.headingDeg * Math.PI) / 180), mid.y + Math.sin((mid.headingDeg * Math.PI) / 180));
        const L = Math.hypot(qx - x, qy - y) || 1;
        // perpendicular pointing down the screen: event marker pins point up, so the names do not collide
        let nx = (qy - y) / L;
        let ny = -(qx - x) / L;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        haloText(ctx, fitText(ctx, z.name, 140), x + nx * 20, y + ny * 20, color, C.halo, uiFont(10, 700));
      });
    };
    zoneHandles('constraint', disp.constraintZones, C.zone);
    zoneHandles('pointTowards', disp.pointTowardsZones, C.aim);

    // point-towards aim points (dashed line from the zone middle to the crosshair)
    disp.pointTowardsZones.forEach((z, i) => {
      const mid = posAt((z.minT + z.maxT) / 2);
      const [mx, my] = scr(mid.x, mid.y);
      const [x, y] = scr(z.x, z.y);
      ctx.save();
      ctx.strokeStyle = withAlpha(C.aim, 0.8);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
      const item: HitItem = { kind: 'aim', index: i };
      drawCrosshair(ctx, x, y, C.aim, { selected: sel.kind === 'pointTowardsZone' && sel.index === i, hovered: isHov(item) }, C);
      scene.points.push({ item, x, y, r: HIT_PX.marker + 2, priority: PRIORITY.aim });
    });

    // control lines and handles, then anchors
    const wsel = sel.kind === 'waypoint' ? sel : null;
    disp.waypoints.forEach((w, i) => {
      const [ax, ay] = scr(w.anchor.x, w.anchor.y);
      for (const which of ['prev', 'next'] as const) {
        if ((which === 'prev' && i === 0) || (which === 'next' && i === n - 1)) continue;
        const c = which === 'prev' ? w.prevControl : w.nextControl;
        if (!c) continue;
        const [x, y] = scr(c.x, c.y);
        const item: HitItem = { kind: 'control', index: i, which };
        drawControl(ctx, ax, ay, x, y, { selected: !!wsel && wsel.index === i && wsel.handle === which, hovered: isHov(item), dim: !!w.locked }, C);
        if (!w.locked) scene.points.push({ item, x, y, r: HIT_PX.control, priority: PRIORITY.control });
      }
    });
    disp.waypoints.forEach((w, i) => {
      const [x, y] = scr(w.anchor.x, w.anchor.y);
      const item: HitItem = { kind: 'anchor', index: i };
      drawAnchor(ctx, x, y, i + 1, { selected: !!wsel && wsel.index === i && wsel.handle === 'anchor', hovered: isHov(item), locked: !!w.locked, linked: !!w.linkedName, first: i === 0, last: i === n - 1 }, C);
      scene.points.push({ item, x, y, r: HIT_PX.anchor, priority: PRIORITY.anchor });
    });

    // event markers: pins (zoned ones also get an end pin and a thin bracket along the path)
    disp.eventMarkers.forEach((mk, i) => {
      const selected = sel.kind === 'eventMarker' && sel.index === i;
      if (typeof mk.endT === 'number') {
        const pts = rangeScr(mk.t, mk.endT);
        ctx.save();
        ctx.strokeStyle = C.marker;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        pathOf(ctx, pts);
        ctx.stroke();
        ctx.restore();
        const pe = posAt(mk.endT);
        const [ex, ey] = scr(pe.x, pe.y);
        const endItem: HitItem = { kind: 'marker', index: i, end: true };
        drawPin(ctx, ex, ey, C.marker, { selected, hovered: isHov(endItem), end: true }, C);
        scene.points.push({ item: endItem, x: ex, y: ey - 5, r: HIT_PX.marker, priority: PRIORITY.marker });
      }
      const p = posAt(mk.t);
      const [x, y] = scr(p.x, p.y);
      const item: HitItem = { kind: 'marker', index: i, end: false };
      drawPin(ctx, x, y, C.marker, { selected, hovered: isHov(item) }, C);
      scene.points.push({ item, x, y: y - 9, r: HIT_PX.marker, priority: PRIORITY.marker });
      if (!mk.name) return;
      // the name, beside the pin and off the path (a chip, so a line it cannot avoid stays under it)
      const font = uiFont(LABEL_MIN_PX, 600);
      const text = fitText(ctx, mk.name, 140, font);
      const chip = chipBox(ctx, font, text, 4, 1);
      const cands = placer.list();
      cands.length = aroundInto(cands, 0, x, y - 9, 9, chip.w, chip.h, 3);
      placer.label({
        prio: 60,
        w: chip.w,
        h: chip.h,
        text: inkMargin(chip.text),
        em: LABEL_MIN_PX,
        group: 'ab:marker',
        cands,
        keep: true,
        draw: (box) => drawChipText(ctx, text, box, { font, color: C.ink, bg: C.P.panel, border: withAlpha(C.marker, 0.6), padX: 4, padY: 1, radius: 4, src: 'ab:marker' }),
      });
    });

  }

  private travelRotation(pm: PathModel, i: number): number {
    const t = pm.traj;
    if (t && t.states.length) {
      const st = i === 0 ? t.states[0] : t.states[t.states.length - 1];
      return st.rotationDeg;
    }
    const h = pointOnPath(pm.disp, i).headingDeg;
    return wrapDeg(h + (pm.disp.reversed ? 180 : 0));
  }

  private drawAuto(ctx: CanvasRenderingContext2D, m: Model, am: AutoModel, C: EditorColors, scene: HitScene, placer: Placer) {
    const { s, project } = m;
    const tl = am.tl;
    const P = C.P;
    const RC = routeColors(P, cssVar, useTheme.getState().theme);
    const ink = m.alliance === 'red' ? RC.red : RC.blue;
    const fieldPx = m.S * m.view.scale;
    const sel = s.selection;
    const selNode = sel.kind === 'command' ? sel.node.join('.') : null;
    // highlight under the route: the selected path, else the path driving at the preview time
    let focus = tl.drives.find((d) => d.node.join('.') === selNode) ?? null;
    if (!focus) focus = tl.drives.find((d) => d.t0 <= s.preview.timeS && s.preview.timeS <= d.t1) ?? null;
    const drivePts = (d: AutoTimeline['drives'][number]) =>
      d.traj.states.map((st) => {
        const p = toPedro(d.traj.frame, m.S, st.x, st.y);
        const [x, y] = toScreen(m.view, p.x, p.y);
        return { x, y, t: st.t };
      });
    if (focus && s.view.showTrajectory) {
      const pts = focus.traj.states.map((st) => {
        const p = toPedro(focus!.traj.frame, m.S, st.x, st.y);
        return toScreen(m.view, p.x, p.y);
      });
      drawStretch(ctx, pts.map(([x, y]) => ({ x, y })), C.accent, 14, 0.25);
      drawSpeedBand(ctx, pts, focus.traj.states.map((st) => st.velIn), physicalCaps(project).vPhys || 60, 5);
    }
    let kinds = new Set<LegendKind>();
    try {
      const pv = this.routePlan(m, am);
      if (pv) {
        let current = -1;
        pv.steps.forEach((st, i) => {
          if (typeof st.t0 === 'number' && typeof st.t1 === 'number' && st.t0 <= s.preview.timeS && s.preview.timeS <= st.t1 && st.kind !== 'start' && st.kind !== 'end') current = i;
        });
        // this frame's placer: the route's lines and badges register in it, and its labels keep off the field chips
        // placed at the first flush
        const r = drawRoute(
          ctx,
          {
            topic: 'Auto Builder',
            plan: pv,
            frame: asFieldFrame(project.frame) ?? 'pedro',
            ink,
            robotW: project.robot.widthIn + 2 * project.robot.bumperIn,
            robotL: project.robot.lengthIn + 2 * project.robot.bumperIn,
            current: s.preview.timeS > 0 ? current : undefined,
            pulse: null,
          },
          { view: m.view, colors: RC, placer, labels: fieldPx >= 300, small: fieldPx < 220 },
        );
        // second flush: the route labels draw in their usual layer, and r.hits is final only now (the step badges add
        // their hit circles when they are placed)
        placer.flush();
        kinds = r.kinds;
        this.routeHits = r.hits;
      } else this.routeHits = [];
    } catch {
      this.routeHits = [];
    }
    // hit curves to select a path command
    this.autoHoverText = null;
    tl.drives
      .slice()
      .sort((a, b) => a.t0 - b.t0)
      .forEach((d, k) => {
        const pts = drivePts(d);
        if (!pts.length) return;
        const item = (t: number): HitItem => ({ kind: 'autoPath', path: d.path, node: d.node, t });
        scene.curves.push({ pts: pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1), r: HIT_PX.curve + 2, priority: PRIORITY.curve, make: item });
        // the route layer already numbers every step (drives included) and names the paths; hovering a path shows
        // its name and time next to the pointer
        const hovered = this.hover?.kind === 'autoPath' && this.hover.path === d.path && this.hover.node.join('.') === d.node.join('.');
        if (hovered)
          this.autoHoverText = d.pathfind
            ? `${d.path} · a preview: the robot plans this path when the step starts · ${fmt(d.t0, 2)}–${fmt(d.t1, 2)} s`
            : `Path ${k + 1}: ${d.path} · ${fmt(d.t0, 2)}–${fmt(d.t1, 2)} s · double-click to edit`;
      });
    this.autoKinds = kinds;
    // explicit starting pose: draggable, with a rotation knob when selected
    const sp = am.doc.startingPose;
    if (sp) {
      const pose = m.flipping ? flipPose(project.allianceFlip, project.frame, m.S, sp) : sp;
      const [x, y] = m.pscr(pose.x, pose.y);
      const selected = sel.kind === 'startingPose';
      const item: HitItem = { kind: 'startPose' };
      if (sameItem(this.hover, item)) hoverHalo(ctx, x, y, 14, C);
      ring(ctx, x, y, 8, C.accent, 3);
      if (selected) ring(ctx, x, y, 12, C.ink, 1.5);
      scene.points.push({ item, x, y, r: HIT_PX.anchor, priority: PRIORITY.startPose });
      if (selected) {
        const r = (pose.rotationDeg * Math.PI) / 180;
        const reach = Math.max(project.robot.lengthIn, project.robot.widthIn) / 2 + project.robot.bumperIn + 5;
        const [ex, ey] = m.pscr(pose.x + Math.cos(r) * reach, pose.y + Math.sin(r) * reach);
        const L = Math.hypot(ex - x, ey - y) || 1;
        const want = Math.max(26, L);
        const kx = x + ((ex - x) / L) * want;
        const ky = y + ((ey - y) / L) * want;
        const kItem: HitItem = { kind: 'startPoseKnob' };
        drawKnob(ctx, x, y, kx, ky, C.accent, { selected: false, hovered: sameItem(this.hover, kItem) }, C);
        haloText(ctx, `${fmt(pose.rotationDeg, 0)}°`, kx, ky - 15, C.ink, C.halo, monoFont(10, 600));
        scene.points.push({ item: kItem, x: kx, y: ky, r: HIT_PX.knob, priority: PRIORITY.startPoseKnob });
      }
    }
    // robot at the preview time
    if (s.view.showRobot) {
      const pose = poseAtTime(tl, s.preview.timeS);
      if (pose) drawFootprint(ctx, m.pscr, project.robot, pose.x, pose.y, pose.rotationDeg, { color: C.robot, mechanisms: true, labels: true, scale: m.view.scale }, C);
    }
  }

  private routeHits: { x: number; y: number; r: number; text: string }[] = [];
  /** The route plan of the open auto, built once per frame (registerEditLayers, then drawAuto). */
  private routePlanMemo: { tl: AutoTimeline; doc: KAuto; project: KProject; alliance: AllianceColor; pv: RoutePlanView | null } | null = null;

  private routePlan(m: Model, am: AutoModel): RoutePlanView | null {
    const c = this.routePlanMemo;
    if (c && c.tl === am.tl && c.doc === am.doc && c.project === m.project && c.alliance === m.alliance) return c.pv;
    let pv: RoutePlanView | null = null;
    try {
      pv = parseRoutePlan(routePlanFor(am.tl, am.doc, m.project, m.alliance, m.project.frame));
    } catch {
      pv = null;
    }
    this.routePlanMemo = { tl: am.tl, doc: am.doc, project: m.project, alliance: m.alliance, pv };
    return pv;
  }
  private readoutShown = false;
  private autoHoverText: string | null = null;
  private autoKinds = new Set<LegendKind>();

  private drawDrafts(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors) {
    const d = this.drag?.d;
    ctx.save();
    ctx.strokeStyle = C.keepOut;
    ctx.fillStyle = withAlpha(C.keepOut, 0.12);
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    if (d?.kind === 'draftRect') {
      const sh = rectFromCorners(d.start, d.end, 1, 0.001);
      const poly = (shapePolygon(sh) ?? []).map((p) => m.pscr(p.x, p.y));
      pathOf(ctx, poly, true);
      ctx.fill();
      ctx.stroke();
    } else if (d?.kind === 'draftCircle') {
      const [cx, cy] = m.pscr(d.start.x, d.start.y);
      const r = Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y) * m.view.scale;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1, r), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (d?.kind === 'zoneDraft' && m.pm) {
      const pts = curveRange(m.pm.curve, d.t0, d.t1).map((p) => m.pm!.scr(p.x, p.y));
      ctx.setLineDash([]);
      drawStretch(ctx, pts.map(([x, y]) => ({ x, y })), d.zone === 'constraint' ? C.zone : C.aim, 16, 0.45);
    }
    if (this.polygon && this.polygon.length) {
      const pts = this.polygon.map((p) => m.pscr(p.x, p.y));
      const cur = this.hoverPt ? [this.hoverPt.x, this.hoverPt.y] : null;
      pathOf(ctx, cur ? [...pts, cur as [number, number]] : pts);
      ctx.stroke();
      ctx.setLineDash([]);
      pts.forEach(([x, y], i) => {
        ctx.fillStyle = i === 0 ? C.keepOut : C.P.panel;
        ctx.beginPath();
        ctx.rect(x - 4.5, y - 4.5, 9, 9);
        ctx.fill();
        ctx.stroke();
      });
      if (this.polygon.length >= 3) ring(ctx, pts[0][0], pts[0][1], 10, C.keepOut, 1.5);
    }
    ctx.restore();
    // measure
    if (this.measure) {
      const a = m.pscr(this.measure.a.x, this.measure.a.y);
      const b = m.pscr(this.measure.b.x, this.measure.b.y);
      ctx.save();
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [x, y] of [a, b]) {
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = C.ink;
        ctx.fill();
      }
      ctx.restore();
      const dx = this.measure.b.x - this.measure.a.x;
      const dy = this.measure.b.y - this.measure.a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const ang = Math.atan2(dy, dx) * (180 / Math.PI);
      haloText(ctx, `${fmt(dist)} in (${Math.round(dist * 25.4)} mm) · ${fmt(ang, 0)}°`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 14, C.ink, C.halo, monoFont(11, 600));
    }
    // snap guides (dashed, accent) and seams the point snapped to
    if (this.drag && m.s.view.showGuides && (this.guides.length || this.seamLines.length)) {
      const toS = (frame: 'path' | 'project', p: KPoint): [number, number] => {
        if (frame === 'project' || !m.pm) return m.pscr(p.x, p.y);
        const q = flipDisp(m.pm.dflip, p.x, p.y);
        return m.pm.scr(q.x, q.y);
      };
      ctx.save();
      const [fx0, fy0] = toScreen(m.view, 0, 0);
      const [fx1, fy1] = toScreen(m.view, m.S, m.S);
      ctx.beginPath();
      ctx.rect(Math.min(fx0, fx1), Math.min(fy0, fy1), Math.abs(fx1 - fx0), Math.abs(fy1 - fy0));
      ctx.clip();
      ctx.strokeStyle = C.accent;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      for (const g of this.guides) {
        const a = toS(g.frame, g.a);
        const b = toS(g.frame, g.b);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ring(ctx, a[0], a[1], 5, C.accent, 1.5);
      }
      ctx.globalAlpha = 0.7;
      ctx.setLineDash([2, 4]);
      for (const sl of this.seamLines) {
        const span = 2 * m.S;
        const p0 = sl.axis === 'x' ? { x: sl.value, y: -span } : { x: -span, y: sl.value };
        const p1 = sl.axis === 'x' ? { x: sl.value, y: span } : { x: span, y: sl.value };
        const a = toS(sl.frame, p0);
        const b = toS(sl.frame, p1);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawLive(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors) {
    const r = useRobot.getState();
    if (r.status !== 'connected' && r.source !== 'replay') return;
    // a pathfind leg the robot planned (pathfindTo or a Pathfind to step) shows whatever file is open: its path has no
    // file of its own; a failed one shows its goal until the next leg or OpMode
    const pf = currentPathfind(m.S);
    if (pf) {
      const planned = pf.status === 'running' ? plannedPath(r, m.S) : [];
      drawPathfindLive(ctx, m.view, pf, { P: C.P, goalInk: C.P.text, trailInk: C.live, plannedInk: C.P.text2, planned, trail: pathfindTrail(m.S) });
    }
    const status = r.values[AUTO_TOPICS.status];
    if (status !== 'running') return;
    const name = m.am ? r.values[AUTO_TOPICS.name] : r.values[AUTO_TOPICS.path];
    const mine = m.am ? m.am.name : m.pm?.name;
    if (!(pf && pf.status === 'running') && (!mine || name !== mine)) return;
    const rw = m.project.robot.widthIn + 2 * m.project.robot.bumperIn;
    const rl = m.project.robot.lengthIn + 2 * m.project.robot.bumperIn;
    const draw = (topic: string, label: string, ghost: boolean, estimate?: boolean) => {
      const v = numArray(r.values[topic]);
      if (!v || v.length < 3) return;
      const frame = asFieldFrame(r.topics[topic]?.meta?.frame) ?? 'pedro';
      const [x, y] = fromFrame(frame, m.S, v[0], v[1]);
      drawRobot(ctx, m.view, x, y, frameHeadingToPedro(frame, v[2]), { color: ghost ? C.ink : C.live, P: C.P, w: rw, l: rl, ghost, estimate, label, labelBelow: ghost });
    };
    draw(AUTO_TOPICS.target, 'Target', true);
    // f-pose (field/poseStyle.ts, the look every field card shares): with an actual pose, the runner's pose is its
    // estimate, see-through and dashed, and the actual pose is the solid robot; each says which in its label
    const truth = truthPoseTopic(r.topics);
    if (truth && truth !== AUTO_TOPICS.pose && (numArray(r.values[truth])?.length ?? 0) >= 3) {
      draw(AUTO_TOPICS.pose, `${POSE_KIND_WORD.estimate} (live)`, false, true);
      draw(truth, POSE_KIND_WORD.actual, false);
    } else draw(AUTO_TOPICS.pose, 'Robot (live)', false);
  }

  /** The HUD's notes in the top-left corner: a trajectory error, the flipped-alliance note, and the tool hint. */
  private hudNotes(m: Model, C: EditorColors): NoteLine[] {
    const P = C.P;
    const notes: NoteLine[] = [];
    if (m.pm?.trajError) notes.push({ text: `Cannot build the trajectory: ${m.pm.trajError}`, color: P.text, icon: 'warn' });
    const pf = currentPathfind(m.S);
    if (pf?.status === 'failed') notes.push({ text: pathfindText(pf), color: P.text, icon: 'warn' });
    if (m.flipping) notes.push({ text: `${m.alliance === 'red' ? 'Red' : 'Blue'} alliance preview (flipped); edits change the ${m.project.defaultAlliance} drawing`, color: P.text2 });
    const hint = TOOL_HINT[m.s.tool];
    if (hint && (m.pm || m.s.tool.startsWith('keepOut') || m.s.tool === 'measure')) notes.push({ text: `${hint}. Esc to stop.`, color: P.text });
    return notes;
  }

  /**
   * Where the open path's speed legend goes (its bottom-right corner), or null when it is not shown: in the canvas
   * corner when the canvas has room for it beside or below the field (and its tile label band), else in the field's
   * own corner, off the band.  (Legend sizes: speed 172 x 40 px, compact 161 x 22 px.)
   */
  private speedLegendAt(m: Model): { x: number; y: number; vMax: number; compact: boolean } | null {
    if (!m.pm?.traj || !m.s.view.showTrajectory || this.h <= 200 || this.w <= 240) return null;
    const fr = fieldRect(m.view);
    const freeX = Math.min(fr.x, this.w - fr.x - fr.w);
    const freeY = Math.min(fr.y, this.h - fr.y - fr.h);
    const compact = this.w < 560 || this.h < 480;
    const outside = freeX >= (compact ? 161 : 172) + 32 || freeY >= (compact ? 22 : 40) + 32;
    // bottom right: the bottom-left corner holds the frame's origin and axes
    const [x, y] = outside ? [this.w - 8, this.h - 8] : cornerAnchor(m.view, this.w, this.h, 'br', 8);
    return { x, y, vMax: m.pm.vPhys, compact };
  }

  private drawHud(ctx: CanvasRenderingContext2D, m: Model, C: EditorColors, scene: HitScene, placer: Placer) {
    const P = C.P;
    const notes = this.hudNotes(m, C);
    // The HUD draws over everything; its boxes go into the placer too, so the last flush (and the legend's choice of
    // corner) keeps off them.
    const avoid: (BoxRect | null)[] = [];
    const hud = (b: BoxRect | null) => {
      placer.box(b, 2);
      avoid.push(b);
    };
    if (notes.length) hud(drawNotes(ctx, notes, 8, 8, this.w - 16, C));
    // Legends: the open path's speed legend (speedLegendAt), or the open auto's route legend (about 70 px wide) in the
    // least crowded corner.
    const fr = fieldRect(m.view);
    const freeX = Math.min(fr.x, this.w - fr.x - fr.w);
    const legend = this.speedLegendAt(m);
    if (legend) {
      hud(drawSpeedLegend(ctx, legend.x, legend.y, legend.vMax, C, 'br', legend.compact));
    } else if (m.am && this.h > 260 && this.w > 360 && this.autoKinds.size) {
      const RC = routeColors(P, cssVar, useTheme.getState().theme);
      // with the placer: the least crowded corner (the route, the field chips), and the legend registers itself there
      avoid.push(drawLegend(ctx, this.autoKinds, m.alliance === 'red' ? RC.red : RC.blue, RC, P, this.w, this.h, avoid, freeX >= 102 ? { placer } : { placer, view: m.view }));
    }
    // hover readout: speed and time on the trajectory, or the route step's tooltip
    const hp = this.hoverPt;
    let readout: string | null = this.drag ? this.dragReadout : null;
    let dot: [number, number] | null = null;
    if (!readout && hp && !this.drag) {
      if (m.pm?.traj) {
        const curve = scene.curves[0];
        const near = curve ? nearestOnScreenCurve(curve.pts, hp.x, hp.y) : null;
        if (near && near.dist <= 14) {
          const traj = m.pm.traj;
          const time = timeAtT(traj, near.t);
          const st = sampleAt(traj, time);
          readout = `v ${fmt(st.velIn)} in/s · t ${fmt(time, 2)} s`;
          dot = m.pm.scr(st.x, st.y);
        }
      } else if (m.am) {
        const hit = this.routeHits.find((h) => Math.hypot(h.x - hp.x, h.y - hp.y) <= h.r + 4);
        if (hit) readout = hit.text;
        else if (this.autoHoverText) readout = this.autoHoverText;
      }
    }
    if (dot) {
      ctx.save();
      ctx.fillStyle = C.ink;
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(dot[0], dot[1], 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    this.readoutShown = !!(readout && hp);
    if (readout && hp) {
      ctx.save();
      ctx.font = monoFont(12, 500);
      const tw = ctx.measureText(readout).width + 18;
      ctx.restore();
      const right = hp.x + 14 + tw <= this.w - 4;
      const above = hp.y - 14 - 30 >= 4;
      drawInfoBox(ctx, [{ text: readout, color: P.text }], right ? hp.x + 14 : hp.x - 14, above ? hp.y - 12 : hp.y + 16, right ? (above ? 'bl' : 'tl') : above ? 'br' : 'tr', P, { placer });
    }
  }

  // ---------------------------------------------------------------------------------------------- pointer input

  private local(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.drag) return; // one pointer at a time
    // (the canvas takes focus natively on press, without the keyboard focus ring)
    this.touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    this.flush();
    const m = this.model;
    if (!m) return;
    const pt = this.local(e);
    const now = performance.now();
    const isDouble = now - this.lastDown.time < 380 && Math.hypot(pt.x - this.lastDown.x, pt.y - this.lastDown.y) < (this.touch ? 18 : 8);
    this.lastDown = { time: isDouble ? 0 : now, x: pt.x, y: pt.y };
    const hit = pickAt(this.scene, pt.x, pt.y, this.touch);
    const s = m.s;
    if (isDouble) {
      e.preventDefault();
      this.onDouble(m, pt, hit?.item ?? null);
      return;
    }
    if (this.measure && s.tool !== 'measure') this.measure = null;
    const tool = s.tool;
    const gesture = `drag:${Date.now()}`;
    const begin = (d: DragKind, key: HistoryKey | null) => {
      this.drag = { d, pointerId: e.pointerId, gesture, key, edited: false, startX: pt.x, startY: pt.y, moved: false };
      this.pending = null;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events */
      }
      this.updateCursor();
    };
    // drawing tools that ignore hits
    if (tool === 'keepOutRect' || tool === 'keepOutCircle') {
      const p = this.snapProject(m, m.pinv(pt.x, pt.y), e.shiftKey);
      begin(tool === 'keepOutRect' ? { kind: 'draftRect', start: p, end: p } : { kind: 'draftCircle', start: p, end: p }, 'project');
      return;
    }
    if (tool === 'keepOutPolygon') {
      const p = this.snapProject(m, m.pinv(pt.x, pt.y), e.shiftKey);
      const tol = (this.touch ? 18 : 10) / m.view.scale;
      if (this.polygon && closesPolygon(this.polygon, p, tol)) this.finishPolygon();
      else this.polygon = [...(this.polygon ?? []), p];
      this.schedule();
      return;
    }
    if (tool === 'measure') {
      const p = m.pinv(pt.x, pt.y);
      this.measure = { a: p, b: p };
      begin({ kind: 'measure' }, null);
      this.schedule();
      return;
    }
    const pm = m.pm;
    // path tools that act on the curve
    if (pm && (tool === 'rotationTarget' || tool === 'eventMarker' || tool === 'constraintZone' || tool === 'pointTowards')) {
      const near = this.curveT(m, pt.x, pt.y, this.touch ? 24 : 14);
      if (near === null) {
        if (!hit || hit.item.kind === 'curve' || hit.item.kind === 'keepOut') {
          this.announce('Click the path');
          return;
        }
      } else if (tool === 'rotationTarget' || tool === 'eventMarker') {
        this.addOnPath(m, pm, tool, near, e.shiftKey);
        return;
      } else {
        const t = e.shiftKey ? snapT(near) : round3(near);
        begin({ kind: 'zoneDraft', zone: tool === 'constraintZone' ? 'constraint' : 'pointTowards', t0: t, t1: t }, fileKey('path', pm.name));
        this.schedule();
        return;
      }
    }
    if (pm && tool === 'addWaypoint' && (!hit || hit.item.kind === 'curve' || hit.item.kind === 'keepOut')) {
      const d = this.toDoc(pm, pm.inv(pt.x, pt.y));
      const q = e.shiftKey ? this.snapDoc(m, pm, d, -1).p : { x: round3(d.x), y: round3(d.y) };
      const n = pm.doc.waypoints.length;
      this.edit('path', pm.name, (p) => addWaypointAtEnd(p, q.x, q.y), { gesture, select: { kind: 'waypoint', index: n, handle: 'anchor' } });
      this.announce(`Waypoint ${n + 1} added at (${fmt(q.x)}, ${fmt(q.y)})`);
      // keep dragging the new anchor
      begin({ kind: 'anchor', index: n, dx: 0, dy: 0 }, fileKey('path', pm.name));
      const started = this.drag as Drag | null;
      if (started) started.edited = true;
      return;
    }
    // select tool (and any tool on an existing item)
    if (!hit) {
      if (s.selection.kind !== 'none') s.select({ kind: 'none' });
      return;
    }
    const it = hit.item;
    const sel = this.selectionFor(m, it);
    if (sel) s.select(sel);
    const d = this.dragFor(m, it, pt);
    if (d) begin(d, this.keyFor(m, d));
    this.schedule();
  };

  private onMove = (e: PointerEvent) => {
    const pt = this.local(e);
    this.hoverPt = pt;
    if (this.drag) {
      if (e.pointerId !== this.drag.pointerId) return;
      if (!this.drag.moved && Math.hypot(pt.x - this.drag.startX, pt.y - this.drag.startY) < (this.touch ? 4 : 2)) return;
      this.drag.moved = true;
      this.pending = { x: pt.x, y: pt.y, shift: e.shiftKey, alt: e.altKey };
      this.schedule();
      return;
    }
    this.touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    const hit = pickAt(this.scene, pt.x, pt.y, this.touch);
    const item = hit?.item ?? null;
    // redraw when the hovered item changes, while a readout follows the pointer near a curve, and for the polygon
    // rubber band; otherwise moving the pointer costs nothing
    const curve = this.scene.curves.length ? this.scene.curves : null;
    const nearCurve = !!curve && curve.some((c) => (nearestOnScreenCurve(c.pts, pt.x, pt.y)?.dist ?? Infinity) <= 18);
    if (!sameItem(item, this.hover) || nearCurve || this.readoutShown || this.polygon) {
      this.hover = item;
      this.schedule();
    }
    this.updateCursor();
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (this.pending) this.applyDrag();
    this.finishDrag(false);
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  private onCancel = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.finishDrag(true);
  };

  private onLostCapture = (e: PointerEvent) => {
    if (this.drag && e.pointerId === this.drag.pointerId) this.finishDrag(false);
  };

  private onLeave = () => {
    if (this.drag) return;
    this.hoverPt = null;
    if (this.hover) this.hover = null;
    this.schedule();
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
    this.flush();
    const m = this.model;
    if (!m || this.drag) return;
    const pt = this.local(e);
    const hit = pickAt(this.scene, pt.x, pt.y, false);
    if (!hit) return;
    const sel = this.selectionFor(m, hit.item);
    if (sel) this.deleteSelection(m, sel);
  };

  private onDouble(m: Model, pt: { x: number; y: number }, item: HitItem | null) {
    const s = m.s;
    if (s.tool === 'keepOutPolygon') {
      this.finishPolygon();
      return;
    }
    if (m.am) {
      if (item?.kind === 'autoPath' && s.files[fileKey('path', item.path)]) {
        s.setActive(fileKey('path', item.path));
        this.announce(`Opened path ${item.path}`);
      }
      return;
    }
    const pm = m.pm;
    if (!pm) return;
    if (item && item.kind !== 'curve' && item.kind !== 'keepOut') return;
    const near = this.curveT(m, pt.x, pt.y, this.touch ? 18 : 8);
    const n = pm.doc.waypoints.length;
    if (near !== null && near > 1e-3 && near < n - 1 - 1e-3) {
      const i = Math.min(Math.floor(near), n - 2) + 1;
      this.edit('path', pm.name, (p) => insertWaypoint(p, near), { select: { kind: 'waypoint', index: i, handle: 'anchor' } });
      this.announce(`Waypoint ${i + 1} inserted`);
      return;
    }
    const d = this.toDoc(pm, pm.inv(pt.x, pt.y));
    const q = { x: round3(d.x), y: round3(d.y) };
    this.edit('path', pm.name, (p) => addWaypointAtEnd(p, q.x, q.y), { select: { kind: 'waypoint', index: n, handle: 'anchor' } });
    this.announce(`Waypoint ${n + 1} added at (${fmt(q.x)}, ${fmt(q.y)})`);
  }

  /** Nearest t on the active path's curve within `px` of the point, else null. */
  private curveT(m: Model, x: number, y: number, px: number): number | null {
    const c = this.scene.curves[0];
    if (!m.pm || !c) return null;
    const near = nearestOnScreenCurve(c.pts, x, y);
    return near && near.dist <= px ? near.t : null;
  }

  private addOnPath(m: Model, pm: PathModel, tool: 'rotationTarget' | 'eventMarker', t0: number, shift: boolean) {
    const n = pm.doc.waypoints.length;
    if (tool === 'rotationTarget') {
      if (!pm.holonomic) {
        this.announce('Rotation targets need a holonomic drivetrain');
        return;
      }
      const t = clampInteriorT(shift ? snapT(t0) : round3(t0), n);
      let rot = 0;
      if (pm.traj) rot = flipDispRotation(pm.dflip, sampleAt(pm.traj, timeAtT(pm.traj, t)).rotationDeg);
      const rotationDeg = Math.round(rot);
      const index = sortedIndex(pm.doc.rotationTargets, t);
      this.edit('path', pm.name, (p) => addRotationTarget(p, { t, rotationDeg }), { select: { kind: 'rotationTarget', index } });
      this.announce(`Rotation target added at t ${fmt(t, 2)}, ${rotationDeg}°`);
    } else {
      const t = clampT(shift ? snapT(t0) : round3(t0), n);
      const name = nextName(
        pm.doc.eventMarkers.map((x) => x.name),
        'Marker',
      );
      const index = sortedIndex(pm.doc.eventMarkers, t);
      this.edit('path', pm.name, (p) => addEventMarker(p, { name, t, command: null }), { select: { kind: 'eventMarker', index } });
      this.announce(`${name} added at t ${fmt(t, 2)}`);
    }
    m.s.setTool('select');
  }

  private finishPolygon() {
    const pts = this.polygon;
    this.polygon = null;
    if (!pts || pts.length < 3) {
      this.announce('A no-go area needs at least three corners');
      this.schedule();
      return;
    }
    this.createKeepOut(roundShape({ type: 'polygon', points: pts }));
  }

  private createKeepOut(shape: KKeepOut['shape']) {
    const s = useAutoBuilder.getState();
    const k = keepOutFromShape(s.project.keepOut, shape);
    s.editProject((p) => ({ ...p, keepOut: [...p.keepOut, k] }), { select: { kind: 'keepOut', id: k.id, vertex: null } });
    this.lastHistoryKey = 'project';
    s.setTool('select');
    this.announce(`${k.name} added`);
  }

  // ---------------------------------------------------------------------------------------------- items

  private selectionFor(m: Model, it: HitItem): Selection | null {
    const n = m.pm?.doc.waypoints.length ?? 0;
    switch (it.kind) {
      case 'control':
        return { kind: 'waypoint', index: it.index, handle: it.which };
      case 'anchor':
        return { kind: 'waypoint', index: it.index, handle: 'anchor' };
      case 'stateKnob':
        return { kind: 'waypoint', index: it.which === 'start' ? 0 : Math.max(0, n - 1), handle: 'anchor' };
      case 'rotKnob':
      case 'rotTarget':
        return { kind: 'rotationTarget', index: it.index };
      case 'marker':
        return { kind: 'eventMarker', index: it.index };
      case 'zoneEnd':
        return { kind: it.zone === 'constraint' ? 'constraintZone' : 'pointTowardsZone', index: it.index };
      case 'aim':
        return { kind: 'pointTowardsZone', index: it.index };
      case 'startPose':
      case 'startPoseKnob':
        return { kind: 'startingPose' };
      case 'keepOutHandle':
        return { kind: 'keepOut', id: it.id, vertex: it.handle.kind === 'vertex' ? it.handle.index : null };
      case 'keepOut':
        return { kind: 'keepOut', id: it.id, vertex: null };
      case 'autoPath':
        return { kind: 'command', node: it.node };
      case 'curve':
        return { kind: 'none' };
    }
  }

  private dragFor(m: Model, it: HitItem, pt: { x: number; y: number }): DragKind | null {
    const pm = m.pm;
    switch (it.kind) {
      case 'anchor': {
        if (!pm) return null;
        const w = pm.disp.waypoints[it.index];
        if (!w || w.locked) {
          if (w?.locked) this.announce(`Waypoint ${it.index + 1} is locked`);
          return null;
        }
        const p = pm.inv(pt.x, pt.y);
        return { kind: 'anchor', index: it.index, dx: p.x - w.anchor.x, dy: p.y - w.anchor.y };
      }
      case 'control':
        return pm ? { kind: 'control', index: it.index, which: it.which } : null;
      case 'rotKnob':
        return { kind: 'rotKnob', index: it.index };
      case 'rotTarget':
        return { kind: 'rotTarget', index: it.index };
      case 'stateKnob':
        return { kind: 'stateKnob', which: it.which };
      case 'marker':
        return { kind: 'marker', index: it.index, end: it.end };
      case 'zoneEnd':
        return { kind: 'zoneEnd', zone: it.zone, index: it.index, end: it.end };
      case 'aim': {
        if (!pm) return null;
        const z = pm.disp.pointTowardsZones[it.index];
        const p = pm.inv(pt.x, pt.y);
        return z ? { kind: 'aim', index: it.index, dx: p.x - z.x, dy: p.y - z.y } : null;
      }
      case 'startPose': {
        const sp = m.am?.doc.startingPose;
        if (!sp) return null;
        const pose = m.flipping ? flipPose(m.project.allianceFlip, m.project.frame, m.S, sp) : sp;
        const p = m.pinv(pt.x, pt.y);
        return { kind: 'startPose', dx: p.x - pose.x, dy: p.y - pose.y };
      }
      case 'startPoseKnob':
        return { kind: 'startPoseKnob' };
      case 'keepOutHandle':
        return { kind: 'keepOutHandle', id: it.id, handle: it.handle };
      case 'keepOut': {
        const k = m.project.keepOut.find((x) => x.id === it.id);
        return k ? { kind: 'keepOutBody', id: it.id, start: m.pinv(pt.x, pt.y), shape: k.shape } : null;
      }
      default:
        return null;
    }
  }

  private keyFor(m: Model, d: DragKind): HistoryKey | null {
    switch (d.kind) {
      case 'keepOutHandle':
      case 'keepOutBody':
      case 'draftRect':
      case 'draftCircle':
        return 'project';
      case 'startPose':
      case 'startPoseKnob':
        return m.am ? fileKey('auto', m.am.name) : null;
      case 'measure':
        return null;
      default:
        return m.pm ? fileKey('path', m.pm.name) : null;
    }
  }

  private toDoc(pm: PathModel, p: KPoint): KPoint {
    return flipDisp(pm.dflip, p.x, p.y);
  }

  /** Shift-snap of a file-frame point of the active path (other anchors, seams, grid); records the guides. */
  private snapDoc(m: Model, pm: PathModel, p: KPoint, exclude: number): { p: KPoint } {
    const anchors = pm.doc.waypoints.filter((_, i) => i !== exclude).map((w) => w.anchor);
    const r = snapPoint(p.x, p.y, { frame: pm.doc.frame, fieldSizeIn: m.S, tiles: m.tiles, anchors, tolIn: GUIDE_SNAP_PX / m.view.scale });
    this.recordGuides(r.guides, r.source, { x: r.x, y: r.y }, 'path');
    return { p: { x: r.x, y: r.y } };
  }

  private snapProject(m: Model, p: KPoint, shift: boolean): KPoint {
    if (!shift) return { x: round3(p.x), y: round3(p.y) };
    const r = snapPoint(p.x, p.y, { frame: m.project.frame, fieldSizeIn: m.S, tiles: m.tiles, tolIn: GUIDE_SNAP_PX / m.view.scale });
    this.recordGuides(r.guides, r.source, { x: r.x, y: r.y }, 'project');
    return { x: r.x, y: r.y };
  }

  private recordGuides(guides: SnapGuide[], source: { x: string; y: string }, at: KPoint, frame: 'path' | 'project') {
    for (const g of guides) this.guides.push({ a: g.from, b: at, frame });
    if (source.x === 'seam') this.seamLines.push({ frame, axis: 'x', value: at.x });
    if (source.y === 'seam') this.seamLines.push({ frame, axis: 'y', value: at.y });
  }

  private edit(kind: 'path', name: string, recipe: (p: KPath) => KPath, opts: { gesture?: string; select?: Selection }): void;
  private edit(kind: 'auto', name: string, recipe: (a: KAuto) => KAuto, opts: { gesture?: string; select?: Selection }): void;
  private edit(kind: 'path' | 'auto', name: string, recipe: ((p: KPath) => KPath) | ((a: KAuto) => KAuto), opts: { gesture?: string; select?: Selection }): void {
    const s = useAutoBuilder.getState();
    if (kind === 'path') s.editPath(name, recipe as (p: KPath) => KPath, opts);
    else s.editAuto(name, recipe as (a: KAuto) => KAuto, opts);
    this.lastHistoryKey = fileKey(kind, name);
    if (this.drag) this.drag.edited = true;
  }

  private editProject(recipe: (p: KProject) => KProject, opts: { gesture?: string; select?: Selection }) {
    useAutoBuilder.getState().editProject(recipe, opts);
    this.lastHistoryKey = 'project';
    if (this.drag) this.drag.edited = true;
  }

  /** Applies the latest pointer position of the drag to the store (once per frame). */
  private applyDrag() {
    const drag = this.drag;
    const mv = this.pending;
    this.pending = null;
    if (!drag || !mv) return;
    const m = this.buildModel();
    this.guides = [];
    this.seamLines = [];
    const g = { gesture: drag.gesture };
    const pm = m.pm;
    const d = drag.d;
    const disp = pm ? pm.inv(mv.x, mv.y) : null;
    switch (d.kind) {
      case 'anchor': {
        if (!pm || !disp) return;
        let q = this.toDoc(pm, { x: disp.x - d.dx, y: disp.y - d.dy });
        q = mv.shift ? this.snapDoc(m, pm, q, d.index).p : { x: round3(q.x), y: round3(q.y) };
        this.edit('path', pm.name, (p) => moveAnchor(p, d.index, q.x, q.y), { ...g, select: { kind: 'waypoint', index: d.index, handle: 'anchor' } });
        this.dragReadout = `(${fmt(q.x)}, ${fmt(q.y)}) in`;
        return;
      }
      case 'control': {
        if (!pm || !disp) return;
        let q = this.toDoc(pm, disp);
        const a = pm.doc.waypoints[d.index]?.anchor;
        if (!a) return;
        q = mv.shift ? snapAroundAnchor(a, q) : { x: round3(q.x), y: round3(q.y) };
        this.edit('path', pm.name, (p) => moveControl(p, d.index, d.which, q.x, q.y, { breakSymmetry: mv.alt }), { ...g, select: { kind: 'waypoint', index: d.index, handle: d.which } });
        const dx = q.x - a.x;
        const dy = q.y - a.y;
        const heading = wrapDeg(Math.atan2(dy, dx) * (180 / Math.PI) + (d.which === 'prev' ? 180 : 0));
        this.dragReadout = `Heading ${fmt(heading, 0)}° · ${fmt(Math.sqrt(dx * dx + dy * dy))} in${mv.alt ? ' · free' : ''}`;
        return;
      }
      case 'rotKnob':
      case 'stateKnob': {
        if (!pm || !disp) return;
        let center: KPoint;
        if (d.kind === 'rotKnob') {
          const rt = pm.disp.rotationTargets[d.index];
          if (!rt) return;
          center = pointOnPath(pm.disp, rt.t);
        } else {
          const w = pm.disp.waypoints[d.which === 'start' ? 0 : pm.disp.waypoints.length - 1];
          center = w.anchor;
        }
        let r = flipDispRotation(pm.dflip, angleBetween(center, disp));
        r = mv.shift ? snapAngleDeg(r) : Math.round(wrapDeg(r) * 10) / 10;
        if (d.kind === 'rotKnob') this.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', d.index, { rotationDeg: r }), { ...g, select: { kind: 'rotationTarget', index: d.index } });
        else {
          const key = d.which === 'start' ? 'idealStartingState' : 'goalEndState';
          const i = d.which === 'start' ? 0 : pm.doc.waypoints.length - 1;
          this.edit('path', pm.name, (p) => (p[key].rotationDeg === r ? p : { ...p, [key]: { ...p[key], rotationDeg: r } }), { ...g, select: { kind: 'waypoint', index: i, handle: 'anchor' } });
        }
        this.dragReadout = `Rotation ${fmt(r, 0)}°`;
        return;
      }
      case 'rotTarget':
      case 'marker':
      case 'zoneEnd':
      case 'zoneDraft': {
        if (!pm || !disp) return;
        const near = nearestOnCurve(pm.curve, disp.x, disp.y);
        if (!near) return;
        const n = pm.doc.waypoints.length;
        let t = mv.shift ? snapT(near.t) : round3(near.t);
        if (d.kind === 'rotTarget') {
          t = clampInteriorT(t, n);
          this.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', d.index, { t }), { ...g, select: { kind: 'rotationTarget', index: d.index } });
        } else if (d.kind === 'marker') {
          const mk = pm.doc.eventMarkers[d.index];
          if (!mk) return;
          t = clampT(t, n);
          if (d.end) {
            t = Math.max(t, mk.t);
            this.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', d.index, { endT: t }), { ...g, select: { kind: 'eventMarker', index: d.index } });
          } else {
            if (typeof mk.endT === 'number') t = Math.min(t, mk.endT);
            this.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', d.index, { t }), { ...g, select: { kind: 'eventMarker', index: d.index } });
          }
        } else if (d.kind === 'zoneEnd') {
          const key = d.zone === 'constraint' ? 'constraintZones' : 'pointTowardsZones';
          const z = pm.doc[key][d.index];
          if (!z) return;
          t = clampT(t, n);
          const patch = d.end === 'min' ? { minT: Math.min(t, z.maxT) } : { maxT: Math.max(t, z.minT) };
          this.edit('path', pm.name, (p) => updateItem(p, key, d.index, patch), { ...g, select: { kind: d.zone === 'constraint' ? 'constraintZone' : 'pointTowardsZone', index: d.index } });
        } else {
          d.t1 = clampT(t, n);
        }
        this.dragReadout = `t ${fmt(t, 2)}`;
        return;
      }
      case 'aim': {
        if (!pm || !disp) return;
        let q = this.toDoc(pm, { x: disp.x - d.dx, y: disp.y - d.dy });
        q = mv.shift ? this.snapDoc(m, pm, q, -1).p : { x: round3(q.x), y: round3(q.y) };
        this.edit('path', pm.name, (p) => updateItem(p, 'pointTowardsZones', d.index, { x: q.x, y: q.y }), { ...g, select: { kind: 'pointTowardsZone', index: d.index } });
        this.dragReadout = `Aim (${fmt(q.x)}, ${fmt(q.y)}) in`;
        return;
      }
      case 'startPose':
      case 'startPoseKnob': {
        const am = m.am;
        const sp = am?.doc.startingPose;
        if (!am || !sp) return;
        const S = m.S;
        const flip = m.flipping ? m.project.allianceFlip : null;
        const p = m.pinv(mv.x, mv.y);
        const shown = flip ? flipPose(flip, m.project.frame, S, sp) : sp;
        let next = shown;
        if (d.kind === 'startPose') {
          const raw = { x: p.x - d.dx, y: p.y - d.dy };
          const q = this.snapProject(m, raw, mv.shift);
          next = { ...shown, x: q.x, y: q.y };
          this.dragReadout = `Start (${fmt(q.x)}, ${fmt(q.y)}) in`;
        } else {
          let r = angleBetween(shown, p);
          r = mv.shift ? snapAngleDeg(r) : Math.round(wrapDeg(r) * 10) / 10;
          next = { ...shown, rotationDeg: r };
          this.dragReadout = `Rotation ${fmt(r, 0)}°`;
        }
        const stored = flip ? flipPose(flip, m.project.frame, S, next) : next;
        const rounded = { x: round3(stored.x), y: round3(stored.y), rotationDeg: Math.round(stored.rotationDeg * 10) / 10 };
        this.edit('auto', am.name, (a) => ({ ...a, startingPose: rounded }), { ...g, select: { kind: 'startingPose' } });
        return;
      }
      case 'keepOutHandle': {
        const k = m.project.keepOut.find((x) => x.id === d.id);
        if (!k) return;
        const p = this.snapProject(m, m.pinv(mv.x, mv.y), mv.shift);
        let shape = dragShapeHandle(k.shape, d.handle, p.x, p.y);
        if (d.handle.kind === 'rotate' && shape.type === 'rect' && mv.shift) shape = { ...shape, rotationDeg: snapAngleDeg(shape.rotationDeg) };
        shape = roundShape(shape);
        this.editProject((pr) => {
          const keepOut = setKeepOutShape(pr.keepOut, d.id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn);
          return keepOut === pr.keepOut ? pr : { ...pr, keepOut };
        }, { ...g, select: { kind: 'keepOut', id: d.id, vertex: d.handle.kind === 'vertex' ? d.handle.index : null } });
        this.dragReadout = shapeReadout(shape);
        return;
      }
      case 'keepOutBody': {
        const p = m.pinv(mv.x, mv.y);
        let dx = p.x - d.start.x;
        let dy = p.y - d.start.y;
        if (mv.shift) {
          dx = Math.round(dx * 2) / 2;
          dy = Math.round(dy * 2) / 2;
        }
        const shape = roundShape(translateShape(d.shape, dx, dy));
        this.editProject((pr) => {
          const keepOut = setKeepOutShape(pr.keepOut, d.id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn);
          return keepOut === pr.keepOut ? pr : { ...pr, keepOut };
        }, { ...g, select: { kind: 'keepOut', id: d.id, vertex: null } });
        this.dragReadout = shapeReadout(shape);
        return;
      }
      case 'draftRect':
      case 'draftCircle': {
        d.end = this.snapProject(m, m.pinv(mv.x, mv.y), mv.shift);
        const dx = d.end.x - d.start.x;
        const dy = d.end.y - d.start.y;
        this.dragReadout = d.kind === 'draftRect' ? `${fmt(Math.abs(dx))} × ${fmt(Math.abs(dy))} in` : `Radius ${fmt(Math.sqrt(dx * dx + dy * dy))} in`;
        return;
      }
      case 'measure': {
        if (this.measure) this.measure.b = m.pinv(mv.x, mv.y);
        this.dragReadout = null;
        return;
      }
    }
  }

  private finishDrag(cancel: boolean) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.pending = null;
    this.guides = [];
    this.seamLines = [];
    this.dragReadout = null;
    const s = useAutoBuilder.getState();
    const d = drag.d;
    if (cancel) {
      if (drag.edited && drag.key) s.undo(drag.key);
      if (d.kind === 'measure') this.measure = null;
      this.schedule();
      this.updateCursor();
      return;
    }
    if (drag.key && drag.edited) s.endGesture(drag.key);
    const m = this.buildModel();
    switch (d.kind) {
      case 'draftRect':
        this.createKeepOut(rectFromCorners(d.start, d.end, 1, 12));
        break;
      case 'draftCircle':
        this.createKeepOut(circleFromDrag(d.start, d.end, 0.5, 6));
        break;
      case 'zoneDraft': {
        const pm = m.pm;
        if (!pm) break;
        const n = pm.doc.waypoints.length;
        let t0 = Math.min(d.t0, d.t1);
        let t1 = Math.max(d.t0, d.t1);
        if (t1 - t0 < 0.02) {
          t0 = clampT(round3(t0 - 0.25), n);
          t1 = clampT(round3(t0 + 0.5), n);
        }
        if (d.zone === 'constraint') {
          const name = nextName(
            pm.doc.constraintZones.map((z) => z.name),
            'Zone',
          );
          const base = pm.doc.useDefaultConstraints ? m.project.defaultConstraints : pm.doc.globalConstraints;
          const index = pm.doc.constraintZones.length;
          this.edit('path', pm.name, (p) => addConstraintZone(p, { name, minT: t0, maxT: t1, constraints: { ...base } }), { select: { kind: 'constraintZone', index } });
          this.announce(`${name} added from t ${fmt(t0, 2)} to ${fmt(t1, 2)}`);
        } else {
          const name = nextName(
            pm.doc.pointTowardsZones.map((z) => z.name),
            'Aim',
          );
          // aim at the field center by default (drag the crosshair to change it)
          const c = fromPedro(pm.doc.frame, m.S, m.S / 2, m.S / 2);
          const index = pm.doc.pointTowardsZones.length;
          this.edit('path', pm.name, (p) => addPointTowardsZone(p, { name, minT: t0, maxT: t1, x: round3(c.x), y: round3(c.y), offsetDeg: 0, mechanism: null }), { select: { kind: 'pointTowardsZone', index } });
          this.announce(`${name} added from t ${fmt(t0, 2)} to ${fmt(t1, 2)}; drag the crosshair to aim`);
        }
        s.setTool('select');
        break;
      }
      case 'anchor': {
        const pm = m.pm;
        const w = pm?.doc.waypoints[d.index];
        if (pm && w && drag.edited) {
          this.announce(`Waypoint ${d.index + 1} moved to (${fmt(w.anchor.x)}, ${fmt(w.anchor.y)})`);
          if (w.linkedName) this.propagateLinked(m, pm, w.linkedName, w.anchor);
        }
        break;
      }
      case 'control': {
        const w = m.pm?.doc.waypoints[d.index];
        if (w && drag.edited) this.announce(`Waypoint ${d.index + 1} control handle moved`);
        break;
      }
      case 'rotKnob':
      case 'rotTarget': {
        const rt = m.pm?.doc.rotationTargets[d.index];
        if (rt && drag.edited) this.announce(`Rotation target ${d.index + 1}: ${fmt(rt.rotationDeg, 0)}° at t ${fmt(rt.t, 2)}`);
        break;
      }
      case 'stateKnob': {
        const p = m.pm?.doc;
        if (p && drag.edited) this.announce(`${d.which === 'start' ? 'Start' : 'End'} rotation ${fmt(d.which === 'start' ? p.idealStartingState.rotationDeg : p.goalEndState.rotationDeg, 0)}°`);
        break;
      }
      case 'marker': {
        const mk = m.pm?.doc.eventMarkers[d.index];
        if (mk && drag.edited) this.announce(`${mk.name} at t ${fmt(d.end ? mk.endT ?? mk.t : mk.t, 2)}`);
        break;
      }
      case 'zoneEnd':
        if (drag.edited) this.announce('Zone changed');
        break;
      case 'aim':
        if (drag.edited) this.announce('Aim point moved');
        break;
      case 'keepOutHandle':
      case 'keepOutBody': {
        const k = m.project.keepOut.find((x) => x.id === d.id);
        if (k && drag.edited) this.announce(`${k.name} changed`);
        break;
      }
      case 'startPose':
      case 'startPoseKnob':
        if (drag.edited) this.announce('Starting pose changed');
        break;
      case 'measure':
        if (this.measure) {
          const dx = this.measure.b.x - this.measure.a.x;
          const dy = this.measure.b.y - this.measure.a.y;
          this.announce(`${fmt(Math.sqrt(dx * dx + dy * dy))} inches`);
        }
        break;
    }
    this.schedule();
    this.updateCursor();
  }

  /** A linked waypoint moved: update the project's shared position and every other path linked to it. */
  private propagateLinked(m: Model, pm: PathModel, name: string, at: KPoint) {
    const s = useAutoBuilder.getState();
    const S = m.S;
    const pos = convertPoint(pm.doc.frame, m.project.frame, S, at.x, at.y);
    const rounded = { x: round3(pos.x), y: round3(pos.y) };
    s.editProject((p) => {
      const cur = p.linkedWaypoints[name];
      if (cur && cur.x === rounded.x && cur.y === rounded.y) return p;
      return { ...p, linkedWaypoints: { ...p.linkedWaypoints, [name]: rounded } };
    });
    for (const f of Object.values(s.files)) {
      if (f.kind !== 'path' || f.name === pm.name) continue;
      const p = f.doc as KPath;
      if (!p.waypoints.some((w) => w.linkedName === name)) continue;
      const q = convertPoint(m.project.frame, p.frame, S, rounded.x, rounded.y);
      s.editPath(f.name, (doc) => applyLinkedMove({ [f.name]: doc }, name, round3(q.x), round3(q.y))[f.name] ?? doc);
    }
  }

  // ---------------------------------------------------------------------------------------------- keyboard

  private onKey = (e: KeyboardEvent) => {
    const s = useAutoBuilder.getState();
    // The shortcut modifier: Ctrl on Windows, Command on macOS (lib/platform.ts).
    const mod = isModKey(e);
    const key = e.key;
    if (mod && !e.altKey && (key === 'z' || key === 'Z' || key === 'y' || key === 'Y')) {
      const redo = key === 'y' || key === 'Y' || ((key === 'z' || key === 'Z') && e.shiftKey);
      const hk = undoTarget(s, redo, this.lastHistoryKey);
      if (hk) {
        e.preventDefault();
        if (redo) s.redo(hk);
        else s.undo(hk);
        this.announce(redo ? 'Redone' : 'Undone');
      }
      return;
    }
    if (e.ctrlKey || e.metaKey) return; // Ctrl+S, Ctrl+D, ... belong to the shell (Control alone on a Mac does nothing)
    if (key === 'Alt') {
      e.preventDefault(); // keeps the window menu from taking focus during Alt-drags
      return;
    }
    if (key === 'Escape') {
      if (this.drag) {
        this.finishDrag(true);
        this.announce('Canceled');
      } else if (this.polygon) {
        this.polygon = null;
        this.announce('Canceled');
      } else if (this.measure) this.measure = null;
      else if (s.tool !== 'select') s.setTool('select');
      else if (s.selection.kind !== 'none') s.select({ kind: 'none' });
      else return;
      e.preventDefault();
      this.schedule();
      return;
    }
    if (key === 'Enter' && this.polygon) {
      e.preventDefault();
      this.finishPolygon();
      return;
    }
    this.flush();
    const m = this.model;
    if (!m) return;
    if (key === 'Delete' || key === 'Backspace') {
      if (s.selection.kind === 'none') return;
      e.preventDefault();
      this.deleteSelection(m, s.selection);
      return;
    }
    if (key === '[' || key === ']') {
      e.preventDefault();
      this.cycleSelection(m, key === ']' ? 1 : -1);
      return;
    }
    if (key.startsWith('Arrow')) {
      if (s.selection.kind === 'none' || this.drag) return;
      e.preventDefault();
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key as 'ArrowLeft'] as [number, number] | undefined;
      if (dir) this.nudge(m, s.selection, dir, e.shiftKey);
    }
  };

  private nudgeOpts(): { gesture: string } {
    const now = performance.now();
    if (now - this.nudgeGesture.at > 800 || !this.nudgeGesture.id) this.nudgeGesture.id = `nudge:${Date.now()}`;
    this.nudgeGesture.at = now;
    return { gesture: this.nudgeGesture.id };
  }

  /** Field-frame delta (file or project frame) for a screen direction, `step` inches long. */
  private screenDelta(scr: ToScreen, inv: (x: number, y: number) => KPoint, at: KPoint, dir: [number, number], step: number, dflip?: DisplayFlip): KPoint {
    const shown = dflip ? flipDisp(dflip, at.x, at.y) : at;
    const [sx, sy] = scr(shown.x, shown.y);
    const q = inv(sx + dir[0] * 20, sy + dir[1] * 20);
    const doc = dflip ? flipDisp(dflip, q.x, q.y) : q;
    const dx = doc.x - at.x;
    const dy = doc.y - at.y;
    const L = Math.sqrt(dx * dx + dy * dy) || 1;
    // the field axes are axis-aligned on screen (rotations are multiples of 90°): round away the float noise
    return { x: round3((dx / L) * step), y: round3((dy / L) * step) };
  }

  private nudge(m: Model, sel: Selection, dir: [number, number], big: boolean) {
    const tile = m.S / m.tiles;
    const step = big ? tile : 0.5;
    const pm = m.pm;
    const opts = this.nudgeOpts();
    const tStep = big ? 0.25 : 0.05;
    const along = dir[0] !== 0 ? dir[0] : 0;
    switch (sel.kind) {
      case 'waypoint': {
        if (!pm) return;
        const w = pm.doc.waypoints[sel.index];
        if (!w) return;
        if (w.locked) {
          this.announce(`Waypoint ${sel.index + 1} is locked`);
          return;
        }
        const at = sel.handle === 'anchor' ? w.anchor : sel.handle === 'prev' ? w.prevControl : w.nextControl;
        if (!at) return;
        const dlt = this.screenDelta(pm.scr, pm.inv, at, dir, step, pm.dflip);
        this.edit('path', pm.name, (p) => roundWaypoint(nudgeWaypoint(p, sel.index, sel.handle, dlt.x, dlt.y), sel.index), { ...opts, select: sel });
        const nw = useAutoBuilder.getState().files[fileKey('path', pm.name)]?.doc as KPath | undefined;
        const np = nw?.waypoints[sel.index];
        if (np) this.announce(`Waypoint ${sel.index + 1} at (${fmt(np.anchor.x)}, ${fmt(np.anchor.y)})`);
        return;
      }
      case 'rotationTarget': {
        if (!pm) return;
        const rt = pm.doc.rotationTargets[sel.index];
        if (!rt) return;
        if (along) {
          const t = clampInteriorT(round3(rt.t + along * tStep), pm.doc.waypoints.length);
          this.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', sel.index, { t }), { ...opts, select: sel });
          this.announce(`t ${fmt(t, 2)}`);
        } else {
          const r = Math.round(wrapDeg(rt.rotationDeg - dir[1] * (big ? 15 : 1)) * 10) / 10;
          this.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', sel.index, { rotationDeg: r }), { ...opts, select: sel });
          this.announce(`${fmt(r, 0)}°`);
        }
        return;
      }
      case 'eventMarker': {
        if (!pm || !along) return;
        const mk = pm.doc.eventMarkers[sel.index];
        if (!mk) return;
        const n = pm.doc.waypoints.length;
        const t = clampT(round3(mk.t + along * tStep), n);
        const endT = typeof mk.endT === 'number' ? clampT(round3(mk.endT + (t - mk.t)), n) : mk.endT;
        this.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', sel.index, typeof endT === 'number' ? { t, endT } : { t }), { ...opts, select: sel });
        this.announce(`${mk.name} at t ${fmt(t, 2)}`);
        return;
      }
      case 'constraintZone':
      case 'pointTowardsZone': {
        if (!pm) return;
        const key = sel.kind === 'constraintZone' ? 'constraintZones' : 'pointTowardsZones';
        const z = pm.doc[key][sel.index];
        if (!z) return;
        if (sel.kind === 'pointTowardsZone' && !along) {
          const zp = z as { x: number; y: number };
          const dlt = this.screenDelta(pm.scr, pm.inv, { x: zp.x, y: zp.y }, dir, step, pm.dflip);
          const aim = z as { x: number; y: number };
          this.edit('path', pm.name, (p) => updateItem(p, 'pointTowardsZones', sel.index, { x: round3(aim.x + dlt.x), y: round3(aim.y + dlt.y) }), { ...opts, select: sel });
          this.announce('Aim point moved');
          return;
        }
        if (!along) return;
        const n = pm.doc.waypoints.length;
        const shift = Math.max(-z.minT, Math.min(n - 1 - z.maxT, along * tStep));
        this.edit('path', pm.name, (p) => updateItem(p, key, sel.index, { minT: round3(z.minT + shift), maxT: round3(z.maxT + shift) }), { ...opts, select: sel });
        this.announce(`${z.name} from t ${fmt(z.minT + shift, 2)} to ${fmt(z.maxT + shift, 2)}`);
        return;
      }
      case 'keepOut': {
        const k = m.project.keepOut.find((x) => x.id === sel.id);
        if (!k) return;
        const c = k.shape.type === 'polygon' ? k.shape.points[sel.vertex ?? 0] ?? k.shape.points[0] : { x: k.shape.cx, y: k.shape.cy };
        const dlt = this.screenDelta(m.pscr, m.pinv, c, dir, step);
        let shape: KKeepOut['shape'];
        if (k.shape.type === 'polygon' && sel.vertex !== null && k.shape.points[sel.vertex]) {
          const points = k.shape.points.slice();
          points[sel.vertex] = { x: points[sel.vertex].x + dlt.x, y: points[sel.vertex].y + dlt.y };
          shape = { type: 'polygon', points };
        } else shape = translateShape(k.shape, dlt.x, dlt.y);
        shape = roundShape(shape);
        this.editProject((pr) => {
          const keepOut = setKeepOutShape(pr.keepOut, k.id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn);
          return keepOut === pr.keepOut ? pr : { ...pr, keepOut };
        }, { ...opts, select: sel });
        this.announce(`${k.name} moved`);
        return;
      }
      case 'startingPose': {
        const am = m.am;
        const sp = am?.doc.startingPose;
        if (!am || !sp) return;
        const flip = m.flipping ? m.project.allianceFlip : null;
        const dflip: DisplayFlip | undefined = flip ? { flip, frame: m.project.frame, S: m.S } : undefined;
        const dlt = this.screenDelta(m.pscr, m.pinv, sp, dir, step, dflip);
        this.edit('auto', am.name, (a) => ({ ...a, startingPose: { ...sp, x: round3(sp.x + dlt.x), y: round3(sp.y + dlt.y) } }), { ...opts, select: sel });
        this.announce('Starting pose moved');
        return;
      }
      default:
        return;
    }
  }

  private deleteSelection(m: Model, sel: Selection) {
    const s = m.s;
    const pm = m.pm;
    const none: Selection = { kind: 'none' };
    switch (sel.kind) {
      case 'waypoint': {
        if (!pm) return;
        if (pm.doc.waypoints.length <= 2) {
          this.announce('A path needs at least two waypoints');
          return;
        }
        this.edit('path', pm.name, (p) => deleteWaypoint(p, sel.index), { select: none });
        this.announce(`Waypoint ${sel.index + 1} deleted`);
        return;
      }
      case 'rotationTarget':
      case 'eventMarker':
      case 'constraintZone':
      case 'pointTowardsZone': {
        if (!pm) return;
        const key = LIST_KEY[sel.kind];
        const label = { rotationTarget: 'Rotation target', eventMarker: 'Event marker', constraintZone: 'Constraint zone', pointTowardsZone: 'Point-towards zone' }[sel.kind];
        this.edit('path', pm.name, (p) => removeItem(p, key, sel.index), { select: none });
        this.announce(`${label} ${sel.index + 1} deleted`);
        return;
      }
      case 'keepOut': {
        const k = m.project.keepOut.find((x) => x.id === sel.id);
        if (!k) return;
        if (sel.vertex !== null && k.shape.type === 'polygon' && k.shape.points.length > 3) {
          const points = k.shape.points.filter((_, i) => i !== sel.vertex);
          const shape: KKeepOut['shape'] = { type: 'polygon', points };
          this.editProject((pr) => ({ ...pr, keepOut: setKeepOutShape(pr.keepOut, k.id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn) }), { select: { kind: 'keepOut', id: k.id, vertex: null } });
          this.announce(`Corner ${sel.vertex + 1} of ${k.name} deleted`);
          return;
        }
        this.editProject((pr) => ({ ...pr, keepOut: pr.keepOut.filter((x) => x.id !== k.id) }), { select: none });
        this.announce(`${k.name} deleted`);
        return;
      }
      case 'startingPose': {
        const am = m.am;
        if (!am || !am.doc.startingPose) return;
        this.edit('auto', am.name, (a) => ({ ...a, startingPose: null }), { select: none });
        this.announce('Starting pose reset to the first path');
        return;
      }
      default:
        s.select(none);
    }
  }

  private cycleSelection(m: Model, dir: 1 | -1) {
    const s = m.s;
    const list: Selection[] = [];
    if (m.pm) {
      const p = m.pm.doc;
      p.waypoints.forEach((_, index) => list.push({ kind: 'waypoint', index, handle: 'anchor' }));
      p.rotationTargets.forEach((_, index) => list.push({ kind: 'rotationTarget', index }));
      p.eventMarkers.forEach((_, index) => list.push({ kind: 'eventMarker', index }));
      p.constraintZones.forEach((_, index) => list.push({ kind: 'constraintZone', index }));
      p.pointTowardsZones.forEach((_, index) => list.push({ kind: 'pointTowardsZone', index }));
    }
    if (m.am?.doc.startingPose) list.push({ kind: 'startingPose' });
    m.project.keepOut.forEach((k) => list.push({ kind: 'keepOut', id: k.id, vertex: null }));
    if (!list.length) return;
    const cur = JSON.stringify(s.selection.kind === 'waypoint' ? { ...s.selection, handle: 'anchor' } : s.selection.kind === 'keepOut' ? { ...s.selection, vertex: null } : s.selection);
    const i = list.findIndex((x) => JSON.stringify(x) === cur);
    const next = list[(i < 0 ? (dir > 0 ? 0 : list.length - 1) : i + dir + list.length) % list.length];
    s.select(next);
    this.announce(describeSelection(m, next));
  }

  private updateCursor() {
    const m = this.model;
    const s = useAutoBuilder.getState();
    let cur = 'default';
    if (this.drag) {
      const k = this.drag.d.kind;
      cur = k === 'draftRect' || k === 'draftCircle' || k === 'measure' || k === 'zoneDraft' ? 'crosshair' : 'grabbing';
    } else if (s.tool.startsWith('keepOut') || s.tool === 'measure') cur = 'crosshair';
    else if ((s.tool === 'rotationTarget' || s.tool === 'eventMarker' || s.tool === 'constraintZone' || s.tool === 'pointTowards') && m?.pm) {
      cur = this.hover?.kind === 'curve' ? 'copy' : this.hover ? cursorFor(this.hover) : 'not-allowed';
    } else if (s.tool === 'addWaypoint' && m?.pm && (!this.hover || this.hover.kind === 'curve' || this.hover.kind === 'keepOut')) cur = 'copy';
    else {
      const it = this.hover;
      const locked = !!(it && (it.kind === 'anchor' || it.kind === 'control') && m?.pm?.disp.waypoints[it.index]?.locked);
      cur = cursorFor(it, { locked, readOnly: !m?.pm && it?.kind !== 'keepOut' && it?.kind !== 'keepOutHandle' && it?.kind !== 'startPose' && it?.kind !== 'startPoseKnob' && it?.kind !== 'autoPath' });
      if (it?.kind === 'curve' && m?.pm) cur = 'copy';
    }
    if (this.canvas.style.cursor !== cur) this.canvas.style.cursor = cur;
  }
}

// ------------------------------------------------------------------------------------------------ helpers

function sortedIndex(list: { t: number }[], t: number): number {
  let i = list.length;
  while (i > 0 && list[i - 1].t > t) i--;
  return i;
}

function timeAtDistanceSafe(traj: Trajectory, d: number): number {
  const st = traj.states;
  // binary search by distance, then linear time between the two states
  let lo = 0;
  let hi = st.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (st[mid].distIn <= d) lo = mid;
    else hi = mid - 1;
  }
  const a = st[lo];
  const b = st[Math.min(lo + 1, st.length - 1)];
  const span = b.distIn - a.distIn;
  return span > 1e-9 ? a.timeS + ((d - a.distIn) / span) * (b.timeS - a.timeS) : a.timeS;
}

function roundWaypoint(p: KPath, i: number): KPath {
  const w = p.waypoints[i];
  if (!w) return p;
  const rp = (q: KPoint | null) => (q ? { x: round3(q.x), y: round3(q.y) } : null);
  const waypoints = p.waypoints.slice();
  waypoints[i] = { ...w, anchor: rp(w.anchor)!, prevControl: rp(w.prevControl), nextControl: rp(w.nextControl) };
  return { ...p, waypoints };
}

function shapeReadout(shape: KKeepOut['shape']): string {
  if (shape.type === 'circle') return `Center (${fmt(shape.cx)}, ${fmt(shape.cy)}) · radius ${fmt(shape.r)} in`;
  if (shape.type === 'rect') return `${fmt(shape.w)} × ${fmt(shape.h)} in · ${fmt(shape.rotationDeg, 0)}°`;
  return `${shape.points.length} corners`;
}

/** Screen-reader text for a selection. */
export function describeSelection(m: { pm: { doc: KPath } | null; project: KProject }, sel: Selection): string {
  const p = m.pm?.doc;
  switch (sel.kind) {
    case 'waypoint': {
      const w = p?.waypoints[sel.index];
      if (!w) return 'Nothing selected';
      const what = sel.handle === 'anchor' ? '' : sel.handle === 'prev' ? ', incoming control handle' : ', outgoing control handle';
      return `Waypoint ${sel.index + 1} of ${p!.waypoints.length}${what}, at (${fmt(w.anchor.x)}, ${fmt(w.anchor.y)})${w.locked ? ', locked' : ''}${w.linkedName ? `, linked to ${w.linkedName}` : ''}`;
    }
    case 'rotationTarget': {
      const r = p?.rotationTargets[sel.index];
      return r ? `Rotation target ${sel.index + 1}: ${fmt(r.rotationDeg, 0)}° at t ${fmt(r.t, 2)}` : 'Nothing selected';
    }
    case 'eventMarker': {
      const mk = p?.eventMarkers[sel.index];
      return mk ? `Event marker ${mk.name} at t ${fmt(mk.t, 2)}${typeof mk.endT === 'number' ? ` to ${fmt(mk.endT, 2)}` : ''}` : 'Nothing selected';
    }
    case 'constraintZone':
    case 'pointTowardsZone': {
      const z = sel.kind === 'constraintZone' ? p?.constraintZones[sel.index] : p?.pointTowardsZones[sel.index];
      return z ? `${sel.kind === 'constraintZone' ? 'Constraint zone' : 'Point-towards zone'} ${z.name} from t ${fmt(z.minT, 2)} to ${fmt(z.maxT, 2)}` : 'Nothing selected';
    }
    case 'keepOut': {
      const k = m.project.keepOut.find((x) => x.id === sel.id);
      return k ? `No-go area ${k.name}${k.enabled ? '' : ', off'}${sel.vertex !== null ? `, corner ${sel.vertex + 1}` : ''}` : 'Nothing selected';
    }
    case 'startingPose':
      return 'Starting pose';
    case 'command':
      return 'Command selected';
    default:
      return 'Nothing selected';
  }
}
