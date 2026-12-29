// Commands of an auto that run while the robot drives a path: beside it in a parallel, race, or deadline group.  An intake
// there collects what lies under the drawn curve, so the path keeps its shape as long as such a command can run.
import type { KAuto, KCommandNode, KPath, KProject } from '@shared/protocol';
import { own } from '../../lib/own.ts';
import { isGroupNode } from '../commandTree.ts';
import { namedSeconds } from '../math/timeline.ts';
import { sampleAt, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';

export interface Beside {
  command: string;
  auto: string;
  /** The command has ended when the path gets here (waypoint units); the last waypoint when that is not known. */
  untilT: number;
  /** False for a command without a time in the project: nobody knows how long it runs. */
  timed: boolean;
}

/** The robot may be a little further along by then than on the drawn path (s). */
const LATER_S = 0.15;

/** Seconds from the start of a group: the earliest and the latest. */
interface Span {
  lo: number;
  hi: number;
}
interface Leaf {
  kind: 'path' | 'command';
  name: string;
  timed: boolean;
  start: Span;
  end: Span;
}

const plus = (a: Span, b: Span): Span => ({ lo: a.lo + b.lo, hi: a.hi + b.hi });

/** Every path that an auto drives while a named command can run, with those commands. */
export function besidePaths(project: KProject, paths: Record<string, KPath>, autos: Record<string, KAuto>): Map<string, Beside[]> {
  const out = new Map<string, Beside[]>();
  const trajs = new Map<string, Trajectory | null>();
  const trajOf = (name: string) => {
    const path = own(paths, name);
    if (!trajs.has(name)) trajs.set(name, path ? tryGenerateTrajectory(path, project).traj : null);
    return trajs.get(name)!;
  };
  for (const auto of Object.keys(autos).sort()) if (hasGroup(autos[auto].command)) walk(autos[auto].command, auto);
  return out;

  /** How long a step takes, and the paths and commands in it.  A path may get faster, so it can take any time up to now. */
  function walk(n: KCommandNode, auto: string): { time: Span; leaves: Leaf[] } {
    const leaf = (kind: Leaf['kind'], name: string, time: Span, timed: boolean) => ({ time, leaves: [{ kind, name, timed, start: { lo: 0, hi: 0 }, end: time }] });
    if (n.type === 'path') return leaf('path', n.path, { lo: 0, hi: trajOf(n.path)?.totalTimeS ?? Infinity }, true);
    if (n.type === 'named') {
      const s = namedSeconds(project, n.name);
      return leaf('command', n.name, s ? { lo: s, hi: s } : { lo: 0, hi: Infinity }, s > 0);
    }
    if (n.type === 'wait') return { time: { lo: Math.max(0, n.seconds) || 0, hi: Math.max(0, n.seconds) || 0 }, leaves: [] };
    if (!isGroupNode(n)) return { time: { lo: 0, hi: Infinity }, leaves: [] };
    const steps = n.children.map((c) => walk(c, auto));
    if (n.type === 'sequential') {
      let time: Span = { lo: 0, hi: 0 };
      const leaves: Leaf[] = [];
      for (const s of steps) {
        for (const l of s.leaves) leaves.push({ ...l, start: plus(time, l.start), end: plus(time, l.end) });
        time = plus(time, s.time);
      }
      return { time, leaves };
    }
    if (!steps.length) return { time: { lo: 0, hi: 0 }, leaves: [] };
    const all = (of: (...v: number[]) => number): Span => ({ lo: of(...steps.map((s) => s.time.lo)), hi: of(...steps.map((s) => s.time.hi)) });
    const time = n.type === 'parallel' ? all(Math.max) : n.type === 'race' ? all(Math.min) : steps[0].time;
    // the end of a race or a deadline stops the other steps
    for (const s of steps) for (const l of s.leaves) l.end = { lo: Math.min(l.end.lo, time.hi), hi: Math.min(l.end.hi, time.hi) };
    steps.forEach((a, i) => {
      steps.forEach((b, k) => {
        if (i !== k) for (const p of a.leaves) if (p.kind === 'path') for (const c of b.leaves) if (c.kind === 'command') meet(p, c, auto);
      });
    });
    return { time, leaves: steps.flatMap((s) => s.leaves) };
  }

  function meet(p: Leaf, c: Leaf, auto: string) {
    if (!(c.start.lo < p.end.hi && c.end.hi > p.start.lo)) return;
    const path = own(paths, p.name);
    if (!path) return;
    const traj = trajOf(p.name);
    // up to the end of the command from the start of the path on: a faster way there would change where the command runs
    const until = c.end.hi - p.start.lo + LATER_S;
    const untilT = traj && until < traj.totalTimeS ? sampleAt(traj, until).t : path.waypoints.length - 1;
    const list = out.get(p.name) ?? [];
    out.set(p.name, list);
    const same = list.find((b) => b.command === c.name && b.auto === auto);
    if (!same) list.push({ command: c.name, auto, untilT, timed: c.timed });
    else same.untilT = Math.max(same.untilT, untilT);
  }
}

const hasGroup = (n: KCommandNode): boolean => isGroupNode(n) && ((n.type !== 'sequential' && n.children.length > 1) || n.children.some(hasGroup));
