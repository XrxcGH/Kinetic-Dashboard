// Pure geometry for the Auto Builder field canvas: the alliance "display" transform, Bezier points by waypoint t, the
// curve polyline used for drawing and hit-testing, nearest t on the curve, keep-out shape helpers (flip for mirrored
// keep-outs, shapes from drag gestures), and small naming helpers.  No DOM, no React: test-importable
// (tests/autobuilder-canvas.test.mjs).  Owner: canvas agent.
//
// Frames: a path is drawn in its DISPLAY form, which is the file's path flipped for the previewed alliance when that
// alliance is not the drawn one (math/frames.ts flipPath).  Every flip is an involution in pedro, so the same function
// maps display -> file and file -> display (`flipDisp`).  Decision (not in the design): the flipped preview stays
// editable; every edit converts the pointer back to the file coordinates with flipDisp.
import type { AllianceFlip, AutoFrame, KKeepOut, KKeepOutShape, KPath, KPoint } from '@shared/protocol';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { bezierDeriv, bezierPoint, segmentControls, wrapDeg, RAD2DEG } from '../math/trajectory.ts';
// @ts-ignore TS5097: node --test (type stripping) needs the .ts extension
import { flipPoint, flipRotation } from '../math/frames.ts';

const len = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------------------------------------ display transform

/** How the file's coordinates map to what the canvas shows (flip = null: shown as drawn). */
export interface DisplayFlip {
  flip: AllianceFlip | null;
  frame: AutoFrame;
  S: number;
}

/** Display point <-> file point (the flip is its own inverse). */
export function flipDisp(d: DisplayFlip, x: number, y: number): KPoint {
  return d.flip && d.flip !== 'none' ? flipPoint(d.flip, d.frame, d.S, x, y) : { x, y };
}

/** Display rotation <-> file rotation (deg). */
export function flipDispRotation(d: DisplayFlip, r: number): number {
  return d.flip && d.flip !== 'none' ? flipRotation(d.flip, d.frame, r) : r;
}

// ------------------------------------------------------------------------------------------------ curve

/** Point and travel heading of the Bezier curve at waypoint t (t = segment index + local u, design 2.4). */
export function pointOnPath(path: KPath, t: number): { x: number; y: number; headingDeg: number } {
  const n = path.waypoints.length;
  if (n < 2) {
    const a = path.waypoints[0]?.anchor ?? { x: 0, y: 0 };
    return { x: a.x, y: a.y, headingDeg: 0 };
  }
  const tc = clamp(Number.isFinite(t) ? t : 0, 0, n - 1);
  const i = Math.min(Math.floor(tc), n - 2);
  const u = tc - i;
  const c = segmentControls(path, i);
  const p = bezierPoint(c, u);
  let d = bezierDeriv(c, u);
  if (len(d.x, d.y) < 1e-9) {
    // zero derivative (missing controls at an end): use the chord of the segment
    d = { x: c[3].x - c[0].x, y: c[3].y - c[0].y };
  }
  return { x: p.x, y: p.y, headingDeg: len(d.x, d.y) < 1e-12 ? 0 : wrapDeg(Math.atan2(d.y, d.x) * RAD2DEG) };
}

export interface CurvePoint {
  x: number;
  y: number;
  t: number;
}

/** The curve as a polyline with `steps` chords per segment (never throws; any number of waypoints >= 1). */
export function curvePolyline(path: KPath, steps = 40): CurvePoint[] {
  const n = path.waypoints.length;
  if (n === 0) return [];
  if (n === 1) return [{ x: path.waypoints[0].anchor.x, y: path.waypoints[0].anchor.y, t: 0 }];
  const out: CurvePoint[] = [];
  for (let i = 0; i < n - 1; i++) {
    const c = segmentControls(path, i);
    for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
      const u = j / steps;
      const p = bezierPoint(c, u);
      out.push({ x: p.x, y: p.y, t: i + u });
    }
  }
  return out;
}

export interface NearestOnCurve {
  t: number;
  x: number;
  y: number;
  dist: number;
  /** Index of the chord's first point. */
  index: number;
}

/** Closest point of a curve polyline to (x, y) (t linear along each chord); null for an empty curve. */
export function nearestOnCurve(pts: readonly CurvePoint[], x: number, y: number): NearestOnCurve | null {
  if (!pts.length) return null;
  let best: NearestOnCurve = { t: pts[0].t, x: pts[0].x, y: pts[0].y, dist: len(pts[0].x - x, pts[0].y - y), index: 0 };
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const l2 = abx * abx + aby * aby;
    let f = l2 < 1e-18 ? 0 : ((x - a.x) * abx + (y - a.y) * aby) / l2;
    f = clamp(f, 0, 1);
    const px = a.x + f * abx;
    const py = a.y + f * aby;
    const d = len(px - x, py - y);
    if (d < best.dist) best = { t: a.t + f * (b.t - a.t), x: px, y: py, dist: d, index: k };
  }
  return best;
}

/** The part of a curve polyline between t0 and t1 (ends interpolated; empty when the range is empty). */
export function curveRange(pts: readonly CurvePoint[], t0: number, t1: number): CurvePoint[] {
  if (pts.length < 2) return pts.slice();
  const lo = Math.min(t0, t1);
  const hi = Math.max(t0, t1);
  const at = (t: number): CurvePoint => {
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      if (t <= b.t || k + 2 === pts.length) {
        const span = b.t - a.t;
        const f = span > 1e-12 ? clamp((t - a.t) / span, 0, 1) : 0;
        return { x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y), t };
      }
    }
    return pts[pts.length - 1];
  };
  const first = pts[0].t;
  const last = pts[pts.length - 1].t;
  const a = clamp(lo, first, last);
  const b = clamp(hi, first, last);
  if (b - a < 1e-9) return [at(a)];
  const out: CurvePoint[] = [at(a)];
  for (const p of pts) if (p.t > a + 1e-9 && p.t < b - 1e-9) out.push(p);
  out.push(at(b));
  return out;
}

/** Clamps a t into the path ([0, n − 1]). */
export function clampT(t: number, waypointCount: number): number {
  return clamp(t, 0, Math.max(0, waypointCount - 1));
}

/** Clamps a rotation-target t strictly inside the path (design: 0 < t < n − 1). */
export function clampInteriorT(t: number, waypointCount: number): number {
  const hi = Math.max(0, waypointCount - 1);
  const eps = Math.min(0.01, hi / 4);
  return clamp(t, eps, hi - eps);
}

/** Shift-snap of a waypoint t to multiples of `step` (0.05 by default), rounded to 3 decimals. */
export function snapT(t: number, step = 0.05): number {
  return r3(Math.round(t / step) * step);
}

/** Angle (deg) from a to b, in the frame of the two points. */
export function angleTo(a: KPoint, b: KPoint): number {
  return Math.atan2(b.y - a.y, b.x - a.x) * RAD2DEG;
}

// ------------------------------------------------------------------------------------------------ keep-outs

/** The shape flipped for the other alliance (mirrored keep-outs, design 2.14).  `frame` is the project frame. */
export function flipShape(shape: KKeepOutShape, flip: AllianceFlip, frame: AutoFrame, S: number): KKeepOutShape {
  if (flip === 'none') return shape;
  const fp = (p: KPoint) => {
    const q = flipPoint(flip, frame, S, p.x, p.y);
    return { x: r3(q.x), y: r3(q.y) };
  };
  if (shape.type === 'circle') {
    const c = fp({ x: shape.cx, y: shape.cy });
    return { ...shape, cx: c.x, cy: c.y };
  }
  if (shape.type === 'polygon') return { type: 'polygon', points: shape.points.map(fp) };
  const c = fp({ x: shape.cx, y: shape.cy });
  return { ...shape, cx: c.x, cy: c.y, rotationDeg: r3(wrapDeg(flipRotation(flip, frame, shape.rotationDeg))) };
}

/**
 * Sets the shape of keep-out `id` and keeps its mirror partners in sync: keep-outs whose mirrorOf is `id` get the
 * flipped shape, and when `id` itself mirrors another one, that original gets the flipped shape too.  Returns the same
 * list when nothing changed.
 */
export function setKeepOutShape(list: KKeepOut[], id: string, shape: KKeepOutShape, flip: AllianceFlip, frame: AutoFrame, S: number): KKeepOut[] {
  const k = list.find((x) => x.id === id);
  if (!k) return list;
  const mirrored = flip === 'none' ? null : flipShape(shape, flip, frame, S);
  let changed = false;
  const out = list.map((x) => {
    if (x.id === id) {
      if (sameShape(x.shape, shape)) return x;
      changed = true;
      return { ...x, shape };
    }
    if (mirrored && (x.mirrorOf === id || (k.mirrorOf && x.id === k.mirrorOf))) {
      if (sameShape(x.shape, mirrored)) return x;
      changed = true;
      return { ...x, shape: mirrored };
    }
    return x;
  });
  return changed ? out : list;
}

export function sameShape(a: KKeepOutShape, b: KKeepOutShape): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Rounds every coordinate of a shape to 3 decimals (the editor's write rule). */
export function roundShape(shape: KKeepOutShape): KKeepOutShape {
  if (shape.type === 'polygon') return { type: 'polygon', points: shape.points.map((p) => ({ x: r3(p.x), y: r3(p.y) })) };
  if (shape.type === 'circle') return { ...shape, cx: r3(shape.cx), cy: r3(shape.cy), r: r3(shape.r) };
  return { ...shape, cx: r3(shape.cx), cy: r3(shape.cy), w: r3(shape.w), h: r3(shape.h), rotationDeg: r3(shape.rotationDeg) };
}

/** A field-aligned rectangle spanned by two corners (min side `minIn`; a click makes a `clickIn` square). */
export function rectFromCorners(a: KPoint, b: KPoint, minIn = 1, clickIn = 12): KKeepOutShape {
  let w = Math.abs(b.x - a.x);
  let h = Math.abs(b.y - a.y);
  let cx = (a.x + b.x) / 2;
  let cy = (a.y + b.y) / 2;
  if (w < minIn && h < minIn) {
    w = clickIn;
    h = clickIn;
    cx = a.x;
    cy = a.y;
  }
  return roundShape({ type: 'rect', cx, cy, w: Math.max(minIn, w), h: Math.max(minIn, h), rotationDeg: 0 });
}

/** A circle from its center and a point on the rim (a click makes radius `clickIn`). */
export function circleFromDrag(c: KPoint, p: KPoint, minIn = 0.5, clickIn = 6): KKeepOutShape {
  const r = len(p.x - c.x, p.y - c.y);
  return roundShape({ type: 'circle', cx: c.x, cy: c.y, r: r < minIn ? clickIn : r });
}

/** True when a polygon being drawn should close at p (at least 3 points and p within tol of the first one). */
export function closesPolygon(points: readonly KPoint[], p: KPoint, tol: number): boolean {
  return points.length >= 3 && len(p.x - points[0].x, p.y - points[0].y) <= tol;
}

/** "base 1", "base 2", ... the first name not in `taken`. */
export function nextName(taken: Iterable<string>, base: string): string {
  const set = new Set(taken);
  for (let k = 1; ; k++) {
    const name = `${base} ${k}`;
    if (!set.has(name)) return name;
  }
}

/** A keep-out id ([A-Za-z0-9_-]) not used in `list`. */
export function nextKeepOutId(list: readonly KKeepOut[]): string {
  const ids = new Set(list.map((k) => k.id));
  for (let k = 1; ; k++) {
    const id = `area-${k}`;
    if (!ids.has(id)) return id;
  }
}

/** A new keep-out with the editor defaults (both alliances, any period, enabled, no margin). */
export function newKeepOut(list: readonly KKeepOut[], shape: KKeepOutShape): KKeepOut {
  return {
    id: nextKeepOutId(list),
    name: nextName(
      list.map((k) => k.name),
      'No-go area',
    ),
    shape,
    marginIn: 0,
    alliance: 'both',
    autoOnly: false,
    enabled: true,
  };
}

/** A point list flattened [x0, y0, x1, y1, ...]. */
export function flat(points: readonly KPoint[]): number[] {
  const out: number[] = [];
  for (const p of points) out.push(p.x, p.y);
  return out;
}
