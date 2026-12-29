// Moving a shared pose: the numbers the search may change, what they do to each path that meets there, and to the project
// and the autos.
import type { KAuto, KCommandNode, KPoint, KPose, KProject } from '@shared/protocol';
import { nameMap, own } from '../../lib/own.ts';
import { isGroupNode } from '../commandTree.ts';
import { convertPoint } from '../math/frames.ts';
import { RAD2DEG, shortestDeltaDeg, wrapDeg } from '../math/trajectory.ts';
import { round3 } from '../model.ts';
import type { Move, Var } from './params.ts';
import type { PoseGroupInfo } from './poses.ts';
import type { PoseAllowance } from './types.ts';

export const MAX_RADIUS_IN = 24;
/** Rounding to 3 decimals must not carry a pose over its limit. */
const ROUND = 0.002;
/** Closer to its aim point than this (in), the bearing means nothing. */
const MIN_AIM_IN = 1;

export interface PoseMove {
  group: PoseGroupInfo;
  allowance: PoseAllowance;
  vars: Var[];
}

const limited = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0);

/** The free numbers of a pose the person lets move; null when the allowance gives no room. */
export function poseMove(group: PoseGroupInfo, allowance: PoseAllowance): PoseMove | null {
  const r = limited(allowance.radiusIn, MAX_RADIUS_IN) - ROUND;
  const vars: Var[] = [];
  if (r > 0) for (let i = 0; i < 2; i++) vars.push({ start: 0, step: Math.max(0.25, r / 3), lo: -r, hi: r });
  const turn = allowance.heading.kind === 'turn' ? limited(allowance.heading.maxDeg, 180) - ROUND : 0;
  if (turn > 0) vars.push({ start: 0, step: Math.max(1, Math.min(30, turn / 3)), lo: -turn, hi: turn });
  return vars.length ? { group, allowance, vars } : null;
}

/** The move (project frame) for the numbers x from index `at` on. */
export function moveOf(p: PoseMove, x: ArrayLike<number>, at: number): Move {
  const { heading } = p.allowance;
  const slides = limited(p.allowance.radiusIn, MAX_RADIUS_IN) > ROUND;
  let dx = slides ? x[at] : 0;
  let dy = slides ? x[at + 1] : 0;
  const r = limited(p.allowance.radiusIn, MAX_RADIUS_IN) - ROUND;
  const d = Math.hypot(dx, dy);
  if (d > r && d > 0) {
    dx *= r / d;
    dy *= r / d;
  }
  dx = round3(dx);
  dy = round3(dy);
  let turnDeg = 0;
  if (heading.kind === 'turn' && p.vars.length > (slides ? 2 : 0)) turnDeg = round3(x[at + (slides ? 2 : 0)]);
  if (heading.kind === 'aim') {
    const from = p.group.at;
    const ax = heading.x - from.x;
    const ay = heading.y - from.y;
    // on top of the aim point there is no bearing to keep: stay
    if (Math.hypot(ax, ay) < MIN_AIM_IN || Math.hypot(ax - dx, ay - dy) < MIN_AIM_IN) return { dx: 0, dy: 0, turnDeg: 0 };
    turnDeg = round3(shortestDeltaDeg(Math.atan2(ay, ax) * RAD2DEG, Math.atan2(ay - dy, ax - dx) * RAD2DEG));
  }
  return { dx, dy, turnDeg };
}

export const isStill = (m: Move): boolean => m.dx === 0 && m.dy === 0 && m.turnDeg === 0;

/** The move in a path's own frame. */
export function moveInFrame(m: Move, frame: KProject['frame'], project: KProject): Move {
  if (frame === project.frame) return m;
  const S = project.fieldSizeIn;
  const a = convertPoint(project.frame, frame, S, 0, 0);
  const b = convertPoint(project.frame, frame, S, m.dx, m.dy);
  return { dx: b.x - a.x, dy: b.y - a.y, turnDeg: m.turnDeg };
}

export const movedPose = (p: KPose, m: Move): KPose => ({
  x: round3(p.x + m.dx),
  y: round3(p.y + m.dy),
  rotationDeg: m.turnDeg ? round3(wrapDeg(p.rotationDeg + m.turnDeg)) : p.rotationDeg,
});

/** The project and the autos after the moves: linked waypoints, starting poses, and the headings of pathfind steps. */
export function applyMoves(moves: { group: PoseGroupInfo; move: Move }[], project: KProject, autos: Record<string, KAuto>): { project: KProject | null; autos: Record<string, KAuto> } {
  const linked: Record<string, KPoint> = { ...project.linkedWaypoints };
  let linksChanged = false;
  const out = nameMap<KAuto>();
  for (const { group, move } of moves) {
    for (const l of group.links) {
      const at = own(linked, l);
      if (!at || (!move.dx && !move.dy)) continue;
      linked[l] = { ...at, x: round3(at.x + move.dx), y: round3(at.y + move.dy) };
      linksChanged = true;
    }
    for (const a of group.startOf) {
      const auto = own(out, a) ?? autos[a];
      if (auto.startingPose) out[a] = { ...auto, startingPose: { ...auto.startingPose, ...movedPose(auto.startingPose, move) } };
    }
    if (!move.turnDeg || !group.links.length) continue;
    for (const [a, drawn] of Object.entries(autos)) {
      const auto = own(out, a) ?? drawn;
      const command = turnGoals(auto.command, group.links, move.turnDeg);
      if (command !== auto.command) out[a] = { ...auto, command };
    }
  }
  return { project: linksChanged ? { ...project, linkedWaypoints: linked } : null, autos: { ...out } };
}

function turnGoals(n: KCommandNode, links: string[], deg: number): KCommandNode {
  if (n.type === 'pathfind') return links.includes(n.waypoint) ? { ...n, rotationDeg: round3(wrapDeg(n.rotationDeg + deg)) } : n;
  if (!isGroupNode(n)) return n;
  const children = n.children.map((c) => turnGoals(c, links, deg));
  return children.some((c, i) => c !== n.children[i]) ? { ...n, children } : n;
}