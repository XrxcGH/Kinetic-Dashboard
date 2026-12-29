// How much room a new route leaves beside an obstacle.  No rule: a faster route goes as close as the margin lets it, but
// a real robot drifts, so the person should know.
import type { AllianceColor, KPath, KProject } from '@shared/protocol';
import { listText } from '../../lib/text.ts';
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

/** One sentence for each obstacle, whichever paths and alliances pass it, and at the end how to get more room. */
export function clearanceNotes(paths: { name: string; was: KPath; now: KPath }[], project: KProject): string[] {
  const other: AllianceColor = project.defaultAlliance === 'red' ? 'blue' : 'red';
  const tight = new Map<string, { names: string[]; now: number; was: number; where: string }>();
  for (const alliance of project.allianceFlip === 'none' ? [project.defaultAlliance] : [project.defaultAlliance, other]) {
    for (const p of paths) {
      const before = clearances(p.was, project, alliance);
      for (const [what, now] of clearances(p.now, project, alliance)) {
        const was = before.get(what) ?? Infinity;
        if (!(now < TIGHT_IN && was - now >= LESS_IN)) continue;
        const t = tight.get(what);
        if (!t) {
          tight.set(what, { names: [p.name], now, was, where: alliance === other ? `, on the ${other} alliance` : '' });
          continue;
        }
        if (!t.names.includes(p.name)) t.names.push(p.name);
        t.now = Math.min(t.now, now);
        t.was = Math.min(t.was, was);
      }
    }
  }
  const out = [...tight].map(
    ([what, t]) => `${listText(t.names.map((n) => `“${n}”`))} now ${t.names.length > 1 ? 'pass' : 'passes'} ${what} with ${t.now.toFixed(1)} in to spare beyond the margin, before ${t.was.toFixed(1)} in${t.where}.`,
  );
  if (out.length) out[out.length - 1] += ' For more room, raise “Extra room beside obstacles”, or the margins in the project.';
  return out;
}