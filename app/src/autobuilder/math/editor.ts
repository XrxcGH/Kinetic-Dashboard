// Editor geometry helpers for the field canvas: hit-testing distances, nearest point on a path, keep-out handles,
// snapping (0.5 in grid, tile seams, other anchors' x/y guidelines, 15° angles), and coordinate rounding.  Pure and
// test-importable (no DOM).  All coordinates are in ONE frame chosen by the caller (normally the file/project frame);
// tolerances are in the same units (convert screen pixels to inches with the view scale first).
import type { AutoFrame, KKeepOutShape, KPoint } from '@shared/protocol';
import type { PathSampling } from './trajectory';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { pointInPolygon, segDist, shapePolygon } from './collision.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { fromPedro } from './frames.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { DEG, RAD2DEG, wrapDeg } from './trajectory.ts';

export const SNAP_GRID_IN = 0.5;
export const SNAP_ANGLE_DEG = 15;
/** Hit radius for the path curve (px) and the guideline snap distance (px) from the design (6.6). */
export const CURVE_HIT_PX = 6;
export const GUIDE_SNAP_PX = 6;

/** Rounds a coordinate the way the editor writes it (3 decimals). */
export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
export function roundPoint(p: KPoint): KPoint {
  return { x: round3(p.x), y: round3(p.y) };
}

export function distance(a: KPoint, b: KPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Distance from p to segment ab plus the closest point and its parameter f in [0, 1]. */
export function closestOnSegment(p: KPoint, a: KPoint, b: KPoint): { x: number; y: number; f: number; dist: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  let f = l2 < 1e-18 ? 0 : ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2;
  f = f < 0 ? 0 : f > 1 ? 1 : f;
  const x = a.x + f * abx;
  const y = a.y + f * aby;
  return { x, y, f, dist: distance(p, { x, y }) };
}

export interface NearestOnPath {
  /** Waypoint t of the closest point (linear between samples). */
  t: number;
  distIn: number;
  x: number;
  y: number;
  /** Distance from the query point. */
  dist: number;
  /** Index of the sample that starts the closest chord. */
  index: number;
}

/** Closest point of the sampled curve to (x, y) (for curve hit-tests, double-click insert, and dragging along). */
export function nearestOnSampling(sm: PathSampling, x: number, y: number): NearestOnPath {
  const s = sm.samples;
  const p = { x, y };
  let best: NearestOnPath = { t: s[0].t, distIn: s[0].distIn, x: s[0].x, y: s[0].y, dist: distance(p, s[0]), index: 0 };
  for (let k = 0; k + 1 < s.length; k++) {
    const c = closestOnSegment(p, s[k], s[k + 1]);
    if (c.dist < best.dist) {
      best = { t: s[k].t + c.f * (s[k + 1].t - s[k].t), distIn: s[k].distIn + c.f * (s[k + 1].distIn - s[k].distIn), x: c.x, y: c.y, dist: c.dist, index: k };
    }
  }
  return best;
}

/** Closest point of a flat polyline [x0, y0, x1, y1, ...]; index = the segment's first point. */
export function nearestOnPolyline(pts: number[], x: number, y: number): { index: number; f: number; x: number; y: number; dist: number } | null {
  if (pts.length < 2) return null;
  const p = { x, y };
  if (pts.length < 4) return { index: 0, f: 0, x: pts[0], y: pts[1], dist: distance(p, { x: pts[0], y: pts[1] }) };
  let best: { index: number; f: number; x: number; y: number; dist: number } | null = null;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const c = closestOnSegment(p, { x: pts[i], y: pts[i + 1] }, { x: pts[i + 2], y: pts[i + 3] });
    if (!best || c.dist < best.dist) best = { index: i / 2, f: c.f, x: c.x, y: c.y, dist: c.dist };
  }
  return best;
}

// ---- hit-testing

export interface HitCandidate<T> {
  item: T;
  x: number;
  y: number;
  /** Hit radius (same units as x, y). */
  radius: number;
  /** Lower = wins (design 6.6: handles 0 > anchors 1 > rotation knobs 2 > markers/zone handles 3 > keep-out vertices 4). */
  priority: number;
}

/** The candidate under (x, y): the best priority among those within their radius, then the nearest, then list order. */
export function pickHit<T>(cands: HitCandidate<T>[], x: number, y: number): T | null {
  let best: HitCandidate<T> | null = null;
  let bestD = Infinity;
  for (const c of cands) {
    const dx = c.x - x;
    const dy = c.y - y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > c.radius) continue;
    if (!best || c.priority < best.priority || (c.priority === best.priority && d < bestD)) {
      best = c;
      bestD = d;
    }
  }
  return best ? best.item : null;
}

/** True when p is inside the shape (keep-out body hit-test). */
export function pointInShape(p: KPoint, shape: KKeepOutShape): boolean {
  if (shape.type === 'circle') return distance(p, { x: shape.cx, y: shape.cy }) <= shape.r;
  return pointInPolygon(p, shapePolygon(shape)!);
}

/** Distance from p to the shape's outline (for outline hit-tests; 0 means on the edge). */
export function distanceToOutline(p: KPoint, shape: KKeepOutShape): number {
  if (shape.type === 'circle') return Math.abs(distance(p, { x: shape.cx, y: shape.cy }) - shape.r);
  const poly = shapePolygon(shape)!;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

export type KeepOutHandle =
  | { kind: 'vertex'; index: number; x: number; y: number }
  | { kind: 'center'; x: number; y: number }
  | { kind: 'radius'; x: number; y: number }
  | { kind: 'rotate'; x: number; y: number };

/**
 * Drag handles of a keep-out shape: rect = 4 corners (design 2.14 order) + center + rotation knob (`knobIn` beyond the
 * +w/2 edge midpoint, along the rect's x axis); circle = center + radius handle (on +x); polygon = vertices + centroid.
 */
export function keepOutHandles(shape: KKeepOutShape, knobIn = 6): KeepOutHandle[] {
  if (shape.type === 'circle') {
    return [
      { kind: 'center', x: shape.cx, y: shape.cy },
      { kind: 'radius', x: shape.cx + shape.r, y: shape.cy },
    ];
  }
  const poly = shapePolygon(shape)!;
  const out: KeepOutHandle[] = poly.map((p, index) => ({ kind: 'vertex', index, x: p.x, y: p.y }));
  if (shape.type === 'rect') {
    const r = shape.rotationDeg * DEG;
    const d = shape.w / 2 + knobIn;
    out.push({ kind: 'center', x: shape.cx, y: shape.cy });
    out.push({ kind: 'rotate', x: shape.cx + d * Math.cos(r), y: shape.cy + d * Math.sin(r) });
  } else {
    const c = polygonCentroid(poly);
    out.push({ kind: 'center', x: c.x, y: c.y });
  }
  return out;
}

/** Area centroid of a simple polygon (vertex average when the area is ~0). */
export function polygonCentroid(poly: KPoint[]): KPoint {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Moves a whole shape by (dx, dy). */
export function translateShape(shape: KKeepOutShape, dx: number, dy: number): KKeepOutShape {
  if (shape.type === 'polygon') return { type: 'polygon', points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy };
}

/**
 * Applies a handle drag to a shape (new handle position (x, y)).  Rect corners resize symmetrically about the center
 * in the rect's own axes (min 1 in); the rotation knob sets rotationDeg; circle radius min 0.5 in.
 */
export function dragShapeHandle(shape: KKeepOutShape, handle: KeepOutHandle, x: number, y: number): KKeepOutShape {
  if (handle.kind === 'center') {
    const c = shape.type === 'polygon' ? polygonCentroid(shape.points) : { x: shape.cx, y: shape.cy };
    return translateShape(shape, x - c.x, y - c.y);
  }
  if (shape.type === 'circle') {
    return handle.kind === 'radius' ? { ...shape, r: Math.max(0.5, distance({ x: shape.cx, y: shape.cy }, { x, y })) } : shape;
  }
  if (shape.type === 'polygon') {
    if (handle.kind !== 'vertex') return shape;
    const points = shape.points.slice();
    points[handle.index] = { x, y };
    return { type: 'polygon', points };
  }
  if (handle.kind === 'rotate') return { ...shape, rotationDeg: wrapDeg(Math.atan2(y - shape.cy, x - shape.cx) * RAD2DEG) };
  if (handle.kind === 'vertex') {
    const r = shape.rotationDeg * DEG;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = x - shape.cx;
    const dy = y - shape.cy;
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    return { ...shape, w: Math.max(1, 2 * Math.abs(lx)), h: Math.max(1, 2 * Math.abs(ly)) };
  }
  return shape;
}

// ---- snapping

export interface SnapGuide {
  axis: 'x' | 'y';
  /** The snapped coordinate (a vertical line x = value, or a horizontal line y = value). */
  value: number;
  /** The anchor that produced it (draw the dashed guide from here to the snapped point). */
  from: KPoint;
}

export type SnapSource = 'anchor' | 'seam' | 'grid' | 'none';

export interface SnapOptions {
  frame: AutoFrame;
  fieldSizeIn: number;
  tiles: number;
  /** Grid step (0.5 in); 0 disables the grid. */
  gridIn?: number;
  /** Other anchors to align with (excluding the dragged one). */
  anchors?: KPoint[];
  /** Guideline / seam capture distance (inches; e.g. GUIDE_SNAP_PX / pxPerIn). */
  tolIn: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
  source: { x: SnapSource; y: SnapSource };
}

/** Tile seam coordinates per axis in `frame` (walls included). */
export function tileSeams(frame: AutoFrame, S: number, tiles: number): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  const n = Math.max(1, Math.round(tiles));
  for (let k = 0; k <= n; k++) {
    const v = (k * S) / n;
    const p = fromPedro(frame, S, v, v);
    xs.push(p.x);
    ys.push(p.y);
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  return { xs, ys };
}

/**
 * Shift-snap of a dragged point: per axis, another anchor's coordinate within tolIn wins (with a guide), else a tile
 * seam within tolIn, else the grid.  Results are rounded to 3 decimals.
 */
export function snapPoint(x: number, y: number, opts: SnapOptions): SnapResult {
  const grid = opts.gridIn ?? SNAP_GRID_IN;
  const seams = tileSeams(opts.frame, opts.fieldSizeIn, opts.tiles);
  const guides: SnapGuide[] = [];
  const axis = (v: number, key: 'x' | 'y', seamList: number[]): [number, SnapSource] => {
    let bestA: KPoint | null = null;
    let bestD = Infinity;
    for (const a of opts.anchors ?? []) {
      const d = Math.abs(a[key] - v);
      if (d <= opts.tolIn && d < bestD) {
        bestD = d;
        bestA = a;
      }
    }
    if (bestA) {
      guides.push({ axis: key, value: bestA[key], from: bestA });
      return [bestA[key], 'anchor'];
    }
    let seam: number | null = null;
    bestD = Infinity;
    for (const s of seamList) {
      const d = Math.abs(s - v);
      if (d <= opts.tolIn && d < bestD) {
        bestD = d;
        seam = s;
      }
    }
    if (seam !== null) return [seam, 'seam'];
    if (grid > 0) return [Math.round(v / grid) * grid, 'grid'];
    return [v, 'none'];
  };
  const [sx, srcX] = axis(x, 'x', seams.xs);
  const [sy, srcY] = axis(y, 'y', seams.ys);
  return { x: round3(sx), y: round3(sy), guides, source: { x: srcX, y: srcY } };
}

/** Rounds an angle to the nearest multiple of step degrees, wrapped to (−180, 180]. */
export function snapAngleDeg(deg: number, step = SNAP_ANGLE_DEG): number {
  return wrapDeg(Math.round(deg / step) * step);
}

/** Angle (deg) from a to b. */
export function angleBetween(a: KPoint, b: KPoint): number {
  return Math.atan2(b.y - a.y, b.x - a.x) * RAD2DEG;
}

/** A control handle position snapped to a 15° heading around its anchor (its length kept). */
export function snapAroundAnchor(anchor: KPoint, p: KPoint, step = SNAP_ANGLE_DEG): KPoint {
  const l = distance(anchor, p);
  const a = snapAngleDeg(angleBetween(anchor, p), step) * DEG;
  return { x: round3(anchor.x + l * Math.cos(a)), y: round3(anchor.y + l * Math.sin(a)) };
}

/** Clamps a point into the field (frame coordinates). */
export function clampToField(frame: AutoFrame, S: number, p: KPoint): KPoint {
  const lo = fromPedro(frame, S, 0, 0);
  const hi = fromPedro(frame, S, S, S);
  const minX = Math.min(lo.x, hi.x);
  const maxX = Math.max(lo.x, hi.x);
  const minY = Math.min(lo.y, hi.y);
  const maxY = Math.max(lo.y, hi.y);
  return { x: Math.min(maxX, Math.max(minX, p.x)), y: Math.min(maxY, Math.max(minY, p.y)) };
}
