// What a drag on the field editor does: what the item under the pointer selects and drags (selectionFor, dragFor), the
// edit of each move (moveDrag), and what happens on release (endDrag). The controller owns the pointer and the frame.
import type { KKeepOut, KPath, KPoint } from '@shared/protocol';
import { own } from '../../lib/own';
import { round3 } from '../model';
import { angleBetween, dragShapeHandle, snapAngleDeg, snapAroundAnchor, snapPoint, translateShape, GUIDE_SNAP_PX, type KeepOutHandle, type SnapGuide } from '../math/editor';
import { convertPoint, flipPose, fromPedro } from '../math/frames';
import { wrapDeg } from '../math/trajectory';
import { addConstraintZone, addPointTowardsZone, applyLinkedMove, moveAnchor, moveControl, updateItem } from '../pathEdit';
import { fileKey, useAutoBuilder, type HistoryKey, type Selection } from '../store';
import { createKeepOut, withKeepOutShape, type EditHost } from './editCommands';
import { fmt, type Model, type PathModel } from './editorModel';
import { circleFromDrag, clampInteriorT, clampT, flipDisp, flipDispRotation, nearestOnCurve, nextName, pointOnPath, rectFromCorners, roundShape, snapT } from './geometry';
import type { HitItem } from './hitTest';

export type DragKind =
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

export interface Drag {
  d: DragKind;
  pointerId: number;
  gesture: string;
  key: HistoryKey | null;
  edited: boolean;
  startX: number;
  startY: number;
  moved: boolean;
}

/** The latest pointer position of a drag, in screen px, with its modifier keys. */
export interface PointerMove {
  x: number;
  y: number;
  shift: boolean;
  alt: boolean;
}

/** What the dragged point snapped to: guide lines from other points, and tile seams. */
export interface SnapMarks {
  guides: { a: KPoint; b: KPoint; frame: 'path' | 'project' }[];
  seams: { frame: 'path' | 'project'; axis: 'x' | 'y'; value: number }[];
}

export const noMarks = (): SnapMarks => ({ guides: [], seams: [] });

/** What a press on an item selects ('none' for the bare curve). */
export function selectionFor(m: Model, it: HitItem): Selection {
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

/** The drag that a press on an item starts, or null when it cannot move. */
export function dragFor(ed: EditHost, m: Model, it: HitItem, pt: { x: number; y: number }): DragKind | null {
  const pm = m.pm;
  switch (it.kind) {
    case 'anchor': {
      if (!pm) return null;
      const w = pm.disp.waypoints[it.index];
      if (!w || w.locked) {
        if (w?.locked) ed.announce(`Waypoint ${it.index + 1} is locked`);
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

/** The undo history that a drag edits. */
export function keyFor(m: Model, d: DragKind): HistoryKey | null {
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

/** A display-frame point of the active path in the coordinates of its file. */
export function toDoc(pm: PathModel, p: KPoint): KPoint {
  return flipDisp(pm.dflip, p.x, p.y);
}

/** Shift-snap of a file-frame point of the active path (other anchors, seams, grid); adds the guides to `marks`. */
export function snapDoc(m: Model, pm: PathModel, p: KPoint, exclude: number, marks: SnapMarks): KPoint {
  const anchors = pm.doc.waypoints.filter((_, i) => i !== exclude).map((w) => w.anchor);
  const r = snapPoint(p.x, p.y, { frame: pm.doc.frame, fieldSizeIn: m.S, tiles: m.tiles, anchors, tolIn: GUIDE_SNAP_PX / m.view.scale });
  recordGuides(marks, r.guides, r.source, { x: r.x, y: r.y }, 'path');
  return { x: r.x, y: r.y };
}

/** A project-frame point, snapped (seams, grid) while Shift is down, else rounded. */
export function snapProject(m: Model, p: KPoint, shift: boolean, marks: SnapMarks): KPoint {
  if (!shift) return { x: round3(p.x), y: round3(p.y) };
  const r = snapPoint(p.x, p.y, { frame: m.project.frame, fieldSizeIn: m.S, tiles: m.tiles, tolIn: GUIDE_SNAP_PX / m.view.scale });
  recordGuides(marks, r.guides, r.source, { x: r.x, y: r.y }, 'project');
  return { x: r.x, y: r.y };
}

function recordGuides(marks: SnapMarks, guides: SnapGuide[], source: { x: string; y: string }, at: KPoint, frame: 'path' | 'project') {
  for (const g of guides) marks.guides.push({ a: g.from, b: at, frame });
  if (source.x === 'seam') marks.seams.push({ frame, axis: 'x', value: at.x });
  if (source.y === 'seam') marks.seams.push({ frame, axis: 'y', value: at.y });
}

/**
 * Applies the pointer position of a drag to the store. Returns the text to show at the pointer, or undefined when the
 * dragged item is gone. (Measuring edits nothing, so the controller does it.)
 */
export function moveDrag(ed: EditHost, m: Model, drag: Drag, mv: PointerMove, marks: SnapMarks): string | undefined {
  const g = { gesture: drag.gesture };
  const pm = m.pm;
  const d = drag.d;
  const disp = pm ? pm.inv(mv.x, mv.y) : null;
  switch (d.kind) {
    case 'anchor': {
      if (!pm || !disp) return;
      let q = toDoc(pm, { x: disp.x - d.dx, y: disp.y - d.dy });
      q = mv.shift ? snapDoc(m, pm, q, d.index, marks) : { x: round3(q.x), y: round3(q.y) };
      ed.edit('path', pm.name, (p) => moveAnchor(p, d.index, q.x, q.y), { ...g, select: { kind: 'waypoint', index: d.index, handle: 'anchor' } });
      return `(${fmt(q.x)}, ${fmt(q.y)}) in`;
    }
    case 'control': {
      if (!pm || !disp) return;
      let q = toDoc(pm, disp);
      const a = pm.doc.waypoints[d.index]?.anchor;
      if (!a) return;
      q = mv.shift ? snapAroundAnchor(a, q) : { x: round3(q.x), y: round3(q.y) };
      ed.edit('path', pm.name, (p) => moveControl(p, d.index, d.which, q.x, q.y, { breakSymmetry: mv.alt }), { ...g, select: { kind: 'waypoint', index: d.index, handle: d.which } });
      const dx = q.x - a.x;
      const dy = q.y - a.y;
      const heading = wrapDeg(Math.atan2(dy, dx) * (180 / Math.PI) + (d.which === 'prev' ? 180 : 0));
      return `Heading ${fmt(heading, 0)}° · ${fmt(Math.sqrt(dx * dx + dy * dy))} in${mv.alt ? ' · free' : ''}`;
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
      if (d.kind === 'rotKnob') ed.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', d.index, { rotationDeg: r }), { ...g, select: { kind: 'rotationTarget', index: d.index } });
      else {
        const key = d.which === 'start' ? 'idealStartingState' : 'goalEndState';
        const i = d.which === 'start' ? 0 : pm.doc.waypoints.length - 1;
        ed.edit('path', pm.name, (p) => (p[key].rotationDeg === r ? p : { ...p, [key]: { ...p[key], rotationDeg: r } }), { ...g, select: { kind: 'waypoint', index: i, handle: 'anchor' } });
      }
      return `Rotation ${fmt(r, 0)}°`;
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
        ed.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', d.index, { t }), { ...g, select: { kind: 'rotationTarget', index: d.index } });
      } else if (d.kind === 'marker') {
        const mk = pm.doc.eventMarkers[d.index];
        if (!mk) return;
        t = clampT(t, n);
        if (d.end) {
          t = Math.max(t, mk.t);
          ed.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', d.index, { endT: t }), { ...g, select: { kind: 'eventMarker', index: d.index } });
        } else {
          if (typeof mk.endT === 'number') t = Math.min(t, mk.endT);
          ed.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', d.index, { t }), { ...g, select: { kind: 'eventMarker', index: d.index } });
        }
      } else if (d.kind === 'zoneEnd') {
        const key = d.zone === 'constraint' ? 'constraintZones' : 'pointTowardsZones';
        const z = pm.doc[key][d.index];
        if (!z) return;
        t = clampT(t, n);
        const patch = d.end === 'min' ? { minT: Math.min(t, z.maxT) } : { maxT: Math.max(t, z.minT) };
        ed.edit('path', pm.name, (p) => updateItem(p, key, d.index, patch), { ...g, select: { kind: d.zone === 'constraint' ? 'constraintZone' : 'pointTowardsZone', index: d.index } });
      } else {
        d.t1 = clampT(t, n);
      }
      return `t ${fmt(t, 2)}`;
    }
    case 'aim': {
      if (!pm || !disp) return;
      let q = toDoc(pm, { x: disp.x - d.dx, y: disp.y - d.dy });
      q = mv.shift ? snapDoc(m, pm, q, -1, marks) : { x: round3(q.x), y: round3(q.y) };
      ed.edit('path', pm.name, (p) => updateItem(p, 'pointTowardsZones', d.index, { x: q.x, y: q.y }), { ...g, select: { kind: 'pointTowardsZone', index: d.index } });
      return `Aim (${fmt(q.x)}, ${fmt(q.y)}) in`;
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
      let readout: string;
      if (d.kind === 'startPose') {
        const raw = { x: p.x - d.dx, y: p.y - d.dy };
        const q = snapProject(m, raw, mv.shift, marks);
        next = { ...shown, x: q.x, y: q.y };
        readout = `Start (${fmt(q.x)}, ${fmt(q.y)}) in`;
      } else {
        let r = angleBetween(shown, p);
        r = mv.shift ? snapAngleDeg(r) : Math.round(wrapDeg(r) * 10) / 10;
        next = { ...shown, rotationDeg: r };
        readout = `Rotation ${fmt(r, 0)}°`;
      }
      const stored = flip ? flipPose(flip, m.project.frame, S, next) : next;
      const rounded = { x: round3(stored.x), y: round3(stored.y), rotationDeg: Math.round(stored.rotationDeg * 10) / 10 };
      ed.edit('auto', am.name, (a) => ({ ...a, startingPose: rounded }), { ...g, select: { kind: 'startingPose' } });
      return readout;
    }
    case 'keepOutHandle': {
      const k = m.project.keepOut.find((x) => x.id === d.id);
      if (!k) return;
      const p = snapProject(m, m.pinv(mv.x, mv.y), mv.shift, marks);
      let shape = dragShapeHandle(k.shape, d.handle, p.x, p.y);
      if (d.handle.kind === 'rotate' && shape.type === 'rect' && mv.shift) shape = { ...shape, rotationDeg: snapAngleDeg(shape.rotationDeg) };
      shape = roundShape(shape);
      ed.editProject(withKeepOutShape(d.id, shape), { ...g, select: { kind: 'keepOut', id: d.id, vertex: d.handle.kind === 'vertex' ? d.handle.index : null } });
      return shapeReadout(shape);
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
      ed.editProject(withKeepOutShape(d.id, shape), { ...g, select: { kind: 'keepOut', id: d.id, vertex: null } });
      return shapeReadout(shape);
    }
    case 'draftRect':
    case 'draftCircle': {
      d.end = snapProject(m, m.pinv(mv.x, mv.y), mv.shift, marks);
      const dx = d.end.x - d.start.x;
      const dy = d.end.y - d.start.y;
      return d.kind === 'draftRect' ? `${fmt(Math.abs(dx))} × ${fmt(Math.abs(dy))} in` : `Radius ${fmt(Math.sqrt(dx * dx + dy * dy))} in`;
    }
  }
  return undefined;
}

/** Finishes an applied drag: adds the item it drew, or says what moved. */
export function endDrag(ed: EditHost, m: Model, drag: Drag) {
  const d = drag.d;
  switch (d.kind) {
    case 'draftRect':
      createKeepOut(ed, rectFromCorners(d.start, d.end, 1, 12));
      break;
    case 'draftCircle':
      createKeepOut(ed, circleFromDrag(d.start, d.end, 0.5, 6));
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
        ed.edit('path', pm.name, (p) => addConstraintZone(p, { name, minT: t0, maxT: t1, constraints: { ...base } }), { select: { kind: 'constraintZone', index } });
        ed.announce(`${name} added from t ${fmt(t0, 2)} to ${fmt(t1, 2)}`);
      } else {
        const name = nextName(
          pm.doc.pointTowardsZones.map((z) => z.name),
          'Aim',
        );
        // aim at the field center by default (drag the crosshair to change it)
        const c = fromPedro(pm.doc.frame, m.S, m.S / 2, m.S / 2);
        const index = pm.doc.pointTowardsZones.length;
        ed.edit('path', pm.name, (p) => addPointTowardsZone(p, { name, minT: t0, maxT: t1, x: round3(c.x), y: round3(c.y), offsetDeg: 0, mechanism: null }), { select: { kind: 'pointTowardsZone', index } });
        ed.announce(`${name} added from t ${fmt(t0, 2)} to ${fmt(t1, 2)}; drag the crosshair to aim`);
      }
      useAutoBuilder.getState().setTool('select');
      break;
    }
    case 'anchor': {
      const pm = m.pm;
      const w = pm?.doc.waypoints[d.index];
      if (pm && w && drag.edited) {
        ed.announce(`Waypoint ${d.index + 1} moved to (${fmt(w.anchor.x)}, ${fmt(w.anchor.y)})`);
        if (w.linkedName) propagateLinked(m, pm, w.linkedName, w.anchor);
      }
      break;
    }
    case 'control': {
      const w = m.pm?.doc.waypoints[d.index];
      if (w && drag.edited) ed.announce(`Waypoint ${d.index + 1} control handle moved`);
      break;
    }
    case 'rotKnob':
    case 'rotTarget': {
      const rt = m.pm?.doc.rotationTargets[d.index];
      if (rt && drag.edited) ed.announce(`Rotation target ${d.index + 1}: ${fmt(rt.rotationDeg, 0)}° at t ${fmt(rt.t, 2)}`);
      break;
    }
    case 'stateKnob': {
      const p = m.pm?.doc;
      if (p && drag.edited) ed.announce(`${d.which === 'start' ? 'Start' : 'End'} rotation ${fmt(d.which === 'start' ? p.idealStartingState.rotationDeg : p.goalEndState.rotationDeg, 0)}°`);
      break;
    }
    case 'marker': {
      const mk = m.pm?.doc.eventMarkers[d.index];
      if (mk && drag.edited) ed.announce(`${mk.name} at t ${fmt(d.end ? mk.endT ?? mk.t : mk.t, 2)}`);
      break;
    }
    case 'zoneEnd':
      if (drag.edited) ed.announce('Zone changed');
      break;
    case 'aim':
      if (drag.edited) ed.announce('Aim point moved');
      break;
    case 'keepOutHandle':
    case 'keepOutBody': {
      const k = m.project.keepOut.find((x) => x.id === d.id);
      if (k && drag.edited) ed.announce(`${k.name} changed`);
      break;
    }
    case 'startPose':
    case 'startPoseKnob':
      if (drag.edited) ed.announce('Starting pose changed');
      break;
  }
}

/** A linked waypoint moved: update the project's shared position and every other path linked to it. */
function propagateLinked(m: Model, pm: PathModel, name: string, at: KPoint) {
  const s = useAutoBuilder.getState();
  const S = m.S;
  const pos = convertPoint(pm.doc.frame, m.project.frame, S, at.x, at.y);
  const rounded = { x: round3(pos.x), y: round3(pos.y) };
  s.editProject((p) => {
    const cur = own(p.linkedWaypoints, name);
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

function shapeReadout(shape: KKeepOut['shape']): string {
  if (shape.type === 'circle') return `Center (${fmt(shape.cx)}, ${fmt(shape.cy)}) · radius ${fmt(shape.r)} in`;
  if (shape.type === 'rect') return `${fmt(shape.w)} × ${fmt(shape.h)} in · ${fmt(shape.rotationDeg, 0)}°`;
  return `${shape.points.length} corners`;
}
