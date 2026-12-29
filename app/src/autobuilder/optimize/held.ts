// What the optimizer must leave alone on a path: held stretches (a slow zone would be won by shrinking it, and an intake
// command collects what lies under the drawn curve), and the travel directions at a waypoint as the planner sees them.
import type { KPath, KPoint } from '@shared/protocol';
import { CUSP_DEG, CORNER_DEG, EPS_DERIV, RAD2DEG, shortestDeltaDeg, segmentControls } from '../math/trajectory.ts';
import type { Beside } from './beside.ts';

/** Per segment: why its shape is held (for the person), or null when it may change.  `beside`: commands of the autos. */
export function heldSegments(path: KPath, heldStretches: boolean, beside: Beside[] = []): (string | null)[] {
  const out: (string | null)[] = new Array(Math.max(0, path.waypoints.length - 1)).fill(null);
  const hold = (a: number, b: number, why: string) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    // touching a segment only at its end does not count; a zone of no length inside a segment does
    for (let i = 0; i < out.length; i++) if (out[i] === null && lo < i + 1 - 1e-9 && hi > i + 1e-9) out[i] = why;
  };
  for (const z of path.constraintZones) hold(z.minT, z.maxT, `the constraint zone “${z.name}”`);
  if (!heldStretches) {
    for (const z of path.pointTowardsZones) hold(z.minT, z.maxT, `the point-towards zone “${z.name}”`);
    for (const m of path.eventMarkers) if (typeof m.endT === 'number') hold(m.t, m.endT, `the running command “${m.name}”`);
    for (const b of beside) hold(0, b.untilT, `the command “${b.command}” beside it in “${b.auto}”`);
  }
  return out;
}

/** Travel direction (rad) into (`prev`) or out of (`next`) waypoint j, with the planner's fallbacks for short handles. */
export function travelAngle(path: KPath, j: number, side: 'prev' | 'next'): number {
  const c = segmentControls(path, side === 'prev' ? j - 1 : j);
  const pairs: [KPoint, KPoint][] = side === 'prev' ? [[c[2], c[3]], [c[1], c[3]], [c[0], c[3]]] : [[c[0], c[1]], [c[0], c[2]], [c[0], c[3]]];
  for (const [a, b] of pairs) if (3 * Math.hypot(b.x - a.x, b.y - a.y) >= EPS_DERIV) return Math.atan2(b.y - a.y, b.x - a.x);
  return 0;
}

export type JoinKind = 'smooth' | 'corner' | 'cusp';

/** How the path passes interior waypoint j. */
export function joinKind(path: KPath, j: number): JoinKind {
  const turn = joinTurnDeg(path, j);
  return turn > CUSP_DEG ? 'cusp' : turn > CORNER_DEG ? 'corner' : 'smooth';
}

export function joinTurnDeg(path: KPath, j: number): number {
  return Math.abs(shortestDeltaDeg(travelAngle(path, j, 'prev') * RAD2DEG, travelAngle(path, j, 'next') * RAD2DEG));
}