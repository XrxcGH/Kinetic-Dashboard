// What a candidate path must not make worse, measured finely enough that the search cannot hide anything between the
// planner's samples.  `measure` looks at one path, `excess` compares it with the drawn one: 0 = nothing got worse, and
// more the further off it is, so that the search finds its way back.
//
// The planner times what it is given, but it looks at the path every 0.5 in and it lets the turning speed jump.  A search
// would use both: a sharp bend between two samples, or a whole turn packed into an inch.  It would also cross an area
// faster to spend less time in it, and start in another direction than the path before it ends when the robot does not
// stop in between.  Each of these has a number here.
import type { KPath, KPoint, KProject } from '@shared/protocol';
import { toPedro } from '../math/frames.ts';
import { lintJoins, sidewaysLimitAt, JOIN_JUMP_FRACTION, JOIN_JUMP_MIN_IN } from '../math/joinLint.ts';
import { CORNER_DEG, CUSP_DEG, RAD2DEG, bezierDeriv, distanceAtT, physicalCaps, resolveLimits, segmentControls, shortestDeltaDeg, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';
import { wheelOverload } from '../math/wheelLoad.ts';
import type { Beside } from './beside.ts';
import { closerBy, collisionTimes, contactsOf, thinned, type Checker, type Contacts, type NearPoint } from './contacts.ts';
import { heldSegments, joinTurnDeg } from './held.ts';

export { makeChecker, type Checker } from './contacts.ts';

/** A bend between two samples may ask for this share of the sideways limit (the planner's own rounding needs a little). */
const HIDDEN_BEND = 1.15;
/**
 * A new curve may turn this far (deg) between two samples.  A sharper one is a turn on the spot, or a hook at a stop: the
 * planner sees only its ends, and a tank would have to turn there for much longer than planned.
 */
const SPIN_DEG = 20;
/** Two new handles are in line within this (deg), or they make a corner: the planner drives a kink of 2 deg at full speed. */
const KINK_DEG = 0.25;
/** The turning speed may jump by what the turn acceleration gives in this time (s), or by as much as on the drawn path. */
const TURN_JUMP_S = 0.15;
/** The robot may face this much another way (deg) on a stretch whose shape is held: its intake has to stay on the pieces. */
const HELD_TURN_DEG = 10;
/** No segment gets shorter than this (in), or than drawn. */
export const MIN_SEG_IN = 4;
/** A start or an end faster than this (in/s) joins another path without a stop. */
const ROLLING_IN = 0.5;
/** A turn takes at least this far (in), or as far as drawn: the planner would spread a shorter one over its samples. */
const MIN_TURN_IN = 2;
const SUB = 4;
const FINER = 5;

export interface Measure extends Contacts {
  traj: Trajectory;
  timeS: number;
  /** Fastest wheel as a share of its top speed; 0 when the wheels keep up. */
  wheel: number;
  /** Jump in sideways acceleration over the limit, by waypoint. */
  joins: Map<number, number>;
  /** Per segment: the hardest bend between samples, as a share of the sideways limit. */
  bends: number[];
  /** Per segment: the most the path turns between two samples (deg), there and back counted twice. */
  spins: number[];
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
    ...contactsOf(traj, c),
    wheel: wheelOverload(traj, c.project)?.share ?? 0,
    joins,
    ...bendsOf(traj, c.project),
    turnJump: turnJumpOf(traj),
  };
}

// ------------------------------------------------------------------------------------------------ bends and turns

/**
 * The hardest bend of each segment.  Stops get no pardon: a hook in the last half inch before one is where a search would
 * hide it.  The corner at a waypoint does not count, since each segment is followed on its own curve only.
 */
function bendsOf(traj: Trajectory, project: KProject): Pick<Measure, 'bends' | 'spins'> {
  const { path, sampling: sm, states: st } = traj;
  const { vPhys, wPhys } = physicalCaps(project);
  const cent = resolveLimits(path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints, vPhys, wPhys).cent;
  const zones = path.constraintZones.map((z) => ({ z, cent: resolveLimits(z.constraints, vPhys, wPhys).cent }));
  const bends = new Array<number>(sm.controls.length).fill(0);
  const spins = bends.slice();
  for (let k = 0; k + 1 < st.length; k++) {
    const a = sm.samples[k];
    const b = sm.samples[k + 1];
    const ds = (b.distIn - a.distIn) / SUB;
    if (!(ds > 1e-9)) continue;
    const u1 = b.seg === a.seg ? b.u : 1;
    const limit = (zones.length && zones.find(({ z }) => z.minT <= a.t && a.t <= z.maxT)?.cent) || cent;
    const p = sm.controls[a.seg];
    let was = bezierDeriv(p, a.u);
    let wasLen = Math.sqrt(was.x * was.x + was.y * was.y);
    let turned = 0;
    for (let i = 1; i <= SUB; i++) {
      const d = bezierDeriv(p, a.u + ((u1 - a.u) * i) / SUB);
      const len = Math.sqrt(d.x * d.x + d.y * d.y);
      if (len < 1e-9) continue;
      if (wasLen >= 1e-9) {
        // the sine is near enough to the angle for a gentle bend, and faster
        const sin = Math.abs(was.x * d.y - was.y * d.x) / (wasLen * len);
        const cos = (was.x * d.x + was.y * d.y) / (wasLen * len);
        const turn = cos > 0 && sin < 0.1 ? sin : Math.atan2(sin, cos);
        turned += turn;
        const f = (i - 0.5) / SUB;
        const v2 = st[k].velIn * st[k].velIn * (1 - f) + st[k + 1].velIn * st[k + 1].velIn * f;
        const share = (v2 * turn) / (ds * limit);
        if (share > bends[a.seg]) bends[a.seg] = share;
      }
      was = d;
      wasLen = len;
    }
    spins[a.seg] = Math.max(spins[a.seg], turned * RAD2DEG);
  }
  return { bends, spins };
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
  /** Where it is close to something, for the comparison. */
  near: Map<string, NearPoint[]>;
  /** The same, looked at FINER times closer. */
  nearFine: Map<string, NearPoint[]>;
  times: Map<string, number>;
  held: boolean[];
  /** Turn at each interior waypoint (deg). */
  turns: number[];
}

/** `beside`: the commands that run beside the path (beside.ts). */
export function baseline(path: KPath, c: Checker, beside: Beside[] = []): Baseline | null {
  const m = measure(path, c);
  if (!m) return null;
  return {
    path,
    m,
    near: thinned(m.near),
    nearFine: thinned(contactsOf(m.traj, c, FINER).near),
    times: collisionTimes(path, m.traj, c),
    held: heldSegments(path, c.heldStretches, beside).map((h) => h !== null),
    turns: path.waypoints.map((_, j) => (j > 0 && j < path.waypoints.length - 1 ? joinTurnDeg(path, j) : 0)),
  };
}

/** How much `m` (of the changed `path`) breaks what `b` kept. */
export function excess(b: Baseline, path: KPath, m: Measure, c: Checker): number {
  const { project } = c;
  let sum = 0;
  const over = (v: number, allowed: number, scale: number) => {
    if (v > allowed) sum += 1e-4 + (v - allowed) * scale;
  };
  for (const [key, now] of m.contacts) {
    const was = b.m.contacts.get(key);
    over(now.lenIn, was ? was.lenIn + 0.5 : 0, 0.05);
    if (was) over(now.timeS, was.timeS + 1e-6, 1);
  }
  const moves = poseMoves(b.path, b.m.traj, path, project);
  for (const [key, points] of m.near) {
    const { lenIn, mostIn } = closerBy(b.near.get(key) ?? [], points, moves);
    if (mostIn) sum += 1e-4 + lenIn * 0.05 + mostIn * 0.1;
  }
  over(m.wheel, b.m.wheel ? b.m.wheel + 1e-9 : 1.02, 3);
  for (const [j, jump] of m.joins) {
    const limit = sidewaysLimitAt(path, project, j);
    const was = b.m.joins.get(j);
    over(jump, was !== undefined ? was + 1e-6 : Math.max(JOIN_JUMP_MIN_IN, JOIN_JUMP_FRACTION * limit), 1 / limit);
  }
  // a drawn curve may have a hidden bend; a new one may not
  m.bends.forEach((v, i) => over(Math.min(v, 100), sameShape(b.path, path, i) ? Math.max(HIDDEN_BEND, b.m.bends[i] + 1e-2) : HIDDEN_BEND, 0.3));
  m.spins.forEach((v, i) => over(v, sameShape(b.path, path, i) ? Math.max(SPIN_DEG, b.m.spins[i] + 1) : SPIN_DEG, 0.02));
  const angAcc = resolveLimits(path.useDefaultConstraints ? project.defaultConstraints : path.globalConstraints, 1, 1).angAcc;
  over(m.turnJump, Math.max(TURN_JUMP_S * angAcc, b.m.turnJump + 1e-6), 0.002);

  const now = m.traj;
  const old = b.m.traj;
  for (let i = 0; i < b.held.length; i++) {
    const len = now.sampling.segStart[i + 1] - now.sampling.segStart[i];
    const was = old.sampling.segStart[i + 1] - old.sampling.segStart[i];
    if (!b.held[i]) over(Math.min(MIN_SEG_IN, was - 1e-3), len, 0.1);
    else {
      // the same curve has the same samples, so they compare one by one (a stop at its end can add one or two)
      const p = now.sampling.waypointSample[i];
      const end = now.sampling.waypointSample[i + 1];
      const q = old.sampling.waypointSample[i];
      const n = old.sampling.waypointSample[i + 1] - q;
      let turn = 0;
      for (let k = 0; k <= n; k++) turn = Math.max(turn, Math.abs(shortestDeltaDeg(old.states[q + k].rotationDeg, now.states[Math.min(p + k, end)].rotationDeg)));
      over(turn, HELD_TURN_DEG, 0.02);
    }
  }
  if (now.holonomic && path.rotationTargets.length) {
    const drawn = turnStops(old);
    turnStops(now).forEach((d, i, all) => {
      if (i) over(Math.min(MIN_TURN_IN, drawn[i] - drawn[i - 1] - 1e-3), d - all[i - 1], 0.1);
    });
  }
  b.turns.forEach((t, j) => {
    if (j === 0 || j === b.turns.length - 1) return;
    const kink = joinTurnDeg(path, j);
    if (t > CUSP_DEG) over(CUSP_DEG + 0.01, kink, 0.01);
    if (kink <= CORNER_DEG) over(kink, Math.max(KINK_DEG, t <= CORNER_DEG ? t + 0.1 : 0), 0.05);
  });
  // a path that starts or ends rolling carries on from another one: same speed there
  const last = old.states.length - 1;
  if (old.states[0].velIn > ROLLING_IN) over(old.states[0].velIn - 0.05, now.states[0].velIn, 0.02);
  if (old.states[last].velIn > ROLLING_IN) over(old.states[last].velIn - 0.05, now.states[now.states.length - 1].velIn, 0.02);
  return sum;
}

/** The poses (ends, and linked waypoints) that a path has elsewhere: where along the drawn path, and how far (pedro). */
export function poseMoves(drawn: KPath, { sampling }: Trajectory, path: KPath, project: KProject): { at: number; dx: number; dy: number }[] {
  const last = path.waypoints.length - 1;
  const pedro = (p: KPoint) => toPedro(path.frame, project.fieldSizeIn, p.x, p.y);
  return path.waypoints.flatMap((w, j) => {
    const was = drawn.waypoints[j];
    if ((j > 0 && j < last && !was.linkedName) || (w.anchor.x === was.anchor.x && w.anchor.y === was.anchor.y)) return [];
    const p = pedro(was.anchor);
    const q = pedro(w.anchor);
    return [{ at: distanceAtT(sampling, j), dx: q.x - p.x, dy: q.y - p.y }];
  });
}

/** Where each turn starts and ends (in along the path). */
const turnStops = (traj: Trajectory): number[] => [0, ...traj.path.rotationTargets.map((r) => distanceAtT(traj.sampling, r.t)).sort((a, b) => a - b), traj.lengthIn];

/** True when segment i is the drawn curve, perhaps carried along by a pose. */
function sameShape(a: KPath, b: KPath, i: number): boolean {
  const p = segmentControls(a, i);
  const q = segmentControls(b, i);
  return p.every((c, k) => Math.hypot(c.x - p[0].x - (q[k].x - q[0].x), c.y - p[0].y - (q[k].y - q[0].y)) < 0.003);
}

/** The last word on a candidate: no less room between two samples, and the collision times as the Issues list counts them. */
export function collidesLonger(b: Baseline, path: KPath, m: Measure, c: Checker): boolean {
  if (m.near.size) {
    const moves = poseMoves(b.path, b.m.traj, path, c.project);
    for (const [key, points] of contactsOf(m.traj, c, FINER).near) if (closerBy(b.nearFine.get(key) ?? [], points, moves).mostIn) return true;
  }
  for (const [key, s] of collisionTimes(path, m.traj, c)) if (s > (b.times.get(key) ?? 0) + 1e-9) return true;
  return false;
}

/** True when the path starts (or ends) while the robot rolls, so its direction there belongs to the path next to it. */
export const rollsAt = (path: KPath, end: 'start' | 'end'): boolean => (end === 'start' ? path.idealStartingState : path.goalEndState).velocityIn > ROLLING_IN;
