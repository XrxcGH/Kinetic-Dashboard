// Pure edit operations on paths and command trees (AUTO-DESIGN.md 6.4).  Canvas and panels both use these through
// store.editPath / editAuto; never mutate documents in place.  Test-importable.  Owner: math agent.
// Every operation returns the SAME object when nothing changes (no history entry).
import type { AllianceColor, KCommandNode, KConstraintZone, KEventMarker, KPath, KPoint, KPointTowardsZone, KProject, KRotationTarget, KWaypoint } from '@shared/protocol';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { segmentControls, splitBezier } from './math/trajectory.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { convertPoint, flipPoint, flipsFor } from './math/frames.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { findPath } from './math/pathfind.ts';

const len = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r3p = (p: KPoint | null): KPoint | null => (p ? { x: r3(p.x), y: r3(p.y) } : null);

/** Applies a t mapping to every t-valued field (rotation targets, markers incl. endT, zones). */
function remapTs(p: KPath, map: (t: number) => number): Pick<KPath, 'rotationTargets' | 'eventMarkers' | 'constraintZones' | 'pointTowardsZones'> {
  return {
    rotationTargets: p.rotationTargets.map((r) => ({ ...r, t: map(r.t) })),
    eventMarkers: p.eventMarkers.map((m) => {
      const out = { ...m, t: map(m.t) };
      if (typeof m.endT === 'number') out.endT = map(m.endT);
      return out;
    }),
    constraintZones: p.constraintZones.map((z) => ({ ...z, minT: map(z.minT), maxT: map(z.maxT) })),
    pointTowardsZones: p.pointTowardsZones.map((z) => ({ ...z, minT: map(z.minT), maxT: map(z.maxT) })),
  };
}
const add = (p: KPoint, dx: number, dy: number): KPoint => ({ x: p.x + dx, y: p.y + dy });

function withWaypoint(p: KPath, i: number, w: KWaypoint): KPath {
  const waypoints = p.waypoints.slice();
  waypoints[i] = w;
  return { ...p, waypoints };
}

/** Moves anchor i (its controls move with it).  Locked waypoints do not move. */
export function moveAnchor(p: KPath, i: number, x: number, y: number): KPath {
  const w = p.waypoints[i];
  if (!w || w.locked) return p;
  const dx = x - w.anchor.x;
  const dy = y - w.anchor.y;
  if (dx === 0 && dy === 0) return p;
  return withWaypoint(p, i, {
    ...w,
    anchor: { x, y },
    prevControl: w.prevControl ? add(w.prevControl, dx, dy) : null,
    nextControl: w.nextControl ? add(w.nextControl, dx, dy) : null,
  });
}

/**
 * Moves a control handle.  Unless breakSymmetry, the opposite control turns to the mirrored DIRECTION and keeps its own
 * length (so the path stays smooth through the waypoint).
 */
export function moveControl(p: KPath, i: number, which: 'prev' | 'next', x: number, y: number, opts: { breakSymmetry: boolean }): KPath {
  const w = p.waypoints[i];
  if (!w || w.locked) return p;
  if (which === 'prev' && i === 0) return p;
  if (which === 'next' && i === p.waypoints.length - 1) return p;
  const moved: KWaypoint = { ...w, [which === 'prev' ? 'prevControl' : 'nextControl']: { x, y } };
  const other = which === 'prev' ? w.nextControl : w.prevControl;
  if (!opts.breakSymmetry && other) {
    const dl = len(x - w.anchor.x, y - w.anchor.y);
    const ol = len(other.x - w.anchor.x, other.y - w.anchor.y);
    if (dl > 1e-9) {
      const ux = (w.anchor.x - x) / dl;
      const uy = (w.anchor.y - y) / dl;
      const o = { x: w.anchor.x + ux * ol, y: w.anchor.y + uy * ol };
      if (which === 'prev') moved.nextControl = o;
      else moved.prevControl = o;
    }
  }
  return withWaypoint(p, i, moved);
}

/** Rotates both controls about the anchor so the travel heading is headingDeg (lengths kept; 1/3 tile when missing). */
export function setHeading(p: KPath, i: number, headingDeg: number): KPath {
  const w = p.waypoints[i];
  if (!w || w.locked) return p;
  const r = (headingDeg * Math.PI) / 180;
  const ux = Math.cos(r);
  const uy = Math.sin(r);
  const lp = w.prevControl ? len(w.prevControl.x - w.anchor.x, w.prevControl.y - w.anchor.y) : 0;
  const ln = w.nextControl ? len(w.nextControl.x - w.anchor.x, w.nextControl.y - w.anchor.y) : 0;
  return withWaypoint(p, i, {
    ...w,
    prevControl: i === 0 ? null : add(w.anchor, -ux * (lp || 8), -uy * (lp || 8)),
    nextControl: i === p.waypoints.length - 1 ? null : add(w.anchor, ux * (ln || 8), uy * (ln || 8)),
  });
}

/** Sets one control's distance from the anchor (keeps its direction; along the heading when it had none). */
export function setControlLength(p: KPath, i: number, which: 'prev' | 'next', lengthIn: number): KPath {
  const w = p.waypoints[i];
  if (!w || w.locked) return p;
  const c = which === 'prev' ? w.prevControl : w.nextControl;
  if ((which === 'prev' && i === 0) || (which === 'next' && i === p.waypoints.length - 1)) return p;
  let ux = 1;
  let uy = 0;
  if (c && len(c.x - w.anchor.x, c.y - w.anchor.y) > 1e-9) {
    const l = len(c.x - w.anchor.x, c.y - w.anchor.y);
    ux = (c.x - w.anchor.x) / l;
    uy = (c.y - w.anchor.y) / l;
  } else {
    const o = which === 'prev' ? w.nextControl : w.prevControl;
    if (o && len(o.x - w.anchor.x, o.y - w.anchor.y) > 1e-9) {
      const l = len(o.x - w.anchor.x, o.y - w.anchor.y);
      ux = -(o.x - w.anchor.x) / l;
      uy = -(o.y - w.anchor.y) / l;
    }
  }
  const pt = add(w.anchor, ux * lengthIn, uy * lengthIn);
  return withWaypoint(p, i, { ...w, [which === 'prev' ? 'prevControl' : 'nextControl']: pt });
}

/** Appends a waypoint at (x, y); controls at 1/3 of the new chord. */
export function addWaypointAtEnd(p: KPath, x: number, y: number): KPath {
  const last = p.waypoints[p.waypoints.length - 1];
  const dx = (x - last.anchor.x) / 3;
  const dy = (y - last.anchor.y) / 3;
  const waypoints = p.waypoints.slice(0, -1);
  waypoints.push({ ...last, nextControl: add(last.anchor, dx, dy) });
  waypoints.push({ anchor: { x, y }, prevControl: { x: x - dx, y: y - dy }, nextControl: null });
  return { ...p, waypoints };
}

/** Inserts a waypoint at t (de Casteljau split; shape kept) and shifts later t values by +1. */
// Items inside the split segment keep their exact position on the curve (the split reparametrizes linearly in u);
// items in later segments shift by +1.  t at (or within 1e-6 of) an existing waypoint changes nothing.
export function insertWaypoint(p: KPath, t: number): KPath {
  const n = p.waypoints.length;
  if (!Number.isFinite(t) || t <= 0 || t >= n - 1) return p;
  const i = Math.min(Math.floor(t), n - 2);
  const u = t - i;
  if (u <= 1e-6 || u >= 1 - 1e-6) return p;
  const [left, right] = splitBezier(segmentControls(p, i), u);
  const a = p.waypoints[i];
  const b = p.waypoints[i + 1];
  const waypoints = p.waypoints.slice();
  waypoints[i] = { ...a, nextControl: a.nextControl ? r3p(left[1]) : null };
  waypoints[i + 1] = { ...b, prevControl: b.prevControl ? r3p(right[2]) : null };
  waypoints.splice(i + 1, 0, { anchor: r3p(left[3])!, prevControl: r3p(left[2]), nextControl: r3p(right[1]) });
  const map = (x: number) => {
    if (x <= i) return x;
    if (x >= i + 1) return x + 1;
    const v = x - i;
    return v <= u ? i + v / u : i + 1 + (v - u) / (1 - u);
  };
  return { ...p, waypoints, ...remapTs(p, map) };
}

/**
 * Deletes waypoint i (at least 2 remain).  Interior: the two segments around it become one, so t in [i − 1, i + 1]
 * compresses linearly to [i − 1, i] and later t shift by −1.  First/last: t inside the removed segment clamp to the new
 * end, later t shift by −1.
 */
export function deleteWaypoint(p: KPath, i: number): KPath {
  const n = p.waypoints.length;
  if (n <= 2 || i < 0 || i >= n) return p;
  const waypoints = p.waypoints.filter((_, k) => k !== i);
  waypoints[0] = { ...waypoints[0], prevControl: null };
  waypoints[waypoints.length - 1] = { ...waypoints[waypoints.length - 1], nextControl: null };
  let map: (t: number) => number;
  if (i === 0) map = (t) => Math.max(0, t - 1);
  else if (i === n - 1) map = (t) => Math.min(n - 2, t);
  else map = (t) => (t <= i - 1 ? t : t >= i + 1 ? t - 1 : i - 1 + (t - (i - 1)) / 2);
  return { ...p, waypoints, ...remapTs(p, map) };
}

/** Moves the selected item by (dx, dy) inches (anchors, controls, point-towards targets). */
export function nudgeWaypoint(p: KPath, i: number, handle: 'anchor' | 'prev' | 'next', dx: number, dy: number): KPath {
  const w = p.waypoints[i];
  if (!w) return p;
  if (handle === 'anchor') return moveAnchor(p, i, w.anchor.x + dx, w.anchor.y + dy);
  const c = handle === 'prev' ? w.prevControl : w.nextControl;
  return c ? moveControl(p, i, handle, c.x + dx, c.y + dy, { breakSymmetry: false }) : p;
}

/** Links waypoint i to a project-level linked position (null = unlink). */
// Linking moves the anchor (and its controls) to project.linkedWaypoints[name] when that exists (project frame,
// converted to the path frame); the link wins over `locked`.
export function setLinked(p: KPath, i: number, name: string | null, project: KProject): KPath {
  const w = p.waypoints[i];
  if (!w) return p;
  if ((w.linkedName ?? null) === (name || null)) return p;
  let nw: KWaypoint = { ...w };
  if (name) {
    nw.linkedName = name;
    const at = project.linkedWaypoints[name];
    if (at) {
      const q = convertPoint(project.frame, p.frame, project.fieldSizeIn, at.x, at.y);
      const dx = q.x - w.anchor.x;
      const dy = q.y - w.anchor.y;
      nw = {
        ...nw,
        anchor: { x: q.x, y: q.y },
        prevControl: w.prevControl ? add(w.prevControl, dx, dy) : null,
        nextControl: w.nextControl ? add(w.nextControl, dx, dy) : null,
      };
    }
  } else delete nw.linkedName;
  return withWaypoint(p, i, nw);
}

/** Moves every waypoint linked to `name` in all paths; returns only the changed paths. */
export function applyLinkedMove(paths: Record<string, KPath>, name: string, x: number, y: number): Record<string, KPath> {
  // Linked positions move even when a waypoint is locked (the link is the stronger rule).
  const out: Record<string, KPath> = {};
  for (const [k, p] of Object.entries(paths)) {
    let changed = false;
    const waypoints = p.waypoints.map((w) => {
      if (w.linkedName !== name) return w;
      const dx = x - w.anchor.x;
      const dy = y - w.anchor.y;
      if (dx === 0 && dy === 0) return w;
      changed = true;
      return {
        ...w,
        anchor: { x, y },
        prevControl: w.prevControl ? add(w.prevControl, dx, dy) : null,
        nextControl: w.nextControl ? add(w.nextControl, dx, dy) : null,
      };
    });
    if (changed) out[k] = { ...p, waypoints };
  }
  return out;
}

// ---- list items (kept sorted by t where it applies)

function sortedInsert<T extends { t: number }>(list: T[], item: T): T[] {
  const out = list.slice();
  let i = out.length;
  while (i > 0 && out[i - 1].t > item.t) i--;
  out.splice(i, 0, item);
  return out;
}
export const addRotationTarget = (p: KPath, r: KRotationTarget): KPath => ({ ...p, rotationTargets: sortedInsert(p.rotationTargets, r) });
export const addEventMarker = (p: KPath, m: KEventMarker): KPath => ({ ...p, eventMarkers: sortedInsert(p.eventMarkers, m) });
export const addConstraintZone = (p: KPath, z: KConstraintZone): KPath => ({ ...p, constraintZones: [...p.constraintZones, z] });
export const addPointTowardsZone = (p: KPath, z: KPointTowardsZone): KPath => ({ ...p, pointTowardsZones: [...p.pointTowardsZones, z] });

type ListKey = 'rotationTargets' | 'eventMarkers' | 'constraintZones' | 'pointTowardsZones';
export function updateItem<K extends ListKey>(p: KPath, key: K, index: number, patch: Partial<KPath[K][number]>): KPath {
  const list = p[key] as KPath[K][number][];
  if (!list[index]) return p;
  const next = list.slice();
  next[index] = { ...list[index], ...patch };
  return { ...p, [key]: next };
}
export function removeItem(p: KPath, key: ListKey, index: number): KPath {
  const list = p[key] as unknown[];
  if (index < 0 || index >= list.length) return p;
  return { ...p, [key]: list.filter((_, i) => i !== index) };
}

/**
 * Replaces the waypoints between iFrom and iTo with a route around the no-go areas (design 2.15).  The endpoints keep
 * their anchors (and their outer controls); iFrom's next control and iTo's prev control come from the fit.  When
 * `alliance` drives the flipped path, the endpoints are flipped, routed against that alliance's keep-outs, and the
 * result flipped back.  t inside the span is rescaled linearly; later t shift by the change in waypoint count.
 * Coordinates are rounded to 3 decimals (editor rule).
 */
export function routeAround(p: KPath, iFrom: number, iTo: number, project: KProject, alliance: AllianceColor): { path: KPath; warning: string | null; error: string | null } {
  const n = p.waypoints.length;
  let a = Math.min(iFrom, iTo);
  let b = Math.max(iFrom, iTo);
  if (a < 0 || b >= n || a === b) return { path: p, warning: null, error: 'Select two different waypoints' };
  a = Math.floor(a);
  b = Math.floor(b);
  for (let k = a + 1; k < b; k++) {
    if (p.waypoints[k].locked || p.waypoints[k].linkedName) return { path: p, warning: null, error: 'Unlock or unlink the waypoints in between first' };
  }
  const S = project.fieldSizeIn;
  const flip = flipsFor(project, alliance);
  // path frame -> (flipped) -> project frame
  const toProj = (q: KPoint): KPoint => {
    const f = flip ? flipPoint(project.allianceFlip, p.frame, S, q.x, q.y) : q;
    return convertPoint(p.frame, project.frame, S, f.x, f.y);
  };
  const fromProj = (q: KPoint): KPoint => {
    const c = convertPoint(project.frame, p.frame, S, q.x, q.y);
    return flip ? flipPoint(project.allianceFlip, p.frame, S, c.x, c.y) : c;
  };
  const s = toProj(p.waypoints[a].anchor);
  const g = toProj(p.waypoints[b].anchor);
  const res = findPath({ start: { x: s.x, y: s.y, rotationDeg: 0 }, goal: { x: g.x, y: g.y, rotationDeg: 0 }, project, alliance, autoPeriod: true });
  if (res.error) return { path: p, warning: null, error: res.error };
  const fit = res.waypoints.map((w) => ({
    anchor: fromProj(w.anchor),
    prevControl: w.prevControl ? fromProj(w.prevControl) : null,
    nextControl: w.nextControl ? fromProj(w.nextControl) : null,
  }));
  const m = fit.length - 1;
  const first = p.waypoints[a];
  const last = p.waypoints[b];
  const middle: KWaypoint[] = fit.slice(1, m).map((w) => ({ anchor: r3p(w.anchor)!, prevControl: r3p(w.prevControl), nextControl: r3p(w.nextControl) }));
  const waypoints = [
    ...p.waypoints.slice(0, a),
    { ...first, nextControl: r3p(fit[0].nextControl) },
    ...middle,
    { ...last, prevControl: r3p(fit[m].prevControl) },
    ...p.waypoints.slice(b + 1),
  ];
  const span = b - a;
  const map = (t: number) => (t <= a ? t : t >= b ? t + (m - span) : a + ((t - a) * m) / span);
  return { path: { ...p, waypoints, ...remapTs(p, map) }, warning: res.warning, error: null };
}

// ---- command trees (index paths as in math/timeline.ts)

type Group = Extract<KCommandNode, { children: KCommandNode[] }>;
const isGroup = (n: KCommandNode): n is Group => n.type === 'sequential' || n.type === 'parallel' || n.type === 'race' || n.type === 'deadline';

/** Returns a copy of the tree with the node at `path` replaced by fn(node) (null = removed). */
function mapAt(root: KCommandNode, path: number[], fn: (n: KCommandNode) => KCommandNode | null): KCommandNode {
  if (!path.length) return fn(root) ?? root;
  if (!isGroup(root)) return root;
  const [i, ...rest] = path;
  const child = root.children[i];
  if (!child) return root;
  const children = root.children.slice();
  if (rest.length) children[i] = mapAt(child, rest, fn);
  else {
    const r = fn(child);
    if (r) children[i] = r;
    else children.splice(i, 1);
  }
  return { type: root.type, children };
}

export function insertCommand(root: KCommandNode, parent: number[], index: number, cmd: KCommandNode): KCommandNode {
  return mapAt(root, parent, (n) => {
    if (!isGroup(n)) return n;
    const children = n.children.slice();
    children.splice(Math.max(0, Math.min(index, children.length)), 0, cmd);
    return { type: n.type, children };
  });
}

export function removeCommand(root: KCommandNode, node: number[]): KCommandNode {
  return node.length ? mapAt(root, node, () => null) : root;
}

export function replaceCommand(root: KCommandNode, node: number[], cmd: KCommandNode): KCommandNode {
  return mapAt(root, node, () => cmd);
}

/** Moves a node to (toParent, toIndex); toParent/toIndex refer to the tree BEFORE the removal. */
// Refused (same root returned): moving the root, moving a node into itself or its own subtree, a missing node, a
// target that is not a group, and moves that land in the same place.
export function moveCommand(root: KCommandNode, from: number[], toParent: number[], toIndex: number): KCommandNode {
  if (!from.length) return root;
  if (toParent.length >= from.length && from.every((v, i) => toParent[i] === v)) return root;
  const node = nodeAt(root, from);
  const target = nodeAt(root, toParent);
  if (!node || !target || !isGroup(target)) return root;
  const d = from.length - 1;
  const fi = from[d];
  const sameParent = toParent.length === d && toParent.every((v, i) => from[i] === v);
  let index = Math.max(0, Math.min(toIndex, target.children.length));
  if (sameParent) {
    if (index === fi || index === fi + 1) return root;
    if (index > fi) index -= 1;
  }
  const parent = toParent.slice();
  if (parent.length > d && from.slice(0, d).every((v, i) => parent[i] === v) && parent[d] > fi) parent[d] -= 1;
  return insertCommand(removeCommand(root, from), parent, index, node);
}

function nodeAt(root: KCommandNode, path: number[]): KCommandNode | null {
  let n: KCommandNode = root;
  for (const i of path) {
    if (!isGroup(n) || !n.children[i]) return null;
    n = n.children[i];
  }
  return n;
}

export function renamePathRefs(root: KCommandNode, from: string, to: string): KCommandNode {
  if (root.type === 'path') return root.path === from ? { type: 'path', path: to } : root;
  if (!isGroup(root)) return root;
  let changed = false;
  const children = root.children.map((c) => {
    const n = renamePathRefs(c, from, to);
    if (n !== c) changed = true;
    return n;
  });
  return changed ? { type: root.type, children } : root;
}
