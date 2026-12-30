// The Auto Builder field editor on its canvas: draws the field and the open file, and turns pointer and keyboard input into
// store edits. One pointer-down is one gesture id, so a drag is one undo step.
//
// Nothing here re-renders React. The controller subscribes to the editor and robot stores and asks for one animation frame
// when something it draws changed; a drag edits the store at most once per frame. Hits are tested against the HitScene of
// the last frame.
//
// How it behaves:
// - The flipped alliance preview stays editable: pointer positions are flipped back to the file's coordinates.
// - Shift snaps positions along the path (markers, zone ends, rotation targets) to steps of 0.05 waypoint units.
// - Right-click deletes the item under the pointer; [ and ] step through the file's items for keyboard users. Escape
//   cancels a drag, then leaves a tool, then clears the selection.
// - Double-clicking a path of an open auto opens that path.
import { AUTO_TOPICS, type AllianceColor, type KAuto, type KPath, type KPoint, type KProject } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { drawField } from '../../field/fieldDraw';
import { drawOp } from '../../field/overlayDraw';
import { Placer } from '../../field/placer';
import { PATHFIND_TOPICS } from '../../field/pathfindLive';
import { fieldPreset } from '../../field/presets';
import { parseRoutePlan, type RoutePlanView } from '../../field/routePlan';
import { palette, prepCanvas } from '../../lib/canvas';
import { IS_MAC, isModKey, redoKeys } from '../../lib/platform';
import { cssVar } from '../../lib/theme';
import { collidingObstacleIds } from '../math/collision';
import { routePlanFor, type AutoTimeline } from '../math/timeline';
import { round3 } from '../model';
import { closeOptimizer, optimizerOpen, useOptimizer } from '../optimize/ui/state';
import { drawComparison } from '../optimize/ui/comparisonLayer';
import { addWaypointAtEnd, insertWaypoint } from '../pathEdit';
import { fileKey, undoTarget, useAutoBuilder, type HistoryKey, type Selection } from '../store';
import { drawAuto, type DrawnAuto } from './autoLayer';
import { drawDrafts } from './draftLayer';
import { dragFor, endDrag, keyFor, moveDrag, noMarks, selectionFor, snapDoc, snapProject, toDoc, type Drag, type DragKind, type PointerMove, type SnapMarks } from './dragEdits';
import { editorColors, notesLayout, speedLegendBox } from './draw';
import { addOnPath, createKeepOut, cycleSelection, deleteSelection, nudge, type EditHost } from './editCommands';
import { registerEditLayers } from './editLayers';
import { buildModel, fmt, type AutoModel, type Model } from './editorModel';
import { closesPolygon, roundShape, snapT } from './geometry';
import { cursorFor, emptyScene, nearestOnScreenCurve, pickAt, sameItem, type HitItem, type HitScene } from './hitTest';
import { drawHud, drawLive, hudNotes, speedLegendAt } from './hudLayer';
import { drawKeepOutHandles, drawKeepOuts } from './keepOutLayer';
import { drawOtherPaths, drawPath } from './pathLayer';

export const FIELD_EDITOR_HELP =
  'Drag waypoints, control handles, rotation knobs, markers, zone ends, and no-go area corners to edit them. ' +
  'Double-click the field to add a waypoint at the end, or double-click the path to insert one. ' +
  `Hold Shift to snap, and ${IS_MAC ? 'Option' : 'Alt'} to move one control handle on its own. ` +
  'Arrow keys move the selection by half an inch (Shift: one tile); left and right move items along the path, up and down turn rotation targets. ' +
  `Press the bracket keys to step through the items, Delete to remove the selection, Escape to cancel, and Ctrl+Z or ${redoKeys()} to undo or redo.`;

export class FieldEditorController implements EditHost {
  private w = 0;
  private h = 0;
  private raf = 0;
  private inFrame = false;
  private scene: HitScene = emptyScene();
  /**
   * The label layout of the frame, reset each frame: labels keep off each other and off what the user edits. Deferred:
   * see draw() for the flushes.
   */
  private readonly placer = new Placer(1, 1, { deferred: true });
  private model: Model | null = null;
  private hover: HitItem | null = null;
  private hoverPt: { x: number; y: number } | null = null;
  private drag: Drag | null = null;
  private pending: PointerMove | null = null;
  private marks: SnapMarks = noMarks();
  private dragReadout: string | null = null;
  private readoutShown = false;
  private polygon: KPoint[] | null = null;
  private measure: { a: KPoint; b: KPoint } | null = null;
  private lastDown = { time: 0, x: 0, y: 0 };
  private lastHistoryKey: HistoryKey | null = null;
  private nudgeGesture = { id: '', at: 0 };
  private touch = false;
  private unsub: (() => void)[] = [];
  private ro: ResizeObserver | null = null;
  /** The route plan of the open auto, kept between frames. */
  private routePlanMemo: { tl: AutoTimeline; doc: KAuto; project: KProject; alliance: AllianceColor; pv: RoutePlanView | null } | null = null;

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
    this.unsub.push(useOptimizer.subscribe(this.schedule));
    this.unsub.push(
      useRobot.subscribe((s, prev) => {
        if (s.values === prev.values && s.status === prev.status && s.topics === prev.topics && s.opModeState === prev.opModeState) return;
        const keys = [AUTO_TOPICS.pose, AUTO_TOPICS.target, AUTO_TOPICS.status, AUTO_TOPICS.name, AUTO_TOPICS.path, AUTO_TOPICS.trajectory, PATHFIND_TOPICS.status, PATHFIND_TOPICS.goal, PATHFIND_TOPICS.run];
        if (s.status !== prev.status || s.opModeState !== prev.opModeState || keys.some((k) => s.values[k] !== prev.values[k])) this.schedule();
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

  private draw() {
    const ctx = prepCanvas(this.canvas, this.w, this.h);
    if (!ctx) return;
    const m = buildModel(this.w, this.h);
    this.model = m;
    const scene = emptyScene();
    const P = palette();
    const C = editorColors(P);
    ctx.clearRect(0, 0, this.w, this.h);
    const { view: v, project, s } = m;
    // One deferred placer per frame. The field layers register what they draw and queue their labels, and the first
    // flush draws those labels under the path, its handles, and the drafts, which the user must always be able to grab.
    // The route of an open auto flushes again in drawAuto, and a last flush draws the labels still queued.
    const placer = this.placer.reset(this.w, this.h);
    // the notes and the speed legend draw last, over everything, so every label keeps off them
    const notesBox = notesLayout(ctx, hudNotes(m, C), 8, 8, this.w - 16)?.box;
    if (notesBox) placer.box(notesBox, 2);
    const legend = speedLegendAt(m, this.w, this.h);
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
      // a no-go area on the same thing already says its name
      const said = s.view.showKeepOuts ? new Set(project.keepOut.map((k) => k.name.trim())) : null;
      for (const op of preset.ops) if (op.op !== 'text' || (fieldPx >= 380 && !said?.has(op.text))) drawOp(ctx, v, op, 'pedro', rw, rl, { P, read: cssVar }, placer, 30);
      ctx.restore();
    }

    const colliding = m.pm ? collidingObstacleIds(m.pm.issues) : new Set<string>();
    if (s.view.showKeepOuts) drawKeepOuts(ctx, m, C, scene, colliding, placer, this.hover);
    if (m.pm) drawOtherPaths(ctx, m, m.pm, C, placer);

    const route = m.am ? this.routePlan(m, m.am) : null;
    registerEditLayers(m, placer, route);
    placer.flush(); // first flush: the field labels, under every editing layer

    if (s.view.showKeepOuts) drawKeepOutHandles(ctx, m, C, scene, this.hover);
    let auto: DrawnAuto | null = null;
    const oldStart = drawComparison(ctx, m, C, placer);
    if (m.pm) drawPath(ctx, m, m.pm, C, scene, placer, this.hover);
    else if (m.am) auto = drawAuto(ctx, m, m.am, C, scene, placer, route, this.hover);
    oldStart();

    drawDrafts(ctx, m, C, { drag: this.drag?.d ?? null, polygon: this.polygon, measure: this.measure, marks: this.marks, pointer: this.hoverPt });
    drawLive(ctx, m, C);
    this.readoutShown = drawHud(ctx, m, C, scene, placer, { w: this.w, h: this.h, pointer: this.hoverPt, dragging: !!this.drag, dragReadout: this.dragReadout, auto });
    placer.flush(); // last flush: the open path's marker names, and anything still queued
    this.scene = scene;
    this.updateCursor();
  }

  // ---------------------------------------------------------------------------------------------- pointer input

  private local(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.drag) return; // one pointer at a time
    if (optimizerOpen()) {
      this.announce('Close Optimize to edit on the field');
      return;
    }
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
      const p = snapProject(m, m.pinv(pt.x, pt.y), e.shiftKey, this.marks);
      begin(tool === 'keepOutRect' ? { kind: 'draftRect', start: p, end: p } : { kind: 'draftCircle', start: p, end: p }, 'project');
      return;
    }
    if (tool === 'keepOutPolygon') {
      const p = snapProject(m, m.pinv(pt.x, pt.y), e.shiftKey, this.marks);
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
        addOnPath(this, m, pm, tool, near, e.shiftKey);
        return;
      } else {
        const t = e.shiftKey ? snapT(near) : round3(near);
        begin({ kind: 'zoneDraft', zone: tool === 'constraintZone' ? 'constraint' : 'pointTowards', t0: t, t1: t }, fileKey('path', pm.name));
        this.schedule();
        return;
      }
    }
    if (pm && tool === 'addWaypoint' && (!hit || hit.item.kind === 'curve' || hit.item.kind === 'keepOut')) {
      const d = toDoc(pm, pm.inv(pt.x, pt.y));
      const q = e.shiftKey ? snapDoc(m, pm, d, -1, this.marks) : { x: round3(d.x), y: round3(d.y) };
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
    s.select(selectionFor(m, it));
    const d = dragFor(this, m, it, pt);
    if (d) begin(d, keyFor(m, d));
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
    const hit = optimizerOpen() ? null : pickAt(this.scene, pt.x, pt.y, this.touch);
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
    if (!m || this.drag || optimizerOpen()) return;
    const pt = this.local(e);
    const hit = pickAt(this.scene, pt.x, pt.y, false);
    if (!hit) return;
    deleteSelection(this, m, selectionFor(m, hit.item));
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
    const d = toDoc(pm, pm.inv(pt.x, pt.y));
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

  private finishPolygon() {
    const pts = this.polygon;
    this.polygon = null;
    if (!pts || pts.length < 3) {
      this.announce('A no-go area needs at least three corners');
      this.schedule();
      return;
    }
    createKeepOut(this, roundShape({ type: 'polygon', points: pts }));
  }

  edit(kind: 'path', name: string, recipe: (p: KPath) => KPath, opts: { gesture?: string; select?: Selection }): void;
  edit(kind: 'auto', name: string, recipe: (a: KAuto) => KAuto, opts: { gesture?: string; select?: Selection }): void;
  edit(kind: 'path' | 'auto', name: string, recipe: ((p: KPath) => KPath) | ((a: KAuto) => KAuto), opts: { gesture?: string; select?: Selection }): void {
    const s = useAutoBuilder.getState();
    if (kind === 'path') s.editPath(name, recipe as (p: KPath) => KPath, opts);
    else s.editAuto(name, recipe as (a: KAuto) => KAuto, opts);
    this.lastHistoryKey = fileKey(kind, name);
    if (this.drag) this.drag.edited = true;
  }

  editProject(recipe: (p: KProject) => KProject, opts: { gesture?: string; select?: Selection }) {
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
    const m = buildModel(this.w, this.h);
    this.marks = noMarks();
    if (drag.d.kind === 'measure') {
      if (this.measure) this.measure.b = m.pinv(mv.x, mv.y);
      this.dragReadout = null;
      return;
    }
    const readout = moveDrag(this, m, drag, mv, this.marks);
    if (readout !== undefined) this.dragReadout = readout;
  }

  private finishDrag(cancel: boolean) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.pending = null;
    this.marks = noMarks();
    this.dragReadout = null;
    const s = useAutoBuilder.getState();
    if (cancel) {
      if (drag.edited && drag.key) s.undo(drag.key);
      if (drag.d.kind === 'measure') this.measure = null;
      this.schedule();
      this.updateCursor();
      return;
    }
    if (drag.key && drag.edited) s.endGesture(drag.key);
    if (drag.d.kind === 'measure') {
      if (this.measure) {
        const dx = this.measure.b.x - this.measure.a.x;
        const dy = this.measure.b.y - this.measure.a.y;
        this.announce(`${fmt(Math.sqrt(dx * dx + dy * dy))} inches`);
      }
    } else endDrag(this, buildModel(this.w, this.h), drag);
    this.schedule();
    this.updateCursor();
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
    if (optimizerOpen()) {
      if (key !== 'Escape') return;
      e.preventDefault();
      closeOptimizer();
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
      deleteSelection(this, m, s.selection);
      return;
    }
    if (key === '[' || key === ']') {
      e.preventDefault();
      cycleSelection(this, m, key === ']' ? 1 : -1);
      return;
    }
    if (key.startsWith('Arrow')) {
      if (s.selection.kind === 'none' || this.drag) return;
      e.preventDefault();
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key as 'ArrowLeft'] as [number, number] | undefined;
      if (dir) nudge(this, m, s.selection, dir, e.shiftKey, this.nudgeOpts());
    }
  };

  private nudgeOpts(): { gesture: string } {
    const now = performance.now();
    if (now - this.nudgeGesture.at > 800 || !this.nudgeGesture.id) this.nudgeGesture.id = `nudge:${Date.now()}`;
    this.nudgeGesture.at = now;
    return { gesture: this.nudgeGesture.id };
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
