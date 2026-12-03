// Validation-run metrics (DRIVE-TUNING-SPEC §3.7 "Confirm and try it", §3.5 FEEDBACK and FF_CHECK): end pose error, peak
// and RMS cross-track error, overshoot, settling time, and duration, plus the before-vs-after comparison and the
// per-pass error statistics. Inputs are a measured trace (seconds, inches, radians; x forward, y left, heading
// counter-clockwise positive) and the reference path as a polyline. Pure module, tested in node.
import { kahanSum } from '../characterize/fit.ts';
import { wrapAngle } from './units.ts';

export interface Pose {
  x: number;
  y: number;
  /** Radians. */
  heading: number;
}

export interface Trace {
  t: ArrayLike<number>;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  heading: ArrayLike<number>;
}

export interface Point {
  x: number;
  y: number;
}

/** Peak absolute value and root mean square of the finite values (NaN when there are none). */
export function errorStats(values: ArrayLike<number>): { peak: number; rms: number; n: number } {
  let peak = 0;
  const sq: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    peak = Math.max(peak, Math.abs(v));
    sq.push(v * v);
  }
  if (sq.length === 0) return { peak: NaN, rms: NaN, n: 0 };
  return { peak, rms: Math.sqrt(kahanSum(sq) / sq.length), n: sq.length };
}

/** RMS of reference − measured (FF_CHECK velocity error per pass). */
export function rmsError(reference: ArrayLike<number>, measured: ArrayLike<number>): number {
  if (reference.length !== measured.length) throw new RangeError('rmsError: arrays must have the same length');
  const d: number[] = [];
  for (let i = 0; i < reference.length; i++) d.push(reference[i] - measured[i]);
  return errorStats(d).rms;
}

export interface EndError {
  dx: number;
  dy: number;
  /** Straight-line position error, inches. */
  distance: number;
  /** Heading error wrapped into (−π, π], radians (measured − target). */
  heading: number;
}

/** End pose error: final measured pose against the target pose. */
export function endError(final: Pose, target: Pose): EndError {
  const dx = final.x - target.x;
  const dy = final.y - target.y;
  return { dx, dy, distance: Math.hypot(dx, dy), heading: wrapAngle(final.heading - target.heading) };
}

export interface PathProjection {
  /** Signed cross-track error: positive when the robot is left of the path direction. */
  cross: number;
  /** Distance along the path to the nearest point (inches from the path start). */
  along: number;
  /** Index of the nearest segment. */
  segment: number;
}

/** Cumulative arc length at each polyline vertex. */
export function pathLengths(path: ReadonlyArray<Point>): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  return out;
}

/** Project a point on the nearest segment of a polyline (a single-point path gives the distance to it, along 0). */
export function projectOnPath(p: Point, path: ReadonlyArray<Point>, lengths: ReadonlyArray<number> = pathLengths(path)): PathProjection {
  if (path.length === 0) return { cross: NaN, along: NaN, segment: -1 };
  if (path.length === 1) return { cross: Math.hypot(p.x - path[0].x, p.y - path[0].y), along: 0, segment: 0 };
  let best = { dist: Infinity, cross: NaN, along: NaN, segment: -1 };
  const lastSeg = path.length - 2;
  /** Signed distance of p from the infinite line through segment i (left positive); NaN for a zero-length segment. */
  const perpOf = (i: number): number => {
    if (i < 0 || i > lastSeg) return NaN;
    const a = path[i];
    const ux = path[i + 1].x - a.x;
    const uy = path[i + 1].y - a.y;
    const len = Math.hypot(ux, uy);
    return len > 0 ? (ux * (p.y - a.y) - uy * (p.x - a.x)) / len : NaN;
  };
  for (let i = 0; i <= lastSeg; i++) {
    const a = path[i];
    const b = path[i + 1];
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const len2 = ux * ux + uy * uy;
    if (len2 === 0) continue;
    const len = Math.sqrt(len2);
    const raw = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len2;
    const s = Math.min(1, Math.max(0, raw));
    const dist = Math.hypot(p.x - (a.x + s * ux), p.y - (a.y + s * uy));
    if (dist < best.dist) {
      const perp = perpOf(i);
      // Before the path start or past its end, the error is measured from the extended first or last segment, so an
      // overshoot reads as along-track progress, not cross-track error.
      const extended = (i === 0 && raw < 0) || (i === lastSeg && raw > 1);
      let cross = extended ? perp : perp < 0 ? -dist : dist;
      if (!extended && (raw > 1 || raw < 0)) {
        // Nearest to an interior vertex (a corner or the turnaround of an out-and-back path): the error is the smaller
        // perpendicular offset from the two segments that meet there, so running past a turnaround reads as along-track
        // overshoot, not as cross-track error to the left.
        const other = perpOf(raw > 1 ? i + 1 : i - 1);
        if (Number.isFinite(other) && Math.abs(other) < Math.abs(perp)) cross = other;
        else cross = perp;
      }
      best = { dist, cross, along: lengths[i] + (extended ? raw : s) * len, segment: i };
    }
  }
  return { cross: best.cross, along: best.along, segment: best.segment };
}

export interface ValidationOptions {
  /** Target end pose (default: the last path point with the trace's first heading). */
  target?: Pose;
  /** Settled when within this distance (in, default 1) ... */
  settleDistance?: number;
  /** ... and this heading error (rad, default 2°) of the target for the rest of the run. */
  settleHeading?: number;
}

export interface ValidationMetrics {
  end: EndError;
  /** Signed cross-track error per sample. */
  cross: number[];
  crossPeak: number;
  crossRms: number;
  /** Farthest progress past the path end along its final direction, inches (0 when it never passed the end). */
  overshoot: number;
  /** Seconds from the start until the robot stayed within the settle band to the end; NaN when it never settled. */
  settlingTime: number;
  /** Seconds from the first sample to the last. */
  duration: number;
}

/** Metrics of one validation run (Line, Strafe, Square, Curve, ...) against its reference polyline. */
export function validationMetrics(trace: Trace, path: ReadonlyArray<Point>, opts: ValidationOptions = {}): ValidationMetrics {
  const n = trace.t.length;
  if (trace.x.length !== n || trace.y.length !== n || trace.heading.length !== n) {
    throw new RangeError('validationMetrics: t, x, y, and heading must have the same length');
  }
  if (n === 0 || path.length === 0) {
    const nan = { dx: NaN, dy: NaN, distance: NaN, heading: NaN };
    return { end: nan, cross: [], crossPeak: NaN, crossRms: NaN, overshoot: NaN, settlingTime: NaN, duration: NaN };
  }
  const lengths = pathLengths(path);
  const total = lengths[lengths.length - 1];
  const last = path[path.length - 1];
  const target: Pose = opts.target ?? { x: last.x, y: last.y, heading: trace.heading[0] };
  const settleD = opts.settleDistance ?? 1;
  const settleH = opts.settleHeading ?? (2 * Math.PI) / 180;
  const cross: number[] = new Array(n);
  let overshoot = 0;
  let progress = 0;
  const maxJump = Math.max(6, 0.1 * total);
  for (let i = 0; i < n; i++) {
    const pr = projectOnPath({ x: trace.x[i], y: trace.y[i] }, path, lengths);
    cross[i] = pr.cross;
    // Overshoot counts only once the robot has covered half the path, and progress may only grow continuously, so a
    // closed path (a square ending where it started) never reads its first samples as "past the end".
    if (progress >= total / 2 && path.length > 1 && pr.segment === path.length - 2) {
      overshoot = Math.max(overshoot, pr.along - total);
    }
    if (Number.isFinite(pr.along) && pr.along > progress && pr.along - progress <= maxJump) progress = pr.along;
  }
  const st = errorStats(cross);
  let settledFrom = -1;
  for (let i = n - 1; i >= 0; i--) {
    const e = endError({ x: trace.x[i], y: trace.y[i], heading: trace.heading[i] }, target);
    if (e.distance <= settleD && Math.abs(e.heading) <= settleH) settledFrom = i;
    else break;
  }
  return {
    end: endError({ x: trace.x[n - 1], y: trace.y[n - 1], heading: trace.heading[n - 1] }, target),
    cross,
    crossPeak: st.peak,
    crossRms: st.rms,
    overshoot,
    settlingTime: settledFrom >= 0 ? trace.t[settledFrom] - trace.t[0] : NaN,
    duration: trace.t[n - 1] - trace.t[0],
  };
}

export interface TurnMetrics {
  /** Final heading error (rad, wrapped). */
  endError: number;
  /** Largest turn past the target in the turning direction (rad, ≥ 0). */
  overshoot: number;
  settlingTime: number;
  duration: number;
}

/**
 * Turn validation (90°, 180°, 360° in place): `heading` must be unwrapped (accumulated), `target` the unwrapped goal.
 * Overshoot is measured past the goal in the turning direction.
 */
export function turnMetrics(
  t: ArrayLike<number>,
  heading: ArrayLike<number>,
  target: number,
  settleHeading: number = (2 * Math.PI) / 180,
): TurnMetrics {
  const n = t.length;
  if (heading.length !== n) throw new RangeError('turnMetrics: t and heading must have the same length');
  if (n === 0) return { endError: NaN, overshoot: NaN, settlingTime: NaN, duration: NaN };
  const dir = Math.sign(target - heading[0]) || 1;
  let overshoot = 0;
  for (let i = 0; i < n; i++) overshoot = Math.max(overshoot, dir * (heading[i] - target));
  let settledFrom = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(heading[i] - target) <= settleHeading) settledFrom = i;
    else break;
  }
  return {
    endError: wrapAngle(heading[n - 1] - target),
    overshoot,
    settlingTime: settledFrom >= 0 ? t[settledFrom] - t[0] : NaN,
    duration: t[n - 1] - t[0],
  };
}

/** Before-vs-after row: the change and whether "after" is better (smaller is better for every metric here). */
export interface MetricChange {
  before: number;
  after: number;
  change: number;
  /** after − before relative to abs(before), NaN when before is 0 or not finite. */
  relative: number;
  improved: boolean;
}

export function compareMetric(before: number, after: number): MetricChange {
  const change = after - before;
  const relative = Number.isFinite(before) && before !== 0 ? change / Math.abs(before) : NaN;
  return { before, after, change, relative, improved: Number.isFinite(change) && Math.abs(after) < Math.abs(before) };
}

/** Before-vs-after table of two validation runs on the same path. */
export function compareValidation(
  before: ValidationMetrics,
  after: ValidationMetrics,
): Record<'endDistance' | 'endHeading' | 'crossPeak' | 'crossRms' | 'overshoot' | 'settlingTime' | 'duration', MetricChange> {
  return {
    endDistance: compareMetric(before.end.distance, after.end.distance),
    endHeading: compareMetric(Math.abs(before.end.heading), Math.abs(after.end.heading)),
    crossPeak: compareMetric(before.crossPeak, after.crossPeak),
    crossRms: compareMetric(before.crossRms, after.crossRms),
    overshoot: compareMetric(before.overshoot, after.overshoot),
    settlingTime: compareMetric(before.settlingTime, after.settlingTime),
    duration: compareMetric(before.duration, after.duration),
  };
}

/** Relative disagreement of two estimates (e.g. RR track width vs a 180° spin) and the 5% flag (§3.6). */
export function agreement(a: number, b: number, tolerance: number = 0.05): { diff: number; flag: boolean } {
  const ref = (Math.abs(a) + Math.abs(b)) / 2;
  if (!Number.isFinite(a) || !Number.isFinite(b) || ref === 0) return { diff: NaN, flag: false };
  const diff = Math.abs(a - b) / ref;
  return { diff, flag: diff > tolerance };
}
