// How much room a new route leaves beside an obstacle.  No rule: a faster route goes as close as the margin lets it, but
// a real robot drifts, so the person should know.
import type { AllianceColor, KPath, KProject } from '@shared/protocol';
import { activeKeepOuts, circlePolyDist, footprintPedro, polyPolyDist, shapeToPedro } from '../math/collision.ts';
import { flipPath, flipsFor } from '../math/frames.ts';
import { tryGenerateTrajectory } from '../math/trajectory.ts';

/** A clearance under this is worth a note (in), when it was at least LESS_IN more. */
const TIGHT_IN = 1;
const LESS_IN = 0.5;

/** Smallest distance beyond the margin (in, 0 = touching), by obstacle name. */
function clearances(path: KPath, project: KProject, alliance: AllianceColor): Map<string, number> {
  const out = new Map<string, number>();
  const traj = tryGenerateTrajectory(flipsFor(project, alliance) ? flipPath(path, project) : path, project).traj;
  if (!traj) return out;
  const S = project.fieldSizeIn;
  const wm = project.wallMarginIn;
  const obstacles = activeKeepOuts(project, alliance, true).map((k) => ({ k, ...shapeToPedro(k.shape, project.frame, S) }));
  const near = (name: string, d: number) => out.set(name, Math.min(out.get(name) ?? Infinity, Math.max(0, d)));
  for (const s of traj.states) {
    const f = footprintPedro(project.robot, traj.frame, S, s.x, s.y, s.rotationDeg);
    for (const p of f) near('the wall', Math.min(p.x - wm, S - wm - p.x, p.y - wm, S - wm - p.y));
    for (const o of obstacles) near(`“${o.k.name}”`, (o.poly ? polyPolyDist(f, o.poly) : circlePolyDist(o.center!, o.r, f)) - o.k.marginIn);
  }
  return out;
}

export function clearanceNotes(name: string, was: KPath, now: KPath, project: KProject): string[] {
  const other: AllianceColor = project.defaultAlliance === 'red' ? 'blue' : 'red';
  const out: string[] = [];
  const said = new Set<string>();
  for (const alliance of project.allianceFlip === 'none' ? [project.defaultAlliance] : [project.defaultAlliance, other]) {
    const before = clearances(was, project, alliance);
    for (const [what, d] of clearances(now, project, alliance)) {
      const b = before.get(what) ?? Infinity;
      if (!(d < TIGHT_IN && b - d >= LESS_IN) || said.has(what)) continue;
      said.add(what); // one sentence for both alliances
      const where = alliance === other ? `, on the ${other} alliance` : '';
      out.push(`“${name}” now passes ${what} with ${d.toFixed(1)} in to spare beyond the margin, before ${b.toFixed(1)} in${where}. A larger margin in the project gives the robot more room.`);
    }
  }
  return out;
}