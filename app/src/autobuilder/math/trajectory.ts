// Path sampling and trajectory generation.  Pure and test-importable.
// Java mirror: KineticPathSampler, KineticTrajectoryGenerator, KineticTrajectory.  Operation order in every formula is
// normative (the Java code writes them the same way) so both languages agree within 1e-6 relative.
//
// Implementation choices (the Java mirror must do the same):
//  - Validation messages: "A path needs at least two waypoints", "Waypoint N has an invalid position" (N is 1-based),
//    "Path is too short to drive", "The robot's max wheel speed must be a positive number", and
//    "Constraint “NAME” needs positive limits" / "Path constraints need positive limits".
//  - Corner tangent fallbacks: each candidate is used when the previous one is shorter than EPS_DERIV; the last
//    fallback (P3 − P0) is used as is.
//  - Trajectory.startPose: holonomic -> (x0, y0, idealStartingState.rotationDeg); otherwise
//    (x0, y0, state0.rotationDeg) (= the travel heading, + 180 when reversed).
//  - trajectoryPolyline(traj, step): points at d = m·step for m = 0, 1, ... while d < L − 1e-9, then the final state's
//    point.  A point at distance d interpolates x, y linearly between the states k and k+1 where k is the largest index
//    (<= N − 1) with dist_k <= d, f = (d − dist_k) / (dist_{k+1} − dist_k) (0 when that span is < 1e-12).  A step of 0
//    or less (or NaN) returns every state's point.
//  - The robot block is checked before the constraints: vPhys must be positive ("The robot's max wheel speed must be a
//    positive number") and rEff must be positive ("The robot's wheel spacing must be a positive number"), since wPhys
//    (2.6) divides by rEff.
//  - A tank drive stops at a corner, turns on the spot, and drives on (withTurns): the corner has two samples at the same
//    place, facing in and out, and the time between them is the turn's own (turnTimeS).  A turn spread over the samples
//    beside the corner took the wrong time: too short for some corners, and too long for others.  At a cusp inside a
//    segment, whose place between two samples is not known, it stops at both and turns on the way from one to the other.
//    The same goes for a curve that turns back right beside a corner.
//  - A piece between two samples where every drive stops gets one more sample in its middle (withMiddles): with speed 0
//    at both ends, the target would not move.
import type { AutoFrame, KConstraints, KPath, KPoint, KPose, KProject } from '@shared/protocol';

// ------------------------------------------------------------------------------------------------ constants (2.1)

export const RES_IN = 0.5;
export const ARC_STEPS = 128;
export const EPS_LEN = 1e-9;
export const EPS_DERIV = 1e-6;
export const CORNER_DEG = 2.0;
/** A travel-heading jump between neighbor samples above this is a cusp (the path turns back): a stop point. */
export const CUSP_DEG = 90.0;
export const MIN_PATH_LEN_IN = 0.1;
/** A shorter piece is no way to drive (each half of it needs 1e-9 for its slopes). */
const MIN_PIECE_IN = 2e-9;
/** The app samples no longer path (one point per RES_IN would fill the memory); only the app has this limit. */
export const MAX_PATH_LEN_IN = 20000;
export const POINT_BLEND_IN = 6.0;
export const UNLIMITED_ACC_IN = 10000;
export const UNLIMITED_ANG_ACC = 100000;
export const DEG = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

// ------------------------------------------------------------------------------------------------ angles (2.2)

/** Result in (−180, 180]. */
export function wrapDeg(a: number): number {
  return a - 360 * Math.ceil((a - 180) / 360);
}
export function shortestDeltaDeg(a: number, b: number): number {
  return wrapDeg(b - a);
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ------------------------------------------------------------------------------------------------ Bezier (2.3)

export type BezierControls = [KPoint, KPoint, KPoint, KPoint];

/** P0..P3 of segment i (missing controls = the anchor). */
export function segmentControls(path: KPath, i: number): BezierControls {
  const a = path.waypoints[i];
  const b = path.waypoints[i + 1];
  return [a.anchor, a.nextControl ?? a.anchor, b.prevControl ?? b.anchor, b.anchor];
}

export function bezierPoint(c: BezierControls, u: number): KPoint {
  const a = 1 - u;
  const k0 = a * a * a;
  const k1 = 3 * a * a * u;
  const k2 = 3 * a * u * u;
  const k3 = u * u * u;
  return { x: k0 * c[0].x + k1 * c[1].x + k2 * c[2].x + k3 * c[3].x, y: k0 * c[0].y + k1 * c[1].y + k2 * c[2].y + k3 * c[3].y };
}

export function bezierDeriv(c: BezierControls, u: number): KPoint {
  const a = 1 - u;
  const k0 = 3 * a * a;
  const k1 = 6 * a * u;
  const k2 = 3 * u * u;
  return {
    x: k0 * (c[1].x - c[0].x) + k1 * (c[2].x - c[1].x) + k2 * (c[3].x - c[2].x),
    y: k0 * (c[1].y - c[0].y) + k1 * (c[2].y - c[1].y) + k2 * (c[3].y - c[2].y),
  };
}

export function bezierDeriv2(c: BezierControls, u: number): KPoint {
  const a = 1 - u;
  return {
    x: 6 * a * (c[2].x - 2 * c[1].x + c[0].x) + 6 * u * (c[3].x - 2 * c[2].x + c[1].x),
    y: 6 * a * (c[2].y - 2 * c[1].y + c[0].y) + 6 * u * (c[3].y - 2 * c[2].y + c[1].y),
  };
}

/** de Casteljau split of one segment at u: [left, right] control quadruples (left ends and right starts at B(u)). */
export function splitBezier(c: BezierControls, u: number): [BezierControls, BezierControls] {
  const lerp = (p: KPoint, q: KPoint): KPoint => ({ x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u });
  const p01 = lerp(c[0], c[1]);
  const p12 = lerp(c[1], c[2]);
  const p23 = lerp(c[2], c[3]);
  const p012 = lerp(p01, p12);
  const p123 = lerp(p12, p23);
  const m = lerp(p012, p123);
  return [
    [c[0], p01, p012, m],
    [m, p123, p23, c[3]],
  ];
}

// ------------------------------------------------------------------------------------------------ sampling (2.4, 2.5, 2.7)

export interface PathSample {
  x: number;
  y: number;
  distIn: number;
  /** Waypoint units (segment index + local u). */
  t: number;
  seg: number;
  u: number;
  headingDeg: number;
  curvature: number;
  /** A tangent break above CORNER_DEG at this waypoint: velocity cap 0. */
  corner: boolean;
  /** The travel headings into and out of a corner (deg); none where a segment beside it has no length. */
  turn?: { inDeg: number; outDeg: number };
  /** The curve turns back on itself between the sample before and this one. */
  cusp?: boolean;
}

export interface PathSampling {
  samples: PathSample[];
  /** Cumulative arc length at the start of each segment (length n − 1 + 1: the last entry is the total). */
  segStart: number[];
  /** Arc-length table per segment (ARC_STEPS + 1 entries). */
  tables: number[][];
  lengthIn: number;
  waypointCount: number;
  /** Sample index of each waypoint (base_j; the last waypoint is the last sample). */
  waypointSample: number[];
  /** Bezier controls per segment. */
  controls: BezierControls[];
}

const finite = (p: KPoint | null | undefined) => !p || (Number.isFinite(p.x) && Number.isFinite(p.y));

/** uAtLocal: local u at arc length d of one segment's table. */
function uAtLocal(s: number[], d: number): number {
  // smallest j in [0, ARC_STEPS − 1] with s[j + 1] >= d (the table is non-decreasing: binary search)
  let lo = 0;
  let hi = ARC_STEPS - 1;
  if (!(s[ARC_STEPS] >= d)) {
    lo = ARC_STEPS - 1;
  } else {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s[mid + 1] >= d) hi = mid;
      else lo = mid + 1;
    }
  }
  const j = lo;
  const span = s[j + 1] - s[j];
  let frac = span > 1e-12 ? (d - s[j]) / span : 0;
  frac = clamp(frac, 0, 1);
  return (j + frac) / ARC_STEPS;
}

/** atan2 of a vector in degrees. */
const angleDeg = (x: number, y: number) => Math.atan2(y, x) * RAD2DEG;
const vlen = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** Signed curvature from the first and second derivative; 0 where the curve has no direction. */
function curvatureOf(d1: KPoint, d2: KPoint): number {
  const m = vlen(d1.x, d1.y);
  return m >= EPS_DERIV ? (d1.x * d2.y - d1.y * d2.x) / (m * m * m) : 0;
}

/** Samples the path.  Throws Error with a user-facing message when the path is invalid. */
export function samplePath(path: KPath): PathSampling {
  const w = path.waypoints;
  const n = w ? w.length : 0;
  if (n < 2) throw new Error('A path needs at least two waypoints');
  for (let i = 0; i < n; i++) {
    if (!w[i] || !w[i].anchor || !finite(w[i].anchor) || !finite(w[i].prevControl) || !finite(w[i].nextControl)) {
      throw new Error(`Waypoint ${i + 1} has an invalid position`);
    }
  }
  const controls: BezierControls[] = [];
  const tables: number[][] = [];
  const segStart: number[] = [0];
  for (let i = 0; i < n - 1; i++) {
    const c = segmentControls(path, i);
    controls.push(c);
    const s = new Array<number>(ARC_STEPS + 1);
    s[0] = 0;
    let prev = bezierPoint(c, 0);
    for (let j = 1; j <= ARC_STEPS; j++) {
      const p = bezierPoint(c, j / ARC_STEPS);
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      s[j] = s[j - 1] + Math.sqrt(dx * dx + dy * dy);
      prev = p;
    }
    tables.push(s);
    segStart.push(segStart[i] + s[ARC_STEPS]);
  }
  const L = segStart[n - 1];
  if (!(L >= MIN_PATH_LEN_IN)) throw new Error('Path is too short to drive');
  if (L > MAX_PATH_LEN_IN) throw new Error('Path is too long to drive. Check the waypoint positions');

  // positions, derivatives
  const samples: PathSample[] = [];
  const d1s: KPoint[] = [];
  const d2s: KPoint[] = [];
  const waypointSample: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const s = tables[i];
    const Li = s[ARC_STEPS];
    const K = Math.max(1, Math.ceil(Li / RES_IN - 1e-9));
    waypointSample.push(samples.length);
    const last = i === n - 2;
    for (let k = 0; k <= (last ? K : K - 1); k++) {
      let u: number;
      let dist: number;
      let t: number;
      if (last && k === K) {
        u = 1;
        dist = L;
        t = n - 1;
      } else {
        const d = (k * Li) / K;
        u = uAtLocal(s, d);
        dist = segStart[i] + d;
        t = i + u;
      }
      const p = bezierPoint(controls[i], u);
      d1s.push(bezierDeriv(controls[i], u));
      d2s.push(bezierDeriv2(controls[i], u));
      samples.push({ x: p.x, y: p.y, distIn: dist, t, seg: i, u, headingDeg: 0, curvature: 0, corner: false });
    }
  }
  waypointSample.push(samples.length - 1);

  // headings and curvature (2.7)
  const N = samples.length - 1;
  for (let k = 0; k <= N; k++) {
    const d1 = d1s[k];
    const d2 = d2s[k];
    const m = Math.sqrt(d1.x * d1.x + d1.y * d1.y);
    let h: number;
    if (m >= EPS_DERIV) {
      h = angleDeg(d1.x, d1.y);
    } else {
      const a = samples[k > 0 ? k - 1 : 0];
      const b = samples[k < N ? k + 1 : N];
      const cx = b.x - a.x;
      const cy = b.y - a.y;
      if (Math.sqrt(cx * cx + cy * cy) >= EPS_LEN) h = angleDeg(cx, cy);
      else h = k > 0 ? samples[k - 1].headingDeg : 0;
    }
    samples[k].headingDeg = wrapDeg(h);
    samples[k].curvature = curvatureOf(d1, d2);
  }

  // corners at interior waypoints
  for (let j = 1; j <= n - 2; j++) {
    const a = controls[j - 1];
    let tix = 3 * (a[3].x - a[2].x);
    let tiy = 3 * (a[3].y - a[2].y);
    if (vlen(tix, tiy) < EPS_DERIV) {
      tix = a[3].x - a[1].x;
      tiy = a[3].y - a[1].y;
    }
    if (vlen(tix, tiy) < EPS_DERIV) {
      tix = a[3].x - a[0].x;
      tiy = a[3].y - a[0].y;
    }
    const b = controls[j];
    let tox = 3 * (b[1].x - b[0].x);
    let toy = 3 * (b[1].y - b[0].y);
    if (vlen(tox, toy) < EPS_DERIV) {
      tox = b[2].x - b[0].x;
      toy = b[2].y - b[0].y;
    }
    if (vlen(tox, toy) < EPS_DERIV) {
      tox = b[3].x - b[0].x;
      toy = b[3].y - b[0].y;
    }
    const inDeg = angleDeg(tix, tiy);
    const outDeg = angleDeg(tox, toy);
    if (Math.abs(shortestDeltaDeg(inDeg, outDeg)) > CORNER_DEG) {
      const c = samples[waypointSample[j]];
      c.corner = true;
      if (vlen(tix, tiy) >= EPS_DERIV && vlen(tox, toy) >= EPS_DERIV) c.turn = { inDeg, outDeg };
    }
  }
  // cusps inside a segment (controls that make the curve turn back on itself, e.g. collinear controls past the other
  // anchor): the curvature there can read 0, so without a stop the robot would reverse at full speed
  for (let k = 1; k <= N; k++) {
    if (!samples[k - 1].corner && !samples[k].corner && Math.abs(shortestDeltaDeg(samples[k - 1].headingDeg, samples[k].headingDeg)) > CUSP_DEG) {
      samples[k].corner = true;
      samples[k].cusp = true;
    }
  }

  return { samples, segStart, tables, lengthIn: L, waypointCount: n, waypointSample, controls };
}

/** The sampling for a drive that turns on the spot: two samples at each corner of a waypoint, facing in and out. */
function withTurns(s: PathSampling): PathSampling {
  if (!s.samples.some((p) => p.turn)) return s;
  const samples: PathSample[] = [];
  const at = s.samples.map((p) => {
    if (p.turn) samples.push({ ...p, headingDeg: wrapDeg(p.turn.inDeg) }, { ...p, headingDeg: wrapDeg(p.turn.outDeg) });
    else samples.push(p);
    return samples.length - 1;
  });
  // a curve that turns back on itself right beside a stop: only now does each corner have its heading on that side (one
  // without turn headings can have the heading of either side)
  const headed = (p: PathSample) => !p.corner || p.cusp || !!p.turn;
  for (let k = 1; k < samples.length; k++) {
    const [a, b] = [samples[k - 1], samples[k]];
    if (headed(a) && headed(b) && b.distIn - a.distIn >= 1e-12 && Math.abs(shortestDeltaDeg(a.headingDeg, b.headingDeg)) > CUSP_DEG) {
      samples[k] = { ...b, corner: true, cusp: true };
    }
  }
  return { ...s, samples, waypointSample: s.waypointSample.map((k) => at[k]) };
}

/** The sampling with one more sample in the middle of each piece that has a stop at both of its ends: with speed 0 at
 *  both, the target would not move.  Where the drive turns on its way through a cusp (onSpot), the turn moves it. */
function withMiddles(s: PathSampling, onSpot: boolean, startsAtRest: boolean, endsAtRest: boolean): PathSampling {
  const last = s.samples.length - 1;
  const rests = s.samples.map((p, k) => p.corner || (k === 0 && startsAtRest) || (k === last ? endsAtRest : onSpot && !!s.samples[k + 1].cusp));
  const samples: PathSample[] = [];
  const at = s.samples.map((p, k) => {
    const a = s.samples[k - 1];
    if (k > 0 && rests[k - 1] && rests[k] && !(onSpot && p.cusp) && p.distIn - a.distIn >= MIN_PIECE_IN) samples.push(middle(a, p, s.controls[a.seg]));
    samples.push(p);
    return samples.length - 1;
  });
  return samples.length === s.samples.length ? s : { ...s, samples, waypointSample: s.waypointSample.map((k) => at[k]) };
}

/** Halfway between two neighbor samples, on the straight line that the target takes there.  Its curvature is the
 *  curve's own at that place where this is less than the average of the two ends: a very short handle gives an end a
 *  huge one, where the robot stands, and the average would slow the middle to a creep. */
function middle(a: PathSample, b: PathSample, c: BezierControls): PathSample {
  const u = (a.t + b.t) / 2 - a.seg;
  const d1 = bezierDeriv(c, u);
  const own = curvatureOf(d1, bezierDeriv2(c, u));
  const mean = (a.curvature + b.curvature) / 2;
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distIn: (a.distIn + b.distIn) / 2,
    t: (a.t + b.t) / 2,
    seg: a.seg,
    u,
    headingDeg: wrapDeg(a.headingDeg + shortestDeltaDeg(a.headingDeg, b.headingDeg) / 2),
    // a middle without a direction says nothing about how the curve bends: the average stays
    curvature: vlen(d1.x, d1.y) >= EPS_DERIV && Math.abs(own) < Math.abs(mean) ? own : mean,
    corner: false,
  };
}

/** Arc length at parameter t. */
export function distanceAtT(s: PathSampling, t: number): number {
  const n = s.waypointCount;
  const tc = clamp(t, 0, n - 1);
  const i = Math.min(Math.floor(tc), n - 2);
  const u = tc - i;
  const j = Math.min(Math.floor(u * ARC_STEPS), ARC_STEPS - 1);
  const f = u * ARC_STEPS - j;
  const tab = s.tables[i];
  return s.segStart[i] + tab[j] + f * (tab[j + 1] - tab[j]);
}

/** Parameter t at arc length d. */
export function tAtDistance(s: PathSampling, d: number): number {
  const n = s.waypointCount;
  const dc = clamp(d, 0, s.lengthIn);
  let i = 0;
  for (let k = 1; k <= n - 2; k++) if (s.segStart[k] <= dc) i = k;
  return i + uAtLocal(s.tables[i], dc - s.segStart[i]);
}

/** Point and travel heading on the curve at waypoint t (exact Bezier evaluation, for editor drawing). */
export function pointAtT(s: PathSampling, t: number): { x: number; y: number; headingDeg: number } {
  const n = s.waypointCount;
  const tc = clamp(t, 0, n - 1);
  const i = Math.min(Math.floor(tc), n - 2);
  const u = tc - i;
  const c = s.controls[i];
  const p = bezierPoint(c, u);
  const d = bezierDeriv(c, u);
  const m = Math.sqrt(d.x * d.x + d.y * d.y);
  let h: number;
  if (m >= EPS_DERIV) h = angleDeg(d.x, d.y);
  else {
    // fall back to the nearest sample's heading
    const k = nearestSampleIndexByDist(s.samples, distanceAtT(s, tc));
    h = s.samples[k].headingDeg;
  }
  return { x: p.x, y: p.y, headingDeg: wrapDeg(h) };
}

function nearestSampleIndexByDist(samples: { distIn: number }[], d: number): number {
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].distIn <= d) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// ------------------------------------------------------------------------------------------------ trajectory (2.8-2.12)

export interface TrajState {
  timeS: number;
  x: number;
  y: number;
  /** Direction of travel, (−180, 180]. */
  headingDeg: number;
  /** Robot rotation, (−180, 180]. */
  rotationDeg: number;
  velIn: number;
  accIn: number;
  angVelDeg: number;
  curvature: number;
  distIn: number;
  t: number;
}

export interface Trajectory {
  states: TrajState[];
  totalTimeS: number;
  lengthIn: number;
  sampling: PathSampling;
  holonomic: boolean;
  /** The path it was generated from (already alliance-flipped when that applies); its frame is the states' frame. */
  path: KPath;
  frame: AutoFrame;
  /** Start pose for an auto, in the path frame. */
  startPose: KPose;
  /** Per-sample velocity cap (in/s) after all constraints (for drawing and tests). */
  vmax: number[];
  /** The turn acceleration (deg/s²) of a turn on the spot that ends at this sample; 0 elsewhere. */
  spotAcc: number[];
}

export interface TrajectoryResult {
  traj: Trajectory | null;
  error: string | null;
}

/** Resolved limits of one constraint set. */
export interface ResolvedLimits {
  maxVel: number;
  acc: number;
  dec: number;
  cent: number;
  angVel: number;
  angAcc: number;
}

/** Robot physical caps; same numbers as model.ts physicalLimits. */
export function physicalCaps(project: KProject): { vPhys: number; wPhys: number; rEff: number } {
  const r = project.robot;
  // mecanum: a turn needs omega·(trackWidth/2 + wheelbase/2) of wheel speed (KineticMecanum); swerve, X-drive: the
  // distance to the wheel
  const rEff =
    r.drivetrain === 'tank'
      ? r.trackWidthIn / 2
      : r.drivetrain === 'mecanum'
        ? (r.trackWidthIn + r.wheelbaseIn) / 2
        : Math.sqrt((r.trackWidthIn / 2) * (r.trackWidthIn / 2) + (r.wheelbaseIn / 2) * (r.wheelbaseIn / 2));
  const vPhys = r.maxWheelSpeedIn * project.batteryScale;
  const wPhys = (vPhys / rEff) * RAD2DEG;
  return { vPhys, wPhys, rEff };
}

const pos = (v: number) => Number.isFinite(v) && v > 0;

function checkConstraints(c: KConstraints, label: string): void {
  if (c.unlimited) return;
  const ok =
    pos(c.maxVelIn) && pos(c.maxAccIn) && pos(c.maxAngVelDeg) && pos(c.maxAngAccDeg) && (c.maxDecIn === null || pos(c.maxDecIn)) && (c.maxCentripetalIn === null || pos(c.maxCentripetalIn));
  if (!ok) throw new Error(label);
}

export function resolveLimits(c: KConstraints, vPhys: number, wPhys: number): ResolvedLimits {
  if (c.unlimited) return { maxVel: vPhys, acc: UNLIMITED_ACC_IN, dec: UNLIMITED_ACC_IN, cent: UNLIMITED_ACC_IN, angVel: wPhys, angAcc: UNLIMITED_ANG_ACC };
  return {
    maxVel: c.maxVelIn,
    acc: c.maxAccIn,
    dec: c.maxDecIn ?? c.maxAccIn,
    cent: c.maxCentripetalIn ?? c.maxAccIn,
    angVel: c.maxAngVelDeg,
    angAcc: c.maxAngAccDeg,
  };
}

/** holonomic = path.holonomic ?? project.holonomic. */
export function isHolonomic(path: KPath, project: KProject): boolean {
  return path.holonomic ?? project.holonomic;
}

/** Rotation track (unwrapped, degrees) for the samples of a path. */
export function rotationTrack(path: KPath, project: KProject, sm: PathSampling): number[] {
  const samples = sm.samples;
  const N = samples.length - 1;
  const L = sm.lengthIn;
  const raw = new Array<number>(N + 1);
  if (!isHolonomic(path, project)) {
    const add = path.reversed ? 180 : 0;
    for (let k = 0; k <= N; k++) raw[k] = samples[k].headingDeg + add;
  } else {
    // 1. targets by distance
    const sorted = path.rotationTargets.map((r, i) => ({ r, i })).sort((a, b) => a.r.t - b.r.t || a.i - b.i);
    const T: { d: number; r: number }[] = [{ d: 0, r: path.idealStartingState.rotationDeg }];
    for (const { r } of sorted) T.push({ d: distanceAtT(sm, r.t), r: r.rotationDeg });
    T.push({ d: L, r: path.goalEndState.rotationDeg });
    // 3. zone distances (once)
    const zones = path.pointTowardsZones.map((z) => {
      const mech = z.mechanism ? project.robot.mechanisms.find((m) => m.name === z.mechanism) : undefined;
      return { z, dMin: distanceAtT(sm, z.minT), dMax: distanceAtT(sm, z.maxT), mechHeading: mech ? mech.headingDeg : 0 };
    });
    let a = 0;
    for (let k = 0; k <= N; k++) {
      const dist = samples[k].distIn;
      // 2. base: last a (excluding the final entry) with T[a].d <= dist (dist is non-decreasing, so a only grows)
      while (a + 1 < T.length - 1 && T[a + 1].d <= dist) a++;
      const b = a + 1;
      const span = T[b].d - T[a].d;
      const f = span < 1e-9 ? 1 : clamp((dist - T[a].d) / span, 0, 1);
      const base = T[a].r + f * shortestDeltaDeg(T[a].r, T[b].r);
      let r = base;
      for (const zz of zones) {
        const z = zz.z;
        const aim = Math.atan2(z.y - samples[k].y, z.x - samples[k].x) * RAD2DEG + z.offsetDeg - zz.mechHeading;
        if (zz.dMin <= dist && dist <= zz.dMax) {
          r = aim;
          break;
        }
        if (zz.dMin > 0 && zz.dMin - POINT_BLEND_IN <= dist && dist < zz.dMin) {
          const g = (dist - (zz.dMin - POINT_BLEND_IN)) / POINT_BLEND_IN;
          r = base + g * shortestDeltaDeg(base, aim);
          break;
        }
        if (zz.dMax < L && zz.dMax < dist && dist <= zz.dMax + POINT_BLEND_IN) {
          const g = 1 - (dist - zz.dMax) / POINT_BLEND_IN;
          r = base + g * shortestDeltaDeg(base, aim);
          break;
        }
      }
      raw[k] = r;
    }
  }
  // 4. unwrap
  const theta = new Array<number>(N + 1);
  theta[0] = wrapDeg(raw[0]);
  for (let k = 1; k <= N; k++) theta[k] = theta[k - 1] + shortestDeltaDeg(theta[k - 1], raw[k]);
  return theta;
}

/** How far a turn on the spot of `T` seconds is after `tau` (0 to 1), and its speed then (deg/s): up, steady, and down. */
function turnAt(deg: number, T: number, acc: number, tau: number): { f: number; vel: number } {
  const ramp = (T - Math.sqrt(Math.max(0, T * T - (4 * deg) / acc))) / 2;
  const left = T - tau;
  const done = tau < ramp ? (acc * tau * tau) / 2 : left < ramp ? deg - (acc * left * left) / 2 : acc * ramp * (tau - ramp / 2);
  return { f: clamp(done / deg, 0, 1), vel: acc * Math.max(0, Math.min(tau, ramp, left)) };
}

/** Seconds to turn `deg` on the spot from rest to rest. */
function turnTimeS(deg: number, angVel: number, angAcc: number): number {
  return deg <= (angVel * angVel) / angAcc ? 2 * Math.sqrt(deg / angAcc) : deg / angVel + angVel / angAcc;
}

/** Generates the time-parameterized trajectory of a path.  Throws Error with a user-facing message for invalid paths or constraints. */
export function generateTrajectory(path: KPath, project: KProject): Trajectory {
  // a path that a mecanum or a swerve drive follows with its front keeps one sample per corner
  const onSpot = project.robot.drivetrain === 'tank' && !isHolonomic(path, project);
  const plain = samplePath(path);
  const sm = withMiddles(onSpot ? withTurns(plain) : plain, onSpot, path.idealStartingState.velocityIn <= 1e-9, path.goalEndState.velocityIn <= 1e-9);
  const samples = sm.samples;
  const N = samples.length - 1;
  const { vPhys, wPhys, rEff } = physicalCaps(project);
  if (!pos(vPhys)) throw new Error("The robot's max wheel speed must be a positive number");
  if (!pos(rEff)) throw new Error("The robot's wheel spacing must be a positive number");
  const G = path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints;
  checkConstraints(G, 'Path constraints need positive limits');
  for (const z of path.constraintZones) checkConstraints(z.constraints, `Constraint “${z.name}” needs positive limits`);
  const holonomic = isHolonomic(path, project);

  const theta = rotationTrack(path, project, sm);
  const dist = samples.map((s) => s.distIn);

  // slopes (deg/in)
  const sf = new Array<number>(N);
  for (let k = 0; k < N; k++) {
    const den = dist[k + 1] - dist[k];
    sf[k] = den < 1e-9 || (onSpot && samples[k + 1].cusp) ? 0 : (theta[k + 1] - theta[k]) / den;
  }
  const sc = new Array<number>(N + 1);
  const sm2 = new Array<number>(N + 1);
  for (let k = 0; k <= N; k++) {
    sc[k] = Math.max(k > 0 ? Math.abs(sf[k - 1]) : 0, k < N ? Math.abs(sf[k]) : 0);
    if (k === 0) sm2[k] = sf[0];
    else if (k === N) sm2[k] = sf[N - 1];
    else {
      const den = dist[k + 1] - dist[k - 1];
      sm2[k] = den >= 1e-9 ? (theta[k + 1] - theta[k - 1]) / den : 0;
    }
  }

  // constraints per sample (2.9)
  const gLim = resolveLimits(G, vPhys, wPhys);
  const zLim = path.constraintZones.map((z) => resolveLimits(z.constraints, vPhys, wPhys));
  const vmax = new Array<number>(N + 1);
  const aLim = new Array<number>(N + 1);
  const dLim = new Array<number>(N + 1);
  const spot = new Array<number>(N + 1).fill(0);
  const spotAcc = new Array<number>(N + 1).fill(0);
  for (let k = 0; k <= N; k++) {
    const t = samples[k].t;
    let C = gLim;
    for (let zi = 0; zi < path.constraintZones.length; zi++) {
      const z = path.constraintZones[zi];
      if (z.minT <= t && t <= z.maxT) {
        C = zLim[zi];
        break;
      }
    }
    const s = sc[k];
    const kap = Math.abs(samples[k].curvature);
    let v = Math.min(C.maxVel, vPhys / (1 + s * DEG * rEff));
    if (kap > 1e-9) v = Math.min(v, Math.sqrt(C.cent / kap));
    if (s > 1e-9) v = Math.min(v, C.angVel / s);
    if (samples[k].corner || (onSpot && k < N && samples[k + 1].cusp)) v = Math.min(v, 0);
    vmax[k] = v;
    aLim[k] = s > 1e-9 ? Math.min(C.acc, C.angAcc / s) : C.acc;
    dLim[k] = s > 1e-9 ? Math.min(C.dec, C.angAcc / s) : C.dec;
    if (onSpot && k > 0 && (samples[k].cusp || dist[k] - dist[k - 1] < 1e-12)) {
      const way = dist[k] - dist[k - 1];
      spot[k] = Math.max(turnTimeS(Math.abs(theta[k] - theta[k - 1]), Math.min(C.angVel, wPhys), C.angAcc), 2 * Math.sqrt(way / Math.min(C.acc, C.dec)));
      spotAcc[k] = C.angAcc;
    }
  }

  // velocity profile (2.10)
  const vStart = Math.min(path.idealStartingState.velocityIn, vmax[0]);
  const vEnd = Math.min(path.goalEndState.velocityIn, vmax[N]);
  const vf = new Array<number>(N + 1);
  vf[0] = vStart;
  for (let k = 1; k <= N; k++) {
    const ds = dist[k] - dist[k - 1];
    vf[k] = Math.min(vmax[k], Math.sqrt(vf[k - 1] * vf[k - 1] + 2 * aLim[k - 1] * ds));
  }
  const v = new Array<number>(N + 1);
  v[N] = Math.min(vEnd, vf[N]);
  for (let k = N - 1; k >= 0; k--) {
    const ds = dist[k + 1] - dist[k];
    v[k] = Math.min(vf[k], Math.sqrt(v[k + 1] * v[k + 1] + 2 * dLim[k] * ds));
  }

  // time and states (2.11)
  const time = new Array<number>(N + 1);
  time[0] = 0;
  for (let k = 1; k <= N; k++) {
    const ds = dist[k] - dist[k - 1];
    const vs = v[k - 1] + v[k];
    const dt = vs > 1e-9 ? (2 * ds) / vs : ds < 1e-12 || spot[k] > 0 ? spot[k] : 2 * Math.sqrt(ds / aLim[k - 1]);
    time[k] = time[k - 1] + dt;
  }
  const acc = new Array<number>(N + 1);
  for (let k = 0; k < N; k++) {
    const ds = dist[k + 1] - dist[k];
    acc[k] = ds > 1e-12 ? (v[k + 1] * v[k + 1] - v[k] * v[k]) / (2 * ds) : 0;
  }
  acc[N] = acc[N - 1];

  const states: TrajState[] = new Array(N + 1);
  for (let k = 0; k <= N; k++) {
    const s = samples[k];
    states[k] = {
      timeS: time[k],
      x: s.x,
      y: s.y,
      headingDeg: s.headingDeg,
      rotationDeg: wrapDeg(theta[k]),
      velIn: v[k],
      accIn: acc[k],
      angVelDeg: sm2[k] * v[k],
      curvature: s.curvature,
      distIn: s.distIn,
      t: s.t,
    };
  }
  const startPose: KPose = {
    x: states[0].x,
    y: states[0].y,
    rotationDeg: holonomic ? path.idealStartingState.rotationDeg : states[0].rotationDeg,
  };
  return { states, totalTimeS: time[N], lengthIn: sm.lengthIn, sampling: sm, holonomic, path, frame: path.frame, startPose, vmax, spotAcc };
}

/** generateTrajectory without throwing. */
export function tryGenerateTrajectory(path: KPath, project: KProject): TrajectoryResult {
  try {
    return { traj: generateTrajectory(path, project), error: null };
  } catch (e) {
    return { traj: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Largest k in [0, N − 1] with key(k) <= v (0 when none). */
function floorIndex(states: TrajState[], v: number, key: 'timeS' | 'distIn'): number {
  let lo = 0;
  let hi = states.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (states[mid][key] <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The trajectory state at timeS. */
export function sampleAt(traj: Trajectory, timeS: number): TrajState {
  const st = traj.states;
  const N = st.length - 1;
  if (N === 0) return { ...st[0] };
  const time = clamp(timeS, 0, st[N].timeS);
  const k = floorIndex(st, time, 'timeS');
  const A = st[k];
  const B = st[k + 1];
  const dt = B.timeS - A.timeS;
  const tau = time - A.timeS;
  const a = dt > 1e-12 ? (B.velIn - A.velIn) / dt : 0;
  const s = A.velIn * tau + 0.5 * a * tau * tau;
  const ds = B.distIn - A.distIn;
  let f = ds > 1e-12 ? clamp(s / ds, 0, 1) : dt > 1e-12 ? tau / dt : 0;
  let spin: number | null = null;
  const turn = shortestDeltaDeg(A.rotationDeg, B.rotationDeg);
  if (traj.spotAcc[k + 1] > 0 && dt > 1e-12 && turn !== 0) {
    const now = turnAt(Math.abs(turn), dt, traj.spotAcc[k + 1], tau);
    f = now.f;
    spin = turn > 0 ? now.vel : -now.vel;
  }
  const lin = (p: number, q: number) => p + f * (q - p);
  return {
    timeS: time,
    x: lin(A.x, B.x),
    y: lin(A.y, B.y),
    headingDeg: wrapDeg(A.headingDeg + f * shortestDeltaDeg(A.headingDeg, B.headingDeg)),
    rotationDeg: wrapDeg(A.rotationDeg + f * turn),
    velIn: A.velIn + a * tau,
    accIn: a,
    angVelDeg: spin ?? lin(A.angVelDeg, B.angVelDeg),
    curvature: lin(A.curvature, B.curvature),
    distIn: lin(A.distIn, B.distIn),
    t: lin(A.t, B.t),
  };
}

/** The time at which the trajectory reaches distance d. */
export function timeAtDistance(traj: Trajectory, d: number): number {
  const st = traj.states;
  const N = st.length - 1;
  if (N === 0) return 0;
  const dc = clamp(d, 0, st[N].distIn);
  const k = floorIndex(st, dc, 'distIn');
  const A = st[k];
  const B = st[k + 1];
  const s = dc - A.distIn;
  const dt = B.timeS - A.timeS;
  const a = dt > 1e-12 ? (B.velIn - A.velIn) / dt : 0;
  const vk = A.velIn;
  const tau = Math.abs(a) < 1e-9 ? (vk > 1e-9 ? s / vk : 0) : (-vk + Math.sqrt(Math.max(0, vk * vk + 2 * a * s))) / a;
  return A.timeS + clamp(tau, 0, dt);
}

export function timeAtT(traj: Trajectory, t: number): number {
  return timeAtDistance(traj, distanceAtT(traj.sampling, t));
}

/** Position on the trajectory at a distance (linear between states). */
export function pointAtDistance(traj: Trajectory, d: number): KPoint {
  const st = traj.states;
  const N = st.length - 1;
  if (N === 0) return { x: st[0].x, y: st[0].y };
  const k = floorIndex(st, d, 'distIn');
  const A = st[k];
  const B = st[k + 1];
  const span = B.distIn - A.distIn;
  const f = span > 1e-12 ? clamp((d - A.distIn) / span, 0, 1) : 0;
  return { x: A.x + f * (B.x - A.x), y: A.y + f * (B.y - A.y) };
}

/** [x0, y0, x1, y1, ...] every stepIn of distance plus the end point (route plans, drawing).  See the header. */
export function trajectoryPolyline(traj: Trajectory, stepIn: number): number[] {
  const st = traj.states;
  const L = st[st.length - 1].distIn;
  const out: number[] = [];
  if (!(stepIn > 0)) {
    // every state (same as Java KineticTrajectory.polyline)
    for (const s of st) out.push(s.x, s.y);
    return out;
  }
  const step = stepIn;
  for (let m = 0; m * step < L - 1e-9; m++) {
    const p = pointAtDistance(traj, m * step);
    out.push(p.x, p.y);
  }
  const e = st[st.length - 1];
  out.push(e.x, e.y);
  return out;
}
