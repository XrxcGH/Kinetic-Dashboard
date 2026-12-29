// What a candidate path must not make worse, measured finely enough that the search cannot hide anything between the
// planner's samples.  `measure` looks at one path, `excess` compares it with the drawn one: 0 = nothing got worse, and
// more the further off it is, so that the search finds its way back.
//
// The planner times what it is given, but it looks at the path every 0.5 in and it lets the turning speed jump.  A search
// would use both: a sharp bend between two samples, or a whole turn packed into an inch.  It would also cross an area
// faster to spend less time in it, and start in another direction than the path before it ends when the robot does not
// stop in between.  Each of these has a number here.
import type { AllianceColor, KPath, KPoint, KProject } from '@shared/protocol';
import {
  activeKeepOuts, checkTrajectory, circlePolyDist, collidesAt, footprintCorners, pointInPolygon, polyPolyDist, segDist, shapeToPedro,
} from '../math/collision.ts';
import { flipPath, flipPoint, flipRotation, flipsFor, toPedro } from '../math/frames.ts';
import { lintJoins, sidewaysLimitAt, JOIN_JUMP_FRACTION, JOIN_JUMP_MIN_IN } from '../math/joinLint.ts';
import { CUSP_DEG, bezierDeriv, physicalCaps, resolveLimits, segmentControls, shortestDeltaDeg, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';
import { wheelOverload } from '../math/wheelLoad.ts';
import { heldSegments, joinTurnDeg } from './held.ts';

/** A bend between two samples may ask for this share of the sideways limit (the planner's own rounding needs a little). */
const HIDDEN_BEND = 1.15;
/** The turning speed may jump by what the turn acceleration gives in this time (s), or by as much as on the drawn path. */
const TURN_JUMP_S = 0.15;
/** The robot may face this much another way (deg) on a stretch whose shape is held: its intake has to stay on the pieces. */
const HELD_TURN_DEG = 10;
/** No segment gets shorter than this (in), or than drawn. */
export const MIN_SEG_IN = 4;
/** A start or an end faster than this (in/s) joins another path without a stop. */
const ROLLING_IN = 0.5;
const SUB = 4;

interface Obstacle {
  id: string;
  poly: KPoint[] | null;
  center: KPoint;
  /** Of the circle around the shape. */
  radius: number;
  marginIn: number;
}
interface Side {
  alliance: AllianceColor;
  /** In pedro, moved to where the drawn path meets them. */
  obstacles: Obstacle[];
  /** The mirrored robot has its pose point on the other side of its center. */
  mirror: boolean;
}

/** One project's obstacles, for each alliance that drives the files. */
export interface Checker {
  project: KProject;
  sides: Side[];
  heldStretches: boolean;
}

export function makeChecker(project: KProject, heldStretches: boolean): Checker {
  const S = project.fieldSizeIn;
  const flip = project.allianceFlip;
  const drawn = project.defaultAlliance;
  const alliances: AllianceColor[] = flip === 'none' ? [drawn] : [drawn, drawn === 'red' ? 'blue' : 'red'];
  const sides = alliances.map((alliance, i): Side => {
    const f = (p: KPoint) => (i ? flipPoint(flip, 'pedro', S, p.x, p.y) : p);
    const obstacles = activeKeepOuts(project, alliance, true).map((k): Obstacle => {
      const s = shapeToPedro(k.shape, project.frame, S);
      if (!s.poly) return { id: k.id, poly: null, center: f(s.center!), radius: s.r, marginIn: k.marginIn };
      const poly = s.poly.map(f);
      const center = { x: poly.reduce((a, p) => a + p.x, 0) / poly.length, y: poly.reduce((a, p) => a + p.y, 0) / poly.length };
      return { id: k.id, poly, center, radius: Math.max(...poly.map((p) => Math.hypot(p.x - center.x, p.y - center.y))), marginIn: k.marginIn };
    });
    return { alliance, obstacles, mirror: i > 0 && (flip === 'mirrorX' || flip === 'mirrorY') };
  });
  return { project, sides, heldStretches };
}

export interface Contact {
  lenIn: number;
  timeS: number;
  depthIn: number;
}

export interface Measure {
  traj: Trajectory;
  timeS: number;
  /** By "alliance|obstacle id". */
  contacts: Map<string, Contact>;
  /** Fastest wheel as a share of its top speed; 0 when the wheels keep up. */
  wheel: number;
  /** Jump in sideways acceleration over the limit, by waypoint. */
  joins: Map<number, number>;
  /** Per segment: the hardest bend between samples, as a share of the sideways limit. */
  bends: number[];
  /** Largest jump of the turning speed (deg/s). */
  turnJump: number;
}

/** Null when the path cannot be driven. */
export function measure(path: KPath, c: Checker): Measure | null {
  const traj = tryGenerateTrajectory(path, c.project).traj;
  if (!traj || !Number.isFinite(traj.totalTimeS)) return null;
  const joins = new Map<number, number>();
  for (const j of lintJoins(traj, c.project)) joins.set(j.waypoint, j.jumpIn);
  return {
    traj,
    timeS: traj.totalTimeS,
    contacts: contactsOf(traj, c),
    wheel: wheelOverload(traj, c.project)?.share ?? 0,
    joins,
    bends: bendsOf(traj, c.project),
    turnJump: turnJumpOf(traj),
  };
}

// ------------------------------------------------------------------------------------------------ contacts

function contactsOf(traj: Trajectory, c: Checker): Map<string, Contact> {
  const out = new Map<string, Contact>();
  const { project } = c;
  const { robot, fieldSizeIn: S, wallMarginIn: wm } = project;
  const o = robot.trackingOffset;
  const reach = Math.hypot(robot.lengthIn / 2 + robot.bumperIn, robot.widthIn / 2 + robot.bumperIn) + Math.hypot(o.xIn, o.yIn);
  const mirrored = { ...robot, trackingOffset: { xIn: o.xIn, yIn: -o.yIn } };
  const hit = (key: string, lenIn: number, timeS: number, depthIn: number) => {
    const at = out.get(key);
    if (!at) out.set(key, { lenIn, timeS, depthIn });
    else {
      at.lenIn += lenIn;
      at.timeS += timeS;
      at.depthIn = Math.max(at.depthIn, depthIn);
    }
  };
  const look = (side: Side, x: number, y: number, rot: number, ds: number, dt: number) => {
    const p = toPedro(traj.frame, S, x, y);
    let foot: KPoint[] | null = null;
    const feet = () => (foot ??= footprintCorners(side.mirror ? mirrored : robot, x, y, rot).map((q) => toPedro(traj.frame, S, q.x, q.y)));
    if (p.x - reach < wm || p.x + reach > S - wm || p.y - reach < wm || p.y + reach > S - wm) {
      let over = 0;
      for (const q of feet()) over = Math.max(over, wm - q.x, q.x - (S - wm), wm - q.y, q.y - (S - wm));
      if (over > 0) hit(`${side.alliance}|wall`, ds, dt, over);
    }
    for (const ob of side.obstacles) {
      if (Math.hypot(p.x - ob.center.x, p.y - ob.center.y) > reach + ob.radius + ob.marginIn) continue;
      const f = feet();
      const d = ob.poly ? polyPolyDist(f, ob.poly) : circlePolyDist(ob.center, ob.radius, f);
      if (collidesAt(d, ob.marginIn)) hit(`${side.alliance}|${ob.id}`, ds, dt, d > 0 ? ob.marginIn - d : ob.marginIn + depth(f, ob));
    }
  };
  const st = traj.states;
  const drawnTurns = st.map((s) => s.rotationDeg);
  c.sides.forEach((side, si) => {
    const rot = si ? (otherTurns(traj, c) ?? drawnTurns) : drawnTurns;
    for (let k = 0; k < st.length; k++) {
      const a = st[k];
      const b = st[k + 1];
      if (!b) {
        look(side, a.x, a.y, rot[k], 0.001, 0);
        break;
      }
      const turn = shortestDeltaDeg(rot[k], rot[k + 1]);
      // a quick turn on the spot sweeps the corners far between two samples
      const parts = Math.max(1, Math.ceil(Math.abs(turn) / 5));
      for (let i = 0; i < parts; i++) {
        const f = i / parts;
        look(side, a.x + f * (b.x - a.x), a.y + f * (b.y - a.y), rot[k] + f * turn, (b.distIn - a.distIn) / parts, (b.timeS - a.timeS) / parts);
      }
    }
  });
  return out;
}

/**
 * A turn of exactly 180° goes the same way round for both alliances, so it is not the mirror image of the drawn one.
 * The other alliance's rotations as they would be drawn, or null when they are the drawn ones.
 */
function otherTurns(traj: Trajectory, c: Checker): number[] | null {
  const { path } = traj;
  if (!traj.holonomic) return null;
  const turns = [path.idealStartingState.rotationDeg, ...[...path.rotationTargets].sort((a, b) => a.t - b.t).map((r) => r.rotationDeg), path.goalEndState.rotationDeg];
  if (!turns.some((r, i) => i > 0 && Math.abs(shortestDeltaDeg(turns[i - 1], r)) > 180 - 1e-6)) return null;
  const other = tryGenerateTrajectory(flipPath(path, c.project), c.project).traj;
  if (!other || other.states.length !== traj.states.length) return null;
  return other.states.map((s) => flipRotation(c.project.allianceFlip, traj.frame, s.rotationDeg));
}

const edgeDist = (p: KPoint, poly: KPoint[]) => {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
};

/** How far the footprint reaches into an obstacle (in), from its corners, sides, and center, and the obstacle's corners. */
function depth(foot: KPoint[], ob: Obstacle): number {
  let d = 0;
  const pts = foot.flatMap((p, i) => [p, { x: (p.x + foot[(i + 1) % 4].x) / 2, y: (p.y + foot[(i + 1) % 4].y) / 2 }]);
  pts.push({ x: (foot[0].x + foot[2].x) / 2, y: (foot[0].y + foot[2].y) / 2 });
  if (ob.poly) {
    for (const p of pts) if (pointInPolygon(p, ob.poly)) d = Math.max(d, edgeDist(p, ob.poly));
    for (const p of ob.poly) if (pointInPolygon(p, foot)) d = Math.max(d, edgeDist(p, foot));
  } else {
    for (const p of pts) d = Math.max(d, ob.radius - Math.hypot(p.x - ob.center.x, p.y - ob.center.y));
    if (pointInPolygon(ob.center, foot)) d = Math.max(d, ob.radius + edgeDist(ob.center, foot));
  }
  return d;
}

/** Collision time by "alliance|obstacle id" as the Issues list counts it. */
export function collisionTimes(path: KPath, traj: Trajectory, c: Checker): Map<string, number> {
  const out = new Map<string, number>();
  for (const { alliance } of c.sides) {
    const t = flipsFor(c.project, alliance) ? tryGenerateTrajectory(flipPath(path, c.project), c.project).traj : traj;
    if (!t) continue;
    for (const i of checkTrajectory(t, path.name, c.project, alliance)) {
      const key = `${alliance}|${i.obstacleId}`;
      out.set(key, (out.get(key) ?? 0) + i.durationS);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ bends and turns

function bendsOf(traj: Trajectory, project: KProject): number[] {
  const { path, sampling: sm, states: st } = traj;
  const { vPhys, wPhys } = physicalCaps(project);
  const cent = resolveLimits(path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints, vPhys, wPhys).cent;
  const zones = path.constraintZones.map((z) => ({ z, cent: resolveLimits(z.constraints, vPhys, wPhys).cent }));
  const out = new Array<number>(sm.controls.length).fill(0);
  for (let k = 0; k + 1 < st.length; k++) {
    const a = sm.samples[k];
    const b = sm.samples[k + 1];
    if (a.corner || b.corner) continue; // the robot stops there
    const ds = (b.distIn - a.distIn) / SUB;
    if (!(ds > 1e-9)) continue;
    const u1 = b.seg === a.seg ? b.u : 1;
    const limit = (zones.length && zones.find(({ z }) => z.minT <= a.t && a.t <= z.maxT)?.cent) || cent;
    const p = sm.controls[a.seg];
    let was = bezierDeriv(p, a.u);
    let wasLen = Math.sqrt(was.x * was.x + was.y * was.y);
    for (let i = 1; i <= SUB; i++) {
      const d = bezierDeriv(p, a.u + ((u1 - a.u) * i) / SUB);
      const len = Math.sqrt(d.x * d.x + d.y * d.y);
      if (len < 1e-9) continue;
      if (wasLen >= 1e-9) {
        // the sine is near enough to the angle for a gentle bend; a sharp one counts at least as a right angle
        const turn = was.x * d.x + was.y * d.y > 0 ? Math.abs(was.x * d.y - was.y * d.x) / (wasLen * len) : Math.PI / 2;
        const f = (i - 0.5) / SUB;
        const v2 = st[k].velIn * st[k].velIn * (1 - f) + st[k + 1].velIn * st[k + 1].velIn * f;
        const share = (v2 * turn) / (ds * limit);
        if (share > out[a.seg]) out[a.seg] = share;
      }
      was = d;
      wasLen = len;
    }
  }  return out;
}

function turnJumpOf(traj: Trajectory): number {
  const st = traj.states;
  let worst = 0;
  let slope = 0;
  for (let k = 0; k < st.length; k++) {
    const ds = k + 1 < st.length ? st[k + 1].distIn - st[k].distIn : 0;
    const next = ds > 1e-9 ? shortestDeltaDeg(st[k].rotationDeg, st[k + 1].rotationDeg) / ds : 0;
    worst = Math.max(worst, Math.abs(next - slope) * st[k].velIn);
    slope = next;
  }
  return worst;
}

// ------------------------------------------------------------------------------------------------ the comparison

export interface Baseline {
  path: KPath;
  m: Measure;
  times: Map<string, number>;
  held: boolean[];
  /** Turn at each interior waypoint (deg). */
  turns: number[];
}

export function baseline(path: KPath, c: Checker): Baseline | null {
  const m = measure(path, c);
  if (!m) return null;
  return {
    path,
    m,
    times: collisionTimes(path, m.traj, c),
    held: heldSegments(path, c.heldStretches).map((h) => h !== null),
    turns: path.waypoints.map((_, j) => (j > 0 && j < path.waypoints.length - 1 ? joinTurnDeg(path, j) : 0)),
  };
}

/** How much `m` (of the changed `path`) breaks what `b` kept. */
export function excess(b: Baseline, path: KPath, m: Measure, c: Checker): number {
  const { project } = c;
  let sum = 0;
  const over = (v: number, allowed: number, scale: number) => {
    if (v > allowed) sum += 0.05 + (v - allowed) * scale;
  };
  for (const [key, now] of m.contacts) {
    const was = b.m.contacts.get(key);
    over(now.lenIn, was ? was.lenIn + 0.5 : 0, 0.05);
    over(now.depthIn, was ? was.depthIn + 0.02 : 0, 0.1);
    if (was) over(now.timeS, was.timeS + 1e-6, 1);
  }
  over(m.wheel, b.m.wheel ? b.m.wheel + 1e-9 : 1.02, 3);
  for (const [j, jump] of m.joins) {
    const limit = sidewaysLimitAt(path, project, j);
    const was = b.m.joins.get(j);
    over(jump, was !== undefined ? was + 1e-6 : Math.max(JOIN_JUMP_MIN_IN, JOIN_JUMP_FRACTION * limit), 1 / limit);
  }
  // a drawn curve may have a hidden bend; a new one may not
  m.bends.forEach((v, i) => over(Math.min(v, 100), sameShape(b.path, path, i) ? Math.max(HIDDEN_BEND, b.m.bends[i] + 1e-2) : HIDDEN_BEND, 0.3));
  const angAcc = resolveLimits(path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints, 1, 1).angAcc;
  over(m.turnJump, Math.max(TURN_JUMP_S * angAcc, b.m.turnJump + 1e-6), 0.002);

  const now = m.traj;
  const old = b.m.traj;
  for (let i = 0; i < b.held.length; i++) {
    const len = now.sampling.segStart[i + 1] - now.sampling.segStart[i];
    const was = old.sampling.segStart[i + 1] - old.sampling.segStart[i];
    if (!b.held[i]) over(Math.min(MIN_SEG_IN, was - 1e-3), len, 0.1);
    else {
      // the same curve has the same samples, so they compare one by one
      const p = now.sampling.waypointSample[i];
      const q = old.sampling.waypointSample[i];
      const n = old.sampling.waypointSample[i + 1] - q;
      let turn = 0;
      for (let k = 0; k <= n; k++) turn = Math.max(turn, Math.abs(shortestDeltaDeg(old.states[q + k].rotationDeg, now.states[p + k].rotationDeg)));
      over(turn, HELD_TURN_DEG, 0.02);
    }
  }
  b.turns.forEach((t, j) => {
    if (t > CUSP_DEG) over(CUSP_DEG + 0.01, joinTurnDeg(path, j), 0.01);
  });
  // a path that starts or ends rolling carries on from another one: same speed there
  const last = old.states.length - 1;
  if (old.states[0].velIn > ROLLING_IN) over(old.states[0].velIn - 0.05, now.states[0].velIn, 0.02);
  if (old.states[last].velIn > ROLLING_IN) over(old.states[last].velIn - 0.05, now.states[now.states.length - 1].velIn, 0.02);
  return sum;
}

/** True when segment i is the drawn curve, perhaps carried along by a pose. */
function sameShape(a: KPath, b: KPath, i: number): boolean {
  const p = segmentControls(a, i);
  const q = segmentControls(b, i);
  return p.every((c, k) => Math.hypot(c.x - p[0].x - (q[k].x - q[0].x), c.y - p[0].y - (q[k].y - q[0].y)) < 0.003);
}

/** The last word on a candidate: the collision times as the Issues list counts them. */
export function collidesLonger(b: Baseline, path: KPath, m: Measure, c: Checker): boolean {
  for (const [key, s] of collisionTimes(path, m.traj, c)) if (s > (b.times.get(key) ?? 0) + 1e-9) return true;
  return false;
}

/** True when the path starts (or ends) while the robot rolls, so its direction there belongs to the path next to it. */
export const rollsAt = (path: KPath, end: 'start' | 'end'): boolean => (end === 'start' ? path.idealStartingState : path.goalEndState).velocityIn > ROLLING_IN;
