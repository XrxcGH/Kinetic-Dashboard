// The start of an auto that the search moves: by the season's own check (math/score.ts, which the Issues list reads), it
// may not break a rule that the drawn start keeps.  Every auto with that start counts, for each alliance that drives it.
import type { AllianceColor, KAuto, KPath, KPose, KProject } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { own } from '../../lib/own.ts';
import { listText } from '../../lib/text.ts';
import { flipPath, flipPose, flipsFor } from '../math/frames.ts';
import { autoRuleRows, startPoseCheck } from '../math/score.ts';
import { buildTimeline, type AutoTimeline } from '../math/timeline.ts';
import { tryGenerateTrajectory } from '../math/trajectory.ts';
import { movedPose, type PoseMove } from './moves.ts';
import type { Move } from './params.ts';

/** Kept clear of each limit (in), since a moved pose is rounded. */
const CLEAR_IN = 0.01;

export const alliancesOf = (project: KProject): AllianceColor[] => {
  const drawn = project.defaultAlliance;
  return project.allianceFlip === 'none' ? [drawn] : [drawn, drawn === 'red' ? 'blue' : 'red'];
};

export function timelineOf(auto: KAuto, paths: Record<string, KPath>, project: KProject, alliance: AllianceColor = project.defaultAlliance): AutoTimeline {
  const flip = flipsFor(project, alliance);
  const trajectory = (n: string) => {
    const p = own(paths, n);
    return p ? tryGenerateTrajectory(flip ? flipPath(p, project) : p, project).traj : null;
  };
  return buildTimeline(auto, trajectory, project, alliance);
}

/** How far a move of `pose` takes a start past a rule it kept (in); 0 = no new warning. */
export type StartExcess = (move: Move) => number;

/** The check for each pose that is the start of an auto. */
export function startGuards(moves: PoseMove[], pack: SeasonPack | null, project: KProject, paths: Record<string, KPath>, autos: Record<string, KAuto>): Map<PoseMove, StartExcess> {
  const out = new Map<PoseMove, StartExcess>();
  const sides = alliancesOf(project).flatMap((alliance) => {
    const check = startPoseCheck(pack, project, alliance);
    return check ? [{ check, flip: flipsFor(project, alliance) }] : [];
  });
  if (!sides.length) return out;
  const starts = Object.entries(autos).flatMap(([name, auto]) => {
    const tl = timelineOf(auto, paths, project);
    const first = tl.drives.length ? tl.drives.reduce((a, d) => (d.t0 < a.t0 ? d : a)).path : null;
    return tl.startPose ? [{ name, set: !!auto.startingPose, first, pose: tl.startPose }] : [];
  });
  const turned = (pose: KPose, flip: boolean) => (flip ? flipPose(project.allianceFlip, project.frame, project.fieldSizeIn, pose) : pose);
  for (const move of moves) {
    const { group } = move;
    const poses = starts.filter((s) => (s.set ? group.startOf.includes(s.name) : group.members.some((m) => m.end === 'start' && m.path === s.first))).map((s) => s.pose);
    const checks = poses.flatMap((pose) => sides.map(({ check, flip }) => ({ pose, check, flip, had: new Set(check(turned(pose, flip)).map((f) => f.kind)) })));
    if (!checks.length) continue;
    out.set(move, (m) => {
      let worst = 0;
      for (const { pose, check, flip, had } of checks) for (const f of check(turned(movedPose(pose, m), flip), CLEAR_IN)) if (!had.has(f.kind)) worst = Math.max(worst, 1e-3 + f.offIn);
      return worst;
    });
  }
  return out;
}

/** The Issues list's rule warnings that an auto has only with the new route, in words. */
export function newRuleNotes(name: string, was: { auto: KAuto; paths: Record<string, KPath>; project: KProject }, now: typeof was, pack: SeasonPack | null): string[] {
  const rows = (x: typeof was) =>
    autoRuleRows({ pack, project: x.project, auto: x.auto, timelines: alliancesOf(x.project).map((alliance) => ({ alliance, timeline: timelineOf(x.auto, x.paths, x.project, alliance) })) });
  const had = new Set(rows(was).map((r) => r.id));
  const said = new Map<string, string[]>();
  for (const r of rows(now)) {
    if (had.has(r.id)) continue;
    const side = /:(red|blue)$/.exec(r.id)?.[1];
    said.set(r.message, [...(said.get(r.message) ?? []), ...(side ? [side] : [])]);
  }
  return [...said].map(([message, sides]) => `“${name}” gets a new warning${sides.length ? ` on the ${listText(sides)} alliance${sides.length > 1 ? 's' : ''}` : ''}: ${message}.`);
}