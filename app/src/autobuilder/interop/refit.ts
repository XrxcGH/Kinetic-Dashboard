// Least-squares cubic Bezier fitting of sampled points (item 11 S3; INTEROP-SPEC §6.7; item 11 plan C2).  The Choreo
// importer (choreo.ts) uses it twice: "sampled" keeps anchors on the trajectory's own samples (walked forward, each
// segment as long as it stays within the tolerance) and locks every waypoint; "re-fit" places as few anchors as it can
// (recursive splitting at the worst sample, Schneider's method, or the forward walk when that needs fewer) so the path
// is editable.  refitPath turns a sampled
// .kpath into an editable one later ("Make editable (re-fit)", item 11 S5).  Both report the largest distance between
// a sample and the fitted curve.  Pure: no DOM, no I/O (node --test runs it by type stripping, so erasable TypeScript
// only).
//
// Method: P. J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves" (Graphics Gems, 1990): chord-length
// parameters, a 2 × 2 least-squares solve for the two control distances along fixed end tangents, and Newton steps that
// move each sample's parameter to its closest point.  Written from the published method; no code is copied.
//
// Tangents are what keep the robot moving: a waypoint whose two controls are not on one line is a corner, and the
// trajectory generator stops the robot at a corner (KineticAutoMath.CORNER_DEG, 2°).  So every interior anchor uses one
// tangent direction on both sides (the controls are collinear), except at a real corner of the samples (a stop where
// the direction changes), which is always an anchor.
import type { KPath, KPoint, KWaypoint } from '@shared/protocol';
import { bezierDeriv, bezierDeriv2, bezierPoint, type BezierControls } from '../math/trajectory.ts';

/** A tangent break larger than this (degrees) is a corner; the same threshold as KineticAutoMath.CORNER_DEG. */
export const CORNER_TOL_DEG = 2;
/** Re-fit tolerance when none is given, inches. */
export const DEFAULT_REFIT_TOLERANCE_IN = 0.5;
/** A re-fitted path keeps at most this many waypoints when no cap is given (the Choreo importer uses the same cap). */
export const DEFAULT_MAX_REFIT_WAYPOINTS = 100;

const POS_EPS = 1e-9;
const NEWTON_ITERATIONS = 12;

// ------------------------------------------------------------------------------------------------ vectors

const sub = (a: KPoint, b: KPoint): KPoint => ({ x: a.x - b.x, y: a.y - b.y });
const addScaled = (a: KPoint, d: KPoint, s: number): KPoint => ({ x: a.x + d.x * s, y: a.y + d.y * s });
const dot = (a: KPoint, b: KPoint): number => a.x * b.x + a.y * b.y;
const len = (a: KPoint): number => Math.sqrt(a.x * a.x + a.y * a.y);
const dist = (a: KPoint, b: KPoint): number => len(sub(a, b));
function unit(a: KPoint | null | undefined, eps = POS_EPS): KPoint | null {
  if (!a) return null;
  const l = len(a);
  return l > eps && Number.isFinite(l) ? { x: a.x / l, y: a.y / l } : null;
}
/** Angle between two directions, degrees (0 to 180). */
export function angleBetweenDeg(a: KPoint, b: KPoint): number {
  const la = len(a);
  const lb = len(b);
  if (la < POS_EPS || lb < POS_EPS) return 0;
  const c = Math.min(1, Math.max(-1, dot(a, b) / (la * lb)));
  return (Math.acos(c) * 180) / Math.PI;
}

// ------------------------------------------------------------------------------------------------ tangents

/** The unit tangent arriving at (dirIn) and leaving (dirOut) each sample; equal except at a corner. */
export interface Tangents {
  dirIn: KPoint[];
  dirOut: KPoint[];
}

/**
 * Tangents of a sampled curve.  Where a velocity is given and the sample moves faster than minSpeed, both tangents are
 * the velocity's direction.  A sample that is not moving (a stop) takes the direction from the nearest earlier point
 * that differs (dirIn) and to the nearest later one (dirOut), so a stop where the path turns or reverses is a corner.
 * With no velocities at all, the central difference is used (a smooth curve with no corners).
 */
export function sampleTangents(points: readonly KPoint[], velocities?: readonly (KPoint | null | undefined)[], minSpeed = 1e-3): Tangents {
  const n = points.length;
  const dirIn: KPoint[] = new Array(n);
  const dirOut: KPoint[] = new Array(n);
  const back = (k: number): KPoint | null => {
    for (let j = k - 1; j >= 0; j--) {
      const u = unit(sub(points[k], points[j]), 1e-6);
      if (u) return u;
    }
    return null;
  };
  const ahead = (k: number): KPoint | null => {
    for (let j = k + 1; j < n; j++) {
      const u = unit(sub(points[j], points[k]), 1e-6);
      if (u) return u;
    }
    return null;
  };
  for (let k = 0; k < n; k++) {
    const v = velocities?.[k];
    const vu = v && len(v) > minSpeed ? unit(v) : null;
    if (vu) {
      dirIn[k] = vu;
      dirOut[k] = vu;
      continue;
    }
    const a = back(k);
    const b = ahead(k);
    if (!velocities) {
      // central difference: one direction on both sides
      const c = a && b ? unit({ x: a.x + b.x, y: a.y + b.y }) : null;
      const d = c ?? a ?? b ?? { x: 1, y: 0 };
      dirIn[k] = d;
      dirOut[k] = d;
    } else {
      dirIn[k] = a ?? b ?? { x: 1, y: 0 };
      dirOut[k] = b ?? a ?? { x: 1, y: 0 };
    }
  }
  return { dirIn, dirOut };
}

/** Interior samples whose two tangents differ by more than CORNER_TOL_DEG. */
export function cornerIndices(t: Tangents): number[] {
  const out: number[] = [];
  for (let k = 1; k < t.dirIn.length - 1; k++) if (angleBetweenDeg(t.dirIn[k], t.dirOut[k]) > CORNER_TOL_DEG) out.push(k);
  return out;
}

// ------------------------------------------------------------------------------------------------ one segment

/** The closest point of one cubic to p: its parameter u (0 to 1) and the distance. */
export function closestOnCubic(c: BezierControls, p: KPoint, uGuess?: number): { u: number; dist: number } {
  let bestU = 0;
  let bestD = Infinity;
  const tryU = (u: number) => {
    const d = dist(bezierPoint(c, u), p);
    if (d < bestD) {
      bestD = d;
      bestU = u;
    }
  };
  const N = 24;
  for (let i = 0; i <= N; i++) tryU(i / N);
  if (uGuess !== undefined && Number.isFinite(uGuess)) tryU(Math.min(1, Math.max(0, uGuess)));
  let u = bestU;
  for (let i = 0; i < 10; i++) {
    const nu = newtonStep(c, p, u);
    if (Math.abs(nu - u) < 1e-12) break;
    u = nu;
    tryU(u);
  }
  return { u: bestU, dist: bestD };
}

/** One Newton step toward the parameter of the closest point (clamped to 0 to 1). */
function newtonStep(c: BezierControls, p: KPoint, u: number): number {
  const d = sub(bezierPoint(c, u), p);
  const d1 = bezierDeriv(c, u);
  const d2 = bezierDeriv2(c, u);
  const num = dot(d, d1);
  const den = dot(d1, d1) + dot(d, d2);
  if (!(Math.abs(den) > 1e-12)) return u;
  const nu = u - num / den;
  return nu < 0 ? 0 : nu > 1 ? 1 : nu;
}

function chordParams(P: readonly KPoint[], i0: number, i1: number): number[] {
  const u = [0];
  for (let k = i0 + 1; k <= i1; k++) u.push(u[u.length - 1] + dist(P[k], P[k - 1]));
  const total = u[u.length - 1];
  return total > POS_EPS ? u.map((v) => v / total) : u.map((_, i) => i / (u.length - 1));
}

function polyLength(P: readonly KPoint[], i0: number, i1: number): number {
  let s = 0;
  for (let k = i0 + 1; k <= i1; k++) s += dist(P[k], P[k - 1]);
  return s;
}

/** Least-squares controls for P[i0..i1] at parameters u with p1 = p0 + α1·t1 and p2 = p3 − α2·t2. */
function generateBezier(P: readonly KPoint[], i0: number, i1: number, u: readonly number[], t1: KPoint, t2: KPoint): BezierControls {
  const p0 = P[i0];
  const p3 = P[i1];
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let k = i0; k <= i1; k++) {
    const s = u[k - i0];
    const a = 1 - s;
    const b0 = a * a * a;
    const b1 = 3 * a * a * s;
    const b2 = 3 * a * s * s;
    const b3 = s * s * s;
    const a1 = { x: t1.x * b1, y: t1.y * b1 };
    const a2 = { x: -t2.x * b2, y: -t2.y * b2 };
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const tmp = { x: P[k].x - (p0.x * (b0 + b1) + p3.x * (b2 + b3)), y: P[k].y - (p0.y * (b0 + b1) + p3.y * (b2 + b3)) };
    x0 += dot(a1, tmp);
    x1 += dot(a2, tmp);
  }
  const chord = dist(p0, p3);
  const arc = polyLength(P, i0, i1);
  const scale = chord > 1e-6 ? chord : arc;
  const det = c00 * c11 - c01 * c01;
  let al1 = NaN;
  let al2 = NaN;
  if (Math.abs(det) > 1e-12 * Math.max(1, c00 * c11)) {
    al1 = (x0 * c11 - c01 * x1) / det;
    al2 = (c00 * x1 - c01 * x0) / det;
  }
  // a control distance that is tiny, negative, or longer than the samples' own length makes a loop or a kink: use the
  // usual third of the chord instead (both sides, so the segment stays symmetric)
  const lo = 0.02 * scale;
  const hi = Math.max(arc, scale);
  if (!(al1 >= lo && al2 >= lo && al1 <= hi && al2 <= hi)) {
    al1 = scale / 3;
    al2 = scale / 3;
  }
  return [p0, addScaled(p0, t1, al1), addScaled(p3, t2, -al2), p3];
}

/** A fitted segment: its controls, the samples' parameters, and the largest sample distance at those parameters. */
export interface SegmentFit {
  seg: BezierControls;
  u: number[];
  err: number;
  /** Sample index of the largest distance (i0 when there is no interior sample). */
  at: number;
}

function maxError(c: BezierControls, P: readonly KPoint[], i0: number, u: readonly number[]): { err: number; at: number } {
  let err = 0;
  let at = i0;
  for (let k = i0 + 1; k < i0 + u.length - 1; k++) {
    const d = dist(bezierPoint(c, u[k - i0]), P[k]);
    if (d > err) {
      err = d;
      at = k;
    }
  }
  return { err, at };
}

/**
 * Fits one cubic to P[i0..i1] with the end tangents t1 (leaving P[i0]) and t2 (arriving at P[i1]), both unit vectors.
 * Stops early once the error is within tol (when given).
 */
export function fitSegment(P: readonly KPoint[], i0: number, i1: number, t1: KPoint, t2: KPoint, tol = 0): SegmentFit {
  if (i1 <= i0 + 1) {
    const L = dist(P[i0], P[i1]) / 3;
    return { seg: [P[i0], addScaled(P[i0], t1, L), addScaled(P[i1], t2, -L), P[i1]], u: [0, 1], err: 0, at: i0 };
  }
  let u = chordParams(P, i0, i1);
  let seg = generateBezier(P, i0, i1, u, t1, t2);
  let e = maxError(seg, P, i0, u);
  let best: SegmentFit = { seg, u, err: e.err, at: e.at };
  for (let it = 0; it < NEWTON_ITERATIONS && best.err > tol; it++) {
    const nu = u.map((v, j) => (j === 0 || j === u.length - 1 ? v : newtonStep(seg, P[i0 + j], v)));
    seg = generateBezier(P, i0, i1, nu, t1, t2);
    u = nu;
    e = maxError(seg, P, i0, u);
    if (e.err < best.err) best = { seg, u, err: e.err, at: e.at };
  }
  return best;
}

// ------------------------------------------------------------------------------------------------ whole curve

export interface FitOptions {
  /** The largest distance allowed between a sample and the curve (same units as the points). */
  toleranceIn: number;
  /**
   * 'split' (default): as few anchors as it can, splitting the segment with the worst sample first, or the 'greedy'
   * result when that has fewer anchors or, under maxSegments, a smaller deviation (re-fit).
   * 'greedy': walks forward from each anchor and keeps the farthest sample the segment can reach (sampled).
   */
  method?: 'split' | 'greedy';
  /**
   * At most this many segments.  'split' stops splitting there (`capped`); 'greedy' raises the tolerance until it fits
   * (`toleranceUsed`).
   */
  maxSegments?: number;
  /** Tangents per sample (default sampleTangents(points)). */
  tangents?: Tangents;
  /** Sample indices that must be anchors (corners are added automatically). */
  anchorsAt?: readonly number[];
}

export interface CurveFit {
  segments: BezierControls[];
  /** Sample index of each anchor: segments.length + 1 entries, the first 0 and the last points.length − 1. */
  anchors: number[];
  /** Each sample's waypoint-relative position on the fitted curve (segment index + local parameter), non-decreasing. */
  t: number[];
  /** Each sample's distance to the fitted curve. */
  deviation: number[];
  maxDeviation: number;
  /** Sample index of maxDeviation. */
  maxDeviationAt: number;
  /** The tolerance the fit met (greater than asked when 'greedy' had to stay under maxSegments). */
  toleranceUsed: number;
  /** 'split' reached maxSegments before every sample was within the tolerance. */
  capped: boolean;
}

/**
 * Fits a chain of cubic Bezier segments through points (at least 2 that differ).  Repeated points (a robot standing
 * still) are fitted once and share their parameter.  Throws Error when the points do not move.
 */
export function fitCurve(points: readonly KPoint[], opts: FitOptions): CurveFit {
  const n = points.length;
  if (n < 2) throw new Error('A curve needs at least 2 points');
  // unique points: rep[k] = index into U of the point k repeats
  const U: number[] = [0];
  const rep: number[] = [0];
  for (let k = 1; k < n; k++) {
    if (dist(points[k], points[U[U.length - 1]]) > POS_EPS) U.push(k);
    rep.push(U.length - 1);
  }
  if (U.length < 2) throw new Error('The points do not move');
  const P = U.map((k) => points[k]);
  const full = opts.tangents ?? sampleTangents(points);
  // a repeated run takes the incoming tangent of its first point and the outgoing tangent of its last
  const lastOf: number[] = U.map((k, i) => (i + 1 < U.length ? U[i + 1] - 1 : n - 1));
  const tIn = U.map((k) => full.dirIn[k]);
  const tOut = U.map((_, i) => full.dirOut[lastOf[i]]);
  const forced = new Set<number>([0, P.length - 1]);
  for (const i of cornerIndices({ dirIn: tIn, dirOut: tOut })) forced.add(i);
  for (const k of opts.anchorsAt ?? []) if (Number.isInteger(k) && k > 0 && k < n - 1) forced.add(rep[k]);
  const stops = [...forced].sort((a, b) => a - b);
  const maxSeg = opts.maxSegments && opts.maxSegments > 0 ? Math.max(opts.maxSegments, stops.length - 1) : Infinity;

  const asked = Math.max(opts.toleranceIn, 1e-9);
  const finish = (pieces: Piece[], toleranceUsed: number, capped: boolean): CurveFit => {
    // per unique point: t and the true closest distance on its own segment
    const segments = pieces.map((p) => p.f.seg);
    const tU: number[] = new Array(P.length).fill(0);
    const dU: number[] = new Array(P.length).fill(0);
    pieces.forEach((p, s) => {
      for (let i = p.i0; i <= p.i1; i++) {
        if (i === p.i0 || i === p.i1) {
          tU[i] = i === p.i0 ? s : s + 1;
          dU[i] = 0;
          continue;
        }
        const c = closestOnCubic(p.f.seg, P[i], p.f.u[i - p.i0]);
        tU[i] = s + c.u;
        dU[i] = c.dist;
      }
    });
    for (let i = 1; i < P.length; i++) if (tU[i] < tU[i - 1]) tU[i] = tU[i - 1];
    const t = rep.map((r) => tU[r]);
    const deviation = rep.map((r) => dU[r]);
    let maxDeviation = 0;
    let maxDeviationAt = 0;
    deviation.forEach((d, k) => {
      if (d > maxDeviation) {
        maxDeviation = d;
        maxDeviationAt = k;
      }
    });
    const anchors = [U[pieces[0].i0], ...pieces.map((p) => U[p.i1])];
    anchors[anchors.length - 1] = n - 1;
    return { segments, anchors, t, deviation, maxDeviation, maxDeviationAt, toleranceUsed, capped };
  };
  /** The greedy walk, its tolerance raised until it fits in maxSeg segments. */
  const greedyFit = (): { pieces: Piece[]; tol: number } => {
    let tol = asked;
    let pieces = greedy(P, stops, tIn, tOut, tol);
    for (let attempt = 0; attempt < 40 && pieces.length > maxSeg; attempt++) {
      tol *= 1.5;
      pieces = greedy(P, stops, tIn, tOut, tol);
    }
    return { pieces, tol };
  };

  if (opts.method === 'greedy') {
    const g = greedyFit();
    return finish(g.pieces, g.tol, false);
  }
  const pieces: Piece[] = [];
  for (let s = 0; s < stops.length - 1; s++) {
    const i0 = stops[s];
    const i1 = stops[s + 1];
    pieces.push({ i0, i1, f: fitSegment(P, i0, i1, tOut[i0], tIn[i1], asked) });
  }
  let capped = false;
  for (;;) {
    let worst = -1;
    for (let j = 0; j < pieces.length; j++) {
      const p = pieces[j];
      if (p.f.err > asked && p.i1 - p.i0 >= 2 && (worst < 0 || p.f.err > pieces[worst].f.err)) worst = j;
    }
    if (worst < 0) break;
    if (pieces.length >= maxSeg) {
      capped = true;
      break;
    }
    const p = pieces[worst];
    const k = Math.min(p.i1 - 1, Math.max(p.i0 + 1, p.f.at));
    pieces.splice(
      worst,
      1,
      { i0: p.i0, i1: k, f: fitSegment(P, p.i0, k, tOut[p.i0], tIn[k], asked) },
      { i0: k, i1: p.i1, f: fitSegment(P, k, p.i1, tOut[k], tIn[p.i1], asked) },
    );
  }
  // splitting at the worst sample is not always the best partition (a long wavy curve): the greedy walk sometimes needs
  // fewer anchors, or gets closer under the cap, so the better of the two is kept
  const split = finish(pieces, asked, capped);
  const g = greedyFit();
  if (g.pieces.length > maxSeg) return split;
  const walk = finish(g.pieces, asked, false);
  if (!capped) return walk.maxDeviation <= asked && g.pieces.length < pieces.length ? walk : split;
  if (walk.maxDeviation < split.maxDeviation) return { ...walk, capped: walk.maxDeviation > asked };
  return split;
}

type Piece = { i0: number; i1: number; f: SegmentFit };

function greedy(P: readonly KPoint[], stops: readonly number[], tIn: readonly KPoint[], tOut: readonly KPoint[], tol: number): Piece[] {
  const pieces: Piece[] = [];
  for (let s = 0; s < stops.length - 1; s++) {
    const end = stops[s + 1];
    let i = stops[s];
    while (i < end) {
      let j = i + 1;
      let f = fitSegment(P, i, j, tOut[i], tIn[j]);
      for (let k = i + 2; k <= end; k++) {
        const g = fitSegment(P, i, k, tOut[i], tIn[k], tol);
        if (g.err > tol) break;
        j = k;
        f = g;
      }
      pieces.push({ i0: i, i1: j, f });
      i = j;
    }
  }
  return pieces;
}

/** The waypoints of a chain of segments (the first has no prevControl, the last no nextControl). */
export function waypointsOf(segments: readonly BezierControls[], locked = false, round: (n: number) => number = (n) => n): KWaypoint[] {
  const P = (p: KPoint): KPoint => ({ x: round(p.x), y: round(p.y) });
  const out: KWaypoint[] = [];
  for (let i = 0; i <= segments.length; i++) {
    const wp: KWaypoint = {
      anchor: P(i < segments.length ? segments[i][0] : segments[i - 1][3]),
      prevControl: i === 0 ? null : P(segments[i - 1][2]),
      nextControl: i === segments.length ? null : P(segments[i][1]),
    };
    if (locked) wp.locked = true;
    out.push(wp);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ re-fit a .kpath

/**
 * Where an imported path came from (item 11 plan C2), kept as `source` in the .kpath.  `sampled: true` marks a
 * read-only sampled path: the editor refuses edits and offers "Make editable (re-fit)".
 */
export interface PathSource {
  tool: string;
  file: string;
  sampled: boolean;
}

/** A .kpath that may carry `source` (an unknown key to model.ts today). */
export type KPathWithSource = KPath & { source?: PathSource };

export interface RefitPathResult {
  kpath: KPathWithSource;
  /** The largest distance between the old path and the new one, inches. */
  maxDeviationIn: number;
  toleranceIn: number;
  /** Interior linkedName values that were dropped (the anchors moved). */
  droppedLinks: string[];
  /** The fit reached maxWaypoints before meeting the tolerance. */
  capped: boolean;
}

/** Round to 0.0001 (and −0 to 0), like the importers. */
const r4 = (v: number): number => {
  const r = Math.round(v * 1e4) / 1e4;
  return r === 0 ? 0 : r;
};

/**
 * Re-fits a path (usually a sampled one) to as few editable anchors as the tolerance allows.  The old curve is sampled
 * about every 0.25 in; rotation targets, event markers, and zones keep their places on the field (their t values are
 * moved to the new waypoints).  Waypoints come back unlocked; the first and last keep their linkedName; a sampled
 * `source` becomes `sampled: false`.
 */
export function refitPath(path: KPathWithSource, toleranceIn = DEFAULT_REFIT_TOLERANCE_IN, maxWaypoints = DEFAULT_MAX_REFIT_WAYPOINTS): RefitPathResult {
  const w = path.waypoints;
  if (!w || w.length < 2) throw new Error('A path needs at least two waypoints');
  const segs: BezierControls[] = [];
  for (let i = 0; i < w.length - 1; i++) {
    const a = w[i];
    const b = w[i + 1];
    segs.push([a.anchor, a.nextControl ?? a.anchor, b.prevControl ?? b.anchor, b.anchor]);
  }
  const pts: KPoint[] = [];
  const oldT: number[] = [];
  const dirIn: KPoint[] = [];
  const dirOut: KPoint[] = [];
  const tangentAt = (c: BezierControls, u: number): KPoint | null =>
    unit(bezierDeriv(c, u), 1e-9) ?? unit(bezierDeriv(c, u < 0.5 ? Math.min(1, u + 1e-3) : Math.max(0, u - 1e-3)), 1e-12) ?? unit(sub(c[3], c[0]));
  segs.forEach((c, i) => {
    let rough = 0;
    let prev = c[0];
    for (let j = 1; j <= 32; j++) {
      const q = bezierPoint(c, j / 32);
      rough += dist(q, prev);
      prev = q;
    }
    const N = Math.min(400, Math.max(8, Math.ceil(rough / 0.25)));
    for (let j = i === 0 ? 0 : 1; j <= N; j++) {
      const u = j / N;
      pts.push(bezierPoint(c, u));
      oldT.push(i + u);
      const d = tangentAt(c, u) ?? { x: 1, y: 0 };
      dirIn.push(d);
      // a junction leaves along the next segment
      dirOut.push(j === N && i + 1 < segs.length ? (tangentAt(segs[i + 1], 0) ?? d) : d);
    }
  });
  const fit = fitCurve(pts, { toleranceIn, method: 'split', maxSegments: Math.max(1, maxWaypoints - 1), tangents: { dirIn, dirOut } });
  const remap = (t: number): number => {
    if (!(t > oldT[0])) return fit.t[0];
    if (t >= oldT[oldT.length - 1]) return fit.t[fit.t.length - 1];
    let lo = 0;
    let hi = oldT.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (oldT[mid] <= t) lo = mid;
      else hi = mid;
    }
    const span = oldT[hi] - oldT[lo];
    const f = span > 1e-12 ? (t - oldT[lo]) / span : 0;
    return r4(fit.t[lo] + f * (fit.t[hi] - fit.t[lo]));
  };
  const waypoints = waypointsOf(fit.segments, false, r4);
  const first = w[0].linkedName;
  const last = w[w.length - 1].linkedName;
  if (first) waypoints[0].linkedName = first;
  if (last) waypoints[waypoints.length - 1].linkedName = last;
  const droppedLinks = w.slice(1, -1).flatMap((x) => (x.linkedName ? [x.linkedName] : []));
  const kpath: KPathWithSource = {
    ...path,
    waypoints,
    rotationTargets: path.rotationTargets.map((r) => ({ ...r, t: remap(r.t) })),
    eventMarkers: path.eventMarkers.map((m) => {
      const out = { ...m, t: remap(m.t) };
      if (typeof m.endT === 'number') out.endT = remap(m.endT);
      return out;
    }),
    constraintZones: path.constraintZones.map((z) => ({ ...z, minT: remap(z.minT), maxT: remap(z.maxT) })),
    pointTowardsZones: path.pointTowardsZones.map((z) => ({ ...z, minT: remap(z.minT), maxT: remap(z.maxT) })),
  };
  if (path.source && typeof path.source === 'object') kpath.source = { ...path.source, sampled: false };
  return { kpath, maxDeviationIn: fit.maxDeviation, toleranceIn: fit.toleranceUsed, droppedLinks, capped: fit.capped };
}
