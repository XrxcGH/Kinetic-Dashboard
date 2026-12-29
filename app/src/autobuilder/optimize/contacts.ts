// Where the robot is close to something along a route, for each alliance that drives the files: how close, and how deep it
// reaches into what it already touches.  check.ts compares the drawn route with a new one by it, clearance.ts tells the
// person.
import type { AllianceColor, KPath, KPoint, KProject } from '@shared/protocol';
import { activeKeepOuts, checkTrajectory, circlePolyDist, collidesAt, footprintCorners, pointInPolygon, polyPolyDist, segDist, shapeToPedro } from '../math/collision.ts';
import { flipPath, flipPoint, flipRotation, flipsFor, toPedro } from '../math/frames.ts';
import { shortestDeltaDeg, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';
import { convexParts, overlapDepth } from './shapes.ts';

interface Obstacle {
  id: string;
  name: string;
  poly: KPoint[] | null;
  /** The shape in convex pieces, for the depth. */
  parts: KPoint[][];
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
  /** Room to keep on top of the margins (in), where the drawn route has it. */
  extraRoomIn: number;
}

export function makeChecker(project: KProject, heldStretches: boolean, extraRoomIn = 0): Checker {
  const S = project.fieldSizeIn;
  const flip = project.allianceFlip;
  const drawn = project.defaultAlliance;
  const alliances: AllianceColor[] = flip === 'none' ? [drawn] : [drawn, drawn === 'red' ? 'blue' : 'red'];
  const sides = alliances.map((alliance, i): Side => {
    const f = (p: KPoint) => (i ? flipPoint(flip, 'pedro', S, p.x, p.y) : p);
    const obstacles = activeKeepOuts(project, alliance, true).map((k): Obstacle => {
      const s = shapeToPedro(k.shape, project.frame, S);
      if (!s.poly) return { id: k.id, name: k.name, poly: null, parts: [], center: f(s.center!), radius: s.r, marginIn: k.marginIn };
      const poly = s.poly.map(f);
      const center = { x: poly.reduce((a, p) => a + p.x, 0) / poly.length, y: poly.reduce((a, p) => a + p.y, 0) / poly.length };
      return { id: k.id, name: k.name, poly, parts: convexParts(poly), center, radius: Math.max(...poly.map((p) => Math.hypot(p.x - center.x, p.y - center.y))), marginIn: k.marginIn };
    });
    return { alliance, obstacles, mirror: i > 0 && (flip === 'mirrorX' || flip === 'mirrorY') };
  });
  return { project, sides, heldStretches, extraRoomIn };
}

/** One stretch of the route with less room than the margin and the extra room ask for. */
export interface NearPoint {
  /** The robot's pose in pedro, as drawn (also for the other alliance). */
  x: number;
  y: number;
  /** Along the path (in). */
  at: number;
  lenIn: number;
  /** Missing room (in): how far the robot reaches into the obstacle with its margin and the extra room around it. */
  depthIn: number;
}

/** A stretch inside an obstacle or its margin. */
export interface Contact {
  lenIn: number;
  timeS: number;
  depthIn: number;
}

/** Both by "alliance|obstacle id", with each wall on its own ("alliance|wall 0"). */
export interface Contacts {
  contacts: Map<string, Contact>;
  near: Map<string, NearPoint[]>;
}

/** `finer`: this many places for each one that the planner looks at. */
export function contactsOf(traj: Trajectory, c: Checker, finer = 1): Contacts {
  const contacts = new Map<string, Contact>();
  const near = new Map<string, NearPoint[]>();
  const { project, extraRoomIn: extra } = c;
  const { robot, fieldSizeIn: S, wallMarginIn: wm } = project;
  const o = robot.trackingOffset;
  const reach = Math.hypot(robot.lengthIn / 2 + robot.bumperIn, robot.widthIn / 2 + robot.bumperIn) + Math.hypot(o.xIn, o.yIn);
  const mirrored = { ...robot, trackingOffset: { xIn: o.xIn, yIn: -o.yIn } };
  /** deep = how far past the margin. */
  const hit = (key: string, p: KPoint, at: number, lenIn: number, timeS: number, deep: number, touches: boolean) => {
    const point = { x: p.x, y: p.y, at, lenIn, depthIn: deep + extra };
    const points = near.get(key);
    if (points) points.push(point);
    else near.set(key, [point]);
    if (!touches) return;
    const sum = contacts.get(key);
    if (!sum) contacts.set(key, { lenIn, timeS, depthIn: deep });
    else {
      sum.lenIn += lenIn;
      sum.timeS += timeS;
      sum.depthIn = Math.max(sum.depthIn, deep);
    }
  };
  const look = (side: Side, x: number, y: number, rot: number, at: number, ds: number, dt: number) => {
    const p = toPedro(traj.frame, S, x, y);
    let foot: KPoint[] | null = null;
    const feet = () => (foot ??= footprintCorners(side.mirror ? mirrored : robot, x, y, rot).map((q) => toPedro(traj.frame, S, q.x, q.y)));
    const edge = reach + wm + extra;
    if (p.x < edge || p.x > S - edge || p.y < edge || p.y > S - edge) {
      const over = [-Infinity, -Infinity, -Infinity, -Infinity];
      for (const q of feet()) [wm - q.x, q.x - (S - wm), wm - q.y, q.y - (S - wm)].forEach((d, i) => (over[i] = Math.max(over[i], d)));
      over.forEach((d, i) => d + extra > 0 && hit(`${side.alliance}|wall ${i}`, p, at, ds, dt, d, d > 0));
    }
    for (const ob of side.obstacles) {
      if (Math.hypot(p.x - ob.center.x, p.y - ob.center.y) > reach + ob.radius + ob.marginIn + extra) continue;
      const f = feet();
      const d = ob.poly ? polyPolyDist(f, ob.poly) : circlePolyDist(ob.center, ob.radius, f);
      const touches = collidesAt(d, ob.marginIn);
      if (!touches && d >= ob.marginIn + extra) continue;
      hit(`${side.alliance}|${ob.id}`, p, at, ds, dt, ob.marginIn - (d > 0 ? d : -depth(f, ob)), touches);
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
        look(side, a.x, a.y, rot[k], a.distIn, 0.001, 0);
        break;
      }
      const turn = shortestDeltaDeg(rot[k], rot[k + 1]);
      // a quick turn on the spot sweeps the corners far between two samples
      const parts = Math.max(finer, Math.ceil(Math.abs(turn) / 5));
      // a tank that turns on the spot goes no way
      const ds = Math.max(b.distIn - a.distIn, 0.001);
      for (let i = 0; i < parts; i++) {
        const f = i / parts;
        look(side, a.x + f * (b.x - a.x), a.y + f * (b.y - a.y), rot[k] + f * turn, a.distIn + f * ds, ds / parts, (b.timeS - a.timeS) / parts);
      }
    }
  });
  return { contacts, near };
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

/** Drawn places up to this far away (in) say how much room there is; further on, an inch of way must give an inch more. */
export const SAME_PLACE_IN = 3;
/** Rounding. */
const ROOM_SLACK_IN = 0.02;
/** A moved pose takes this much of the drawn route along (in): a start at the wall may move along the wall. */
const WITH_POSE_IN = 12;

/** One point per inch, with the most depth of that inch. */
export function thinned(near: Map<string, NearPoint[]>): Map<string, NearPoint[]> {
  const out = new Map<string, NearPoint[]>();
  for (const [key, points] of near) {
    const some: NearPoint[] = [];
    for (const p of points) {
      const last = some[some.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1 && p.at - last.at < 1) last.depthIn = Math.max(last.depthIn, p.depthIn);
      else some.push({ ...p });
    }
    out.set(key, some);
  }
  return out;
}

/** The drawn places around each moved pose, moved along with it. */
export const alongWith = (drawn: NearPoint[], moves: { at: number; dx: number; dy: number }[]): NearPoint[] =>
  moves.flatMap((m) => drawn.filter((p) => Math.abs(p.at - m.at) <= WITH_POSE_IN).map((p) => ({ ...p, x: p.x + m.dx, y: p.y + m.dy })));

/** Over what length (in), and by how much at most, a new route has less room beside one obstacle than the drawn one there. */
export function closerBy(drawn: NearPoint[], now: NearPoint[], moves: { at: number; dx: number; dy: number }[]): { lenIn: number; mostIn: number } {
  const old = [...drawn, ...alongWith(drawn, moves)];
  let lenIn = 0;
  let mostIn = 0;
  let from = 0;
  for (const p of now) {
    // the next place is mostly allowed by the same drawn one, or by one close to it
    let allowed = 0;
    for (let i = 0; i < old.length && allowed + ROOM_SLACK_IN < p.depthIn; i++) {
      const k = (from + i) % old.length;
      const q = old[k];
      const a = q.depthIn - Math.max(0, Math.hypot(p.x - q.x, p.y - q.y) - SAME_PLACE_IN);
      if (a > allowed) {
        allowed = a;
        if (a + ROOM_SLACK_IN >= p.depthIn) from = k;
      }
    }
    const less = p.depthIn - allowed - ROOM_SLACK_IN;
    if (less <= 0) continue;
    lenIn += p.lenIn;
    mostIn = Math.max(mostIn, less);
  }
  return { lenIn, mostIn };
}

/** How far the footprint reaches into an obstacle (in): the shortest way out of it. */
function depth(foot: KPoint[], ob: Obstacle): number {
  if (ob.poly) return Math.max(0, ...ob.parts.map((part) => overlapDepth(foot, part)));
  let edge = Infinity;
  for (let i = 0; i < foot.length; i++) edge = Math.min(edge, segDist(ob.center, foot[i], foot[(i + 1) % foot.length]));
  return Math.max(0, ob.radius + (pointInPolygon(ob.center, foot) ? edge : -edge));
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
