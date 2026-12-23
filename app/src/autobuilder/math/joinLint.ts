// Join lint and the curvature strip's data (R23; K12-07, trimmed: no raw jerk plot).  Pure and test-importable.
//
// At a smooth interior waypoint (the tangent does not break there, so the robot drives through without stopping) the
// curvature on both sides should match, or the sideways acceleration v²·κ jumps at once as the robot passes it.  A
// jump the robot feels (at least JOIN_JUMP_FRACTION of the sideways limit there, and at least JOIN_JUMP_MIN_IN) is a
// lint row.  "Smooth join" changes ONE handle length of that waypoint so both curvatures match (G2): the handle keeps
// its direction, so the path stays G1.  That change also moves the curvature at the far end of the same segment; this
// is accepted (a full C2 rule would ripple through every handle of the path).
//
// The math, for a cubic segment P0..P3 with a handle of length a along the unit tangent T:
//   curvature at the start  = (2/3)·T×(P2 − P0) / a²   (a = |P1 − P0|, T = (P1 − P0)/a)
//   curvature at the end    = (2/3)·T×(P1 − P3) / b²   (b = |P3 − P2|, T = (P3 − P2)/b)
// so a handle length that gives a target curvature k is sqrt((2/3)·h / k), when h and k have the same sign.
import type { KPath, KPoint, KProject } from '@shared/protocol';
import { listText } from '../../lib/text.ts';
import { CORNER_DEG, RAD2DEG, UNLIMITED_ACC_IN, physicalCaps, resolveLimits, segmentControls, shortestDeltaDeg, type Trajectory } from './trajectory.ts';

/** A join is a lint row when its sideways-acceleration jump is at least this share of the sideways limit there. */
export const JOIN_JUMP_FRACTION = 0.25;
/** ... and at least this many in/s² (so a slow or nearly straight join is never listed). */
export const JOIN_JUMP_MIN_IN = 5;
/** Shortest handle "Smooth join" sets (in). */
export const SMOOTH_MIN_HANDLE_IN = 1;
/** Curvatures this close (1/in, or as a share of the larger one) already match: "Smooth join" leaves the join alone. */
export const SMOOTH_CURV_TOL = 1e-4;
export const SMOOTH_CURV_REL_TOL = 2e-3;
/** Farthest the editor's 3-decimal rounding moves a control point (in): it turns a short handle a little. */
const ROUND_IN = 0.00071;
/** Handles shorter than this have no direction (in). */
const EPS_HANDLE = 1e-6;

const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
const vlen = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** The two curvatures (1/in, signed: left turns positive) at interior waypoint j and what sets them. */
export interface JoinGeometry {
  waypoint: number;
  /** Curvature at the end of the segment into the waypoint, and at the start of the segment out of it. */
  curvIn: number;
  curvOut: number;
  /** Tangent break at the waypoint (deg, absolute). */
  turnDeg: number;
  prevLen: number;
  nextLen: number;
  /** T×(P1 − P3) of the incoming segment and T×(P2 − P0) of the outgoing one (see the header). */
  hIn: number;
  hOut: number;
  /** Curvature that rounding the handles to 3 decimals can add on either side (1/in). */
  roundCurv: number;
}

/** Curvature on both sides of interior waypoint j; null at the ends or when a handle is missing (no direction). */
export function joinGeometry(path: KPath, j: number): JoinGeometry | null {
  const n = path.waypoints.length;
  if (j <= 0 || j >= n - 1) return null;
  const w = path.waypoints[j];
  if (!w.prevControl || !w.nextControl) return null;
  const A = w.anchor;
  const prevLen = vlen(A.x - w.prevControl.x, A.y - w.prevControl.y);
  const nextLen = vlen(w.nextControl.x - A.x, w.nextControl.y - A.y);
  if (prevLen < EPS_HANDLE || nextLen < EPS_HANDLE) return null;
  const tix = (A.x - w.prevControl.x) / prevLen;
  const tiy = (A.y - w.prevControl.y) / prevLen;
  const tox = (w.nextControl.x - A.x) / nextLen;
  const toy = (w.nextControl.y - A.y) / nextLen;
  const p1: KPoint = segmentControls(path, j - 1)[1];
  const p2: KPoint = segmentControls(path, j)[2];
  const hIn = cross(tix, tiy, p1.x - A.x, p1.y - A.y);
  const hOut = cross(tox, toy, p2.x - A.x, p2.y - A.y);
  const turnDeg = Math.abs(shortestDeltaDeg(Math.atan2(tiy, tix) * RAD2DEG, Math.atan2(toy, tox) * RAD2DEG));
  const roundCurv = (2 / 3) * ROUND_IN * Math.max(vlen(p1.x - A.x, p1.y - A.y) / prevLen ** 3, vlen(p2.x - A.x, p2.y - A.y) / nextLen ** 3);
  return { waypoint: j, curvIn: ((2 / 3) * hIn) / (prevLen * prevLen), curvOut: ((2 / 3) * hOut) / (nextLen * nextLen), turnDeg, prevLen, nextLen, hIn, hOut, roundCurv };
}

/** The one handle "Smooth join" changes, and its new length (in). */
export interface JoinFix {
  handle: 'prev' | 'next';
  lengthIn: number;
}

/** The handle length that gives curvature `target`, or null when no length can (opposite signs, or a straight side). */
function lengthFor(h: number, target: number): number | null {
  if (!(Math.abs(target) > 1e-9) || h * target <= 0) return null;
  return Math.sqrt(((2 / 3) * h) / target);
}

/**
 * The smallest one-handle change that makes the curvature match on both sides of waypoint j: either the outgoing
 * handle takes the incoming curvature, or the incoming handle takes the outgoing one, whichever changes its length by
 * the smaller factor.  A new length must stay between SMOOTH_MIN_HANDLE_IN and the distance to the neighbor waypoint
 * on that side.  Null when the curvatures already match (a straight or smooth join), the join is a corner, a handle is
 * missing, the waypoint is locked, or no length can do it (the curve bends the other way on one side, or one side is
 * straight).
 */
export function smoothJoinFix(path: KPath, j: number): JoinFix | null {
  const g = joinGeometry(path, j);
  if (!g || g.turnDeg > CORNER_DEG || path.waypoints[j].locked) return null;
  const tol = Math.max(SMOOTH_CURV_TOL, g.roundCurv, SMOOTH_CURV_REL_TOL * Math.max(Math.abs(g.curvIn), Math.abs(g.curvOut)));
  if (Math.abs(g.curvIn - g.curvOut) <= tol) return null;
  const A = path.waypoints[j].anchor;
  const prevChord = vlen(A.x - path.waypoints[j - 1].anchor.x, A.y - path.waypoints[j - 1].anchor.y);
  const nextChord = vlen(path.waypoints[j + 1].anchor.x - A.x, path.waypoints[j + 1].anchor.y - A.y);
  const cands: (JoinFix & { cost: number })[] = [];
  const next = lengthFor(g.hOut, g.curvIn);
  if (next !== null && next >= SMOOTH_MIN_HANDLE_IN && next <= nextChord) cands.push({ handle: 'next', lengthIn: next, cost: Math.abs(Math.log(next / g.nextLen)) });
  const prev = lengthFor(g.hIn, g.curvOut);
  if (prev !== null && prev >= SMOOTH_MIN_HANDLE_IN && prev <= prevChord) cands.push({ handle: 'prev', lengthIn: prev, cost: Math.abs(Math.log(prev / g.prevLen)) });
  if (!cands.length) return null;
  cands.sort((a, b) => a.cost - b.cost);
  return { handle: cands[0].handle, lengthIn: cands[0].lengthIn };
}

/** The sideways (centripetal) acceleration limit at waypoint t: the constraint zone there, else the path's limits. */
export function sidewaysLimitAt(path: KPath, project: KProject, t: number): number {
  const { vPhys, wPhys } = physicalCaps(project);
  let C = path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints;
  for (const z of path.constraintZones) {
    if (z.minT <= t && t <= z.maxT) {
      C = z.constraints;
      break;
    }
  }
  return resolveLimits(C, vPhys, wPhys).cent;
}

/** A smooth join whose curvature jump the robot feels. */
export interface JoinIssue {
  /** Interior waypoint index (0-based). */
  waypoint: number;
  /** Trajectory time at the waypoint (s). */
  timeS: number;
  /** Speed through the waypoint (in/s). */
  speedIn: number;
  curvIn: number;
  curvOut: number;
  /** Jump in sideways acceleration, speed² × |curvIn − curvOut| (in/s²). */
  jumpIn: number;
  /** Sideways acceleration limit there (in/s²). */
  limitIn: number;
  /** What "Smooth join" changes, or null when it cannot fix this join. */
  fix: JoinFix | null;
}

/** The smooth joins of a trajectory's path where the sideways acceleration jumps (see the header for the rule). */
export function lintJoins(traj: Trajectory, project: KProject): JoinIssue[] {
  const path = traj.path;
  const out: JoinIssue[] = [];
  for (let j = 1; j < path.waypoints.length - 1; j++) {
    const g = joinGeometry(path, j);
    if (!g || g.turnDeg > CORNER_DEG) continue;
    const st = traj.states[traj.sampling.waypointSample[j]];
    if (!st) continue;
    const v = st.velIn;
    const jump = v * v * Math.abs(g.curvIn - g.curvOut);
    const limit = sidewaysLimitAt(path, project, j);
    if (jump < JOIN_JUMP_MIN_IN || jump < JOIN_JUMP_FRACTION * limit) continue;
    out.push({ waypoint: j, timeS: st.timeS, speedIn: v, curvIn: g.curvIn, curvOut: g.curvOut, jumpIn: jump, limitIn: limit, fix: smoothJoinFix(path, j) });
  }
  return out;
}

/** The Issues panel's words for a join issue (the waypoint number is 1-based, as everywhere in the editor). */
export function joinIssueText(issue: JoinIssue): string {
  return `The curve changes suddenly at waypoint ${issue.waypoint + 1}, so sideways acceleration jumps by ${Math.round(issue.jumpIn)} in/s²`;
}

// ------------------------------------------------------------------------------------------------ the curvature strip

/** One point of the strip: time, sideways acceleration (in/s², absolute), curvature (1/in, absolute), limit there. */
export interface CurvaturePoint {
  timeS: number;
  lateralIn: number;
  curv: number;
  limitIn: number;
}

export interface CurvatureLine {
  points: CurvaturePoint[];
  totalS: number;
  /** Highest sideways acceleration and when (s). */
  peakLateralIn: number;
  peakAtS: number;
  /** Tightest turn radius on the way (in), null when the path is straight. */
  minRadiusIn: number | null;
  /** The sideways limit when it is the same everywhere and not unlimited; null otherwise (the strip draws it per point). */
  limitIn: number | null;
  /** True when no point has a real limit (unlimited constraints): the strip draws no limit line. */
  unlimited: boolean;
  /** Top of the strip's scale (in/s²). */
  yMax: number;
  /** One sentence for screen readers. */
  summary: string;
}

/** Curvature below this (1/in) counts as straight (a radius over 10,000 in). */
const STRAIGHT_CURV = 1e-4;

/** The strip's data for a trajectory: sideways acceleration and curvature against time, and a summary. */
export function curvatureLine(traj: Trajectory, project: KProject, joins: JoinIssue[] = []): CurvatureLine {
  const path = traj.path;
  const points: CurvaturePoint[] = traj.states.map((s) => ({
    timeS: s.timeS,
    lateralIn: s.velIn * s.velIn * Math.abs(s.curvature),
    curv: Math.abs(s.curvature),
    limitIn: sidewaysLimitAt(path, project, s.t),
  }));
  let peak = 0;
  let peakAt = 0;
  let maxCurv = 0;
  let realLimitMax = 0;
  for (const p of points) {
    if (p.lateralIn > peak) {
      peak = p.lateralIn;
      peakAt = p.timeS;
    }
    if (p.curv > maxCurv) maxCurv = p.curv;
    if (p.limitIn < UNLIMITED_ACC_IN) realLimitMax = Math.max(realLimitMax, p.limitIn);
  }
  const unlimited = realLimitMax === 0;
  const same = points.every((p) => p.limitIn === points[0].limitIn);
  const limitIn = !unlimited && same ? points[0].limitIn : null;
  const yMax = Math.max(peak, unlimited ? 0 : realLimitMax, 1) * 1.05;
  const minRadiusIn = maxCurv > STRAIGHT_CURV ? 1 / maxCurv : null;
  const parts = [`Sideways acceleration peaks at ${Math.round(peak)} in/s² at ${peakAt.toFixed(2)} s`];
  if (limitIn !== null) parts[0] += `, ${peak > limitIn + 0.5 ? 'above' : 'within'} the ${Math.round(limitIn)} in/s² limit`;
  parts.push(minRadiusIn === null ? 'The path is straight' : `The tightest turn has a ${Math.round(minRadiusIn)} in radius`);
  if (joins.length) {
    parts.push(`The curve changes suddenly at ${joins.length === 1 ? 'waypoint' : 'waypoints'} ${listText(joins.map((j) => `${j.waypoint + 1}`))}`);
  }
  return { points, totalS: traj.totalTimeS, peakLateralIn: peak, peakAtS: peakAt, minRadiusIn, limitIn, unlimited, yMax, summary: `${parts.join('. ')}.` };
}

/** The point at time t (the last point at or before it). */
export function curvatureAt(line: CurvatureLine, timeS: number): CurvaturePoint | null {
  const pts = line.points;
  if (!pts.length) return null;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].timeS <= timeS) lo = mid;
    else hi = mid - 1;
  }
  return pts[lo];
}
