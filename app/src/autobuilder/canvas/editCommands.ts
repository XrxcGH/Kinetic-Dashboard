// The field editor's edits that are not drags: adding items, nudging with the arrow keys, deleting, and stepping through
// the items, with the text the screen reader hears.
import type { KAuto, KKeepOut, KPath, KPoint, KProject } from '@shared/protocol';
import { translateShape } from '../math/editor';
import { sampleAt, timeAtT, wrapDeg } from '../math/trajectory';
import { round3 } from '../model';
import { addEventMarker, addRotationTarget, deleteWaypoint, LIST_KEY, nudgeWaypoint, removeItem, updateItem } from '../pathEdit';
import { fileKey, useAutoBuilder, type Selection } from '../store';
import type { ToScreen } from './draw';
import { fmt, type Model, type PathModel } from './editorModel';
import { clampInteriorT, clampT, flipDisp, flipDispRotation, keepOutFromShape, nextName, roundShape, setKeepOutShape, snapT, type DisplayFlip } from './geometry';

interface EditOpts {
  /** Edits with the same gesture id are one undo step. */
  gesture?: string;
  select?: Selection;
}

/** What the edits need from the controller: store edits that it tracks for undo, and the live region. */
export interface EditHost {
  edit(kind: 'path', name: string, recipe: (p: KPath) => KPath, opts: EditOpts): void;
  edit(kind: 'auto', name: string, recipe: (a: KAuto) => KAuto, opts: EditOpts): void;
  editProject(recipe: (p: KProject) => KProject, opts: EditOpts): void;
  announce(text: string): void;
}

/** Adds a rotation target or an event marker at t0 on the path, then leaves the tool. */
export function addOnPath(ed: EditHost, m: Model, pm: PathModel, tool: 'rotationTarget' | 'eventMarker', t0: number, shift: boolean) {
  const n = pm.doc.waypoints.length;
  if (tool === 'rotationTarget') {
    if (!pm.holonomic) {
      ed.announce('Rotation targets need a holonomic drivetrain');
      return;
    }
    const t = clampInteriorT(shift ? snapT(t0) : round3(t0), n);
    let rot = 0;
    if (pm.traj) rot = flipDispRotation(pm.dflip, sampleAt(pm.traj, timeAtT(pm.traj, t)).rotationDeg);
    const rotationDeg = Math.round(rot);
    const index = sortedIndex(pm.doc.rotationTargets, t);
    ed.edit('path', pm.name, (p) => addRotationTarget(p, { t, rotationDeg }), { select: { kind: 'rotationTarget', index } });
    ed.announce(`Rotation target added at t ${fmt(t, 2)}, ${rotationDeg}°`);
  } else {
    const t = clampT(shift ? snapT(t0) : round3(t0), n);
    const name = nextName(
      pm.doc.eventMarkers.map((x) => x.name),
      'Marker',
    );
    const index = sortedIndex(pm.doc.eventMarkers, t);
    ed.edit('path', pm.name, (p) => addEventMarker(p, { name, t, command: null }), { select: { kind: 'eventMarker', index } });
    ed.announce(`${name} added at t ${fmt(t, 2)}`);
  }
  m.s.setTool('select');
}

/** Where an item at t goes in a list sorted by t (after equal ones). */
function sortedIndex(list: { t: number }[], t: number): number {
  let i = list.length;
  while (i > 0 && list[i - 1].t > t) i--;
  return i;
}

/** Adds a no-go area with this shape, then leaves the tool. */
export function createKeepOut(ed: EditHost, shape: KKeepOut['shape']) {
  const s = useAutoBuilder.getState();
  const k = keepOutFromShape(s.project.keepOut, shape);
  ed.editProject((p) => ({ ...p, keepOut: [...p.keepOut, k] }), { select: { kind: 'keepOut', id: k.id, vertex: null } });
  s.setTool('select');
  ed.announce(`${k.name} added`);
}

/** The project edit that gives a no-go area a new shape. */
export const withKeepOutShape = (id: string, shape: KKeepOut['shape']) => (pr: KProject): KProject => {
  const keepOut = setKeepOutShape(pr.keepOut, id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn);
  return keepOut === pr.keepOut ? pr : { ...pr, keepOut };
};

/** Field-frame delta (file or project frame) for a screen direction, `step` inches long. */
function screenDelta(scr: ToScreen, inv: (x: number, y: number) => KPoint, at: KPoint, dir: [number, number], step: number, dflip?: DisplayFlip): KPoint {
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

function roundWaypoint(p: KPath, i: number): KPath {
  const w = p.waypoints[i];
  if (!w) return p;
  const rp = (q: KPoint | null) => (q ? { x: round3(q.x), y: round3(q.y) } : null);
  const waypoints = p.waypoints.slice();
  waypoints[i] = { ...w, anchor: rp(w.anchor)!, prevControl: rp(w.prevControl), nextControl: rp(w.nextControl) };
  return { ...p, waypoints };
}

/** Arrow keys: moves the selected item one step (`big` with Shift) in a screen direction. */
export function nudge(ed: EditHost, m: Model, sel: Selection, dir: [number, number], big: boolean, opts: EditOpts) {
  const tile = m.S / m.tiles;
  const step = big ? tile : 0.5;
  const pm = m.pm;
  const tStep = big ? 0.25 : 0.05;
  const along = dir[0];
  switch (sel.kind) {
    case 'waypoint': {
      if (!pm) return;
      const w = pm.doc.waypoints[sel.index];
      if (!w) return;
      if (w.locked) {
        ed.announce(`Waypoint ${sel.index + 1} is locked`);
        return;
      }
      const at = sel.handle === 'anchor' ? w.anchor : sel.handle === 'prev' ? w.prevControl : w.nextControl;
      if (!at) return;
      const dlt = screenDelta(pm.scr, pm.inv, at, dir, step, pm.dflip);
      ed.edit('path', pm.name, (p) => roundWaypoint(nudgeWaypoint(p, sel.index, sel.handle, dlt.x, dlt.y), sel.index), { ...opts, select: sel });
      const nw = useAutoBuilder.getState().files[fileKey('path', pm.name)]?.doc as KPath | undefined;
      const np = nw?.waypoints[sel.index];
      if (np) ed.announce(`Waypoint ${sel.index + 1} at (${fmt(np.anchor.x)}, ${fmt(np.anchor.y)})`);
      return;
    }
    case 'rotationTarget': {
      if (!pm) return;
      const rt = pm.doc.rotationTargets[sel.index];
      if (!rt) return;
      if (along) {
        const t = clampInteriorT(round3(rt.t + along * tStep), pm.doc.waypoints.length);
        ed.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', sel.index, { t }), { ...opts, select: sel });
        ed.announce(`t ${fmt(t, 2)}`);
      } else {
        const r = Math.round(wrapDeg(rt.rotationDeg - dir[1] * (big ? 15 : 1)) * 10) / 10;
        ed.edit('path', pm.name, (p) => updateItem(p, 'rotationTargets', sel.index, { rotationDeg: r }), { ...opts, select: sel });
        ed.announce(`${fmt(r, 0)}°`);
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
      ed.edit('path', pm.name, (p) => updateItem(p, 'eventMarkers', sel.index, typeof endT === 'number' ? { t, endT } : { t }), { ...opts, select: sel });
      ed.announce(`${mk.name} at t ${fmt(t, 2)}`);
      return;
    }
    case 'constraintZone':
    case 'pointTowardsZone': {
      if (!pm) return;
      const key = sel.kind === 'constraintZone' ? 'constraintZones' : 'pointTowardsZones';
      const z = pm.doc[key][sel.index];
      if (!z) return;
      if (sel.kind === 'pointTowardsZone' && !along) {
        const aim = z as { x: number; y: number };
        const dlt = screenDelta(pm.scr, pm.inv, aim, dir, step, pm.dflip);
        ed.edit('path', pm.name, (p) => updateItem(p, 'pointTowardsZones', sel.index, { x: round3(aim.x + dlt.x), y: round3(aim.y + dlt.y) }), { ...opts, select: sel });
        ed.announce('Aim point moved');
        return;
      }
      if (!along) return;
      const n = pm.doc.waypoints.length;
      const shift = Math.max(-z.minT, Math.min(n - 1 - z.maxT, along * tStep));
      ed.edit('path', pm.name, (p) => updateItem(p, key, sel.index, { minT: round3(z.minT + shift), maxT: round3(z.maxT + shift) }), { ...opts, select: sel });
      ed.announce(`${z.name} from t ${fmt(z.minT + shift, 2)} to ${fmt(z.maxT + shift, 2)}`);
      return;
    }
    case 'keepOut': {
      const k = m.project.keepOut.find((x) => x.id === sel.id);
      if (!k) return;
      const c = k.shape.type === 'polygon' ? k.shape.points[sel.vertex ?? 0] ?? k.shape.points[0] : { x: k.shape.cx, y: k.shape.cy };
      const dlt = screenDelta(m.pscr, m.pinv, c, dir, step);
      let shape: KKeepOut['shape'];
      if (k.shape.type === 'polygon' && sel.vertex !== null && k.shape.points[sel.vertex]) {
        const points = k.shape.points.slice();
        points[sel.vertex] = { x: points[sel.vertex].x + dlt.x, y: points[sel.vertex].y + dlt.y };
        shape = { type: 'polygon', points };
      } else shape = translateShape(k.shape, dlt.x, dlt.y);
      shape = roundShape(shape);
      ed.editProject(withKeepOutShape(k.id, shape), { ...opts, select: sel });
      ed.announce(`${k.name} moved`);
      return;
    }
    case 'startingPose': {
      const am = m.am;
      const sp = am?.doc.startingPose;
      if (!am || !sp) return;
      const flip = m.flipping ? m.project.allianceFlip : null;
      const dflip: DisplayFlip | undefined = flip ? { flip, frame: m.project.frame, S: m.S } : undefined;
      const dlt = screenDelta(m.pscr, m.pinv, sp, dir, step, dflip);
      ed.edit('auto', am.name, (a) => ({ ...a, startingPose: { ...sp, x: round3(sp.x + dlt.x), y: round3(sp.y + dlt.y) } }), { ...opts, select: sel });
      ed.announce('Starting pose moved');
      return;
    }
    default:
      return;
  }
}

export function deleteSelection(ed: EditHost, m: Model, sel: Selection) {
  const pm = m.pm;
  const none: Selection = { kind: 'none' };
  switch (sel.kind) {
    case 'waypoint': {
      if (!pm) return;
      if (pm.doc.waypoints.length <= 2) {
        ed.announce('A path needs at least two waypoints');
        return;
      }
      ed.edit('path', pm.name, (p) => deleteWaypoint(p, sel.index), { select: none });
      ed.announce(`Waypoint ${sel.index + 1} deleted`);
      return;
    }
    case 'rotationTarget':
    case 'eventMarker':
    case 'constraintZone':
    case 'pointTowardsZone': {
      if (!pm) return;
      const key = LIST_KEY[sel.kind];
      const label = { rotationTarget: 'Rotation target', eventMarker: 'Event marker', constraintZone: 'Constraint zone', pointTowardsZone: 'Point-towards zone' }[sel.kind];
      ed.edit('path', pm.name, (p) => removeItem(p, key, sel.index), { select: none });
      ed.announce(`${label} ${sel.index + 1} deleted`);
      return;
    }
    case 'keepOut': {
      const k = m.project.keepOut.find((x) => x.id === sel.id);
      if (!k) return;
      if (sel.vertex !== null && k.shape.type === 'polygon' && k.shape.points.length > 3) {
        const points = k.shape.points.filter((_, i) => i !== sel.vertex);
        const shape: KKeepOut['shape'] = { type: 'polygon', points };
        ed.editProject((pr) => ({ ...pr, keepOut: setKeepOutShape(pr.keepOut, k.id, shape, pr.allianceFlip, pr.frame, pr.fieldSizeIn) }), { select: { kind: 'keepOut', id: k.id, vertex: null } });
        ed.announce(`Corner ${sel.vertex + 1} of ${k.name} deleted`);
        return;
      }
      ed.editProject((pr) => ({ ...pr, keepOut: pr.keepOut.filter((x) => x.id !== k.id) }), { select: none });
      ed.announce(`${k.name} deleted`);
      return;
    }
    case 'startingPose': {
      const am = m.am;
      if (!am || !am.doc.startingPose) return;
      ed.edit('auto', am.name, (a) => ({ ...a, startingPose: null }), { select: none });
      ed.announce('Starting pose reset to the first path');
      return;
    }
    default:
      m.s.select(none);
  }
}

/** Selects the next (1) or previous (-1) item of the open file and the no-go areas. */
export function cycleSelection(ed: EditHost, m: Model, dir: 1 | -1) {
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
  ed.announce(describeSelection(m, next));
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
