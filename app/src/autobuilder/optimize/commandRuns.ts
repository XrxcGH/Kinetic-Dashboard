// When each command of an auto runs, and what a new route takes from it.  A faster path can end a race or a deadline group
// before a delayed command in it starts, or cut it off.  The times are the preview's (math/timeline.ts, whose schedule this
// repeats without the items); a command without a preview time counts as 0 s there.  For what a command may lose, a race
// with such a command may also take as long as its other steps (`late`).
import type { AllianceColor, KAuto, KCommandNode, KPath, KProject } from '@shared/protocol';
import { own } from '../../lib/own.ts';
import { isGroupNode, pathNamesOf, walkCommands } from '../commandTree.ts';
import { namedSeconds, poseAtTime, type AutoTimeline } from '../math/timeline.ts';
import { timeAtT, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';
import { timelineOf } from './startRules.ts';

/** A command without a preview time needs this long (s) before its group ends, or it does as good as nothing. */
const MIN_RUN_S = 0.1;
/** Rounding of the sums of times (s). */
const EPS = 1e-6;
/** Less time than this (s), or a place nearer than this (in), is not worth a note. */
const LESS_S = 0.1;
const MOVE_IN = 2;

/** What the schedule needs to know of a path. */
export interface PathTimes {
  timeS: number;
  markers: number[];
}

export interface CommandRun {
  /** The node, and the marker on it. */
  key: string;
  name: string;
  /** The path of an event marker. */
  marker?: string;
  /** Preview time (s), 0 when nobody knows. */
  seconds: number;
  from: number;
  /** When a group around it ends it (s); Infinity for never. */
  stop: number;
}

const timesOf = (t: Trajectory): PathTimes => ({ timeS: t.totalTimeS, markers: t.path.eventMarkers.map((m) => timeAtT(t, m.t)) });

/**
 * Every named command and event marker of an auto, in the order of the tree.  `late`: a race lasts as long as its shortest
 * step with a known time (`open`: a step that holds a command without one), not 0 s.
 */
export function commandRuns(auto: KAuto, project: KProject, path: (name: string) => PathTimes | null, pathfindS: (node: string) => number, late = false): CommandRun[] {
  const walk = (n: KCommandNode, key: string, from: number): { dur: number; runs: CommandRun[]; open?: boolean } => {
    if (n.type === 'path') {
      const p = path(n.path);
      if (!p) return { dur: 0, runs: [] };
      return { dur: p.timeS, runs: p.markers.map((s, i) => ({ key: `${key}#${i}`, name: '', marker: n.path, seconds: 0, from: from + s, stop: Infinity })) };
    }
    if (n.type === 'named') {
      const seconds = namedSeconds(project, n.name);
      return { dur: seconds, runs: [{ key, name: n.name, seconds, from, stop: Infinity }], open: !seconds };
    }
    if (n.type === 'wait') return { dur: n.seconds > 0 && Number.isFinite(n.seconds) ? n.seconds : 0, runs: [] };
    if (!isGroupNode(n)) return { dur: pathfindS(key), runs: [] };
    let at = from;
    const steps = n.children.map((c, i) => {
      const s = walk(c, `${key}/${i}`, at);
      if (n.type === 'sequential') at += s.dur;
      return s;
    });
    const durs = steps.map((s) => s.dur);
    if (n.type === 'race' || n.type === 'deadline')
      steps.forEach((s, i) => {
        // a step of a race ends with the first of the others: nothing stops the one that ends the race
        const end = n.type === 'race' ? Math.min(...durs.filter((_, k) => k !== i)) : i ? durs[0] : Infinity;
        for (const r of s.runs) r.stop = Math.min(r.stop, from + end);
      });
    const timed = late ? steps.filter((s) => !s.open).map((s) => s.dur) : [];
    const dur = !steps.length ? 0 : n.type === 'sequential' ? at - from : n.type === 'parallel' ? Math.max(...durs) : n.type === 'race' ? Math.min(...(timed.length ? timed : durs)) : durs[0];
    const open = n.type === 'race' ? steps.every((s) => s.open) : n.type === 'deadline' ? steps[0]?.open : steps.some((s) => s.open);
    return { dur, runs: steps.flatMap((s) => s.runs), open };
  };
  return walk(auto.command, '', 0).runs;
}

/** How long (s) a command needs in the new route: as long as it ran in the drawn one.  0 = it did not run there. */
const needS = (r: CommandRun): number => Math.max(0, Math.min(r.marker !== undefined ? EPS : r.seconds || MIN_RUN_S, r.stop - r.from));

/** How much of that (s) the new route takes away. */
const shortS = (was: CommandRun, now: CommandRun): number => {
  const need = needS(was);
  const short = need > 0 ? need - (now.stop - now.from) : 0;
  return short > EPS / 2 ? short : 0;
};

const canStop = (n: KCommandNode): boolean => isGroupNode(n) && (((n.type === 'race' || n.type === 'deadline') && n.children.length > 1) || n.children.some(canStop));

/** Keeps every command of the autos: what a candidate takes from them, while the search looks for a faster route. */
export class Keep {
  /** A faster route was left out, because it takes something from a command. */
  hit = false;
  /** Or because an auto gets fewer points for where the robot ends (affected.ts). */
  points = false;
  private autos: { auto: KAuto; was: CommandRun[][]; pathfindS: (node: string) => number }[];
  private project: KProject;
  private paths: Record<string, KPath>;
  private known = new WeakMap<KPath, { times: PathTimes | null }>();

  constructor(project: KProject, paths: Record<string, KPath>, autos: KAuto[]) {
    this.project = project;
    this.paths = paths;
    this.autos = autos.map((auto) => {
      const pathfindS = pathfindSeconds(auto, timelineOf(auto, paths, project));
      return { auto, was: [false, true].map((late) => commandRuns(auto, project, (n) => this.of(own(paths, n)), pathfindS, late)), pathfindS };
    });
  }

  private of(path: KPath | undefined): PathTimes | null {
    if (!path) return null;
    let v = this.known.get(path);
    if (!v) {
      const t = tryGenerateTrajectory(path, this.project).traj;
      this.known.set(path, (v = { times: t && timesOf(t) }));
    }
    return v.times;
  }

  /** Seconds that the commands lose with these paths.  `tried`: the candidates; `now`: what the search has found so far. */
  short(tried: Map<string, Trajectory>, now: (name: string) => KPath | undefined): number {
    const times = new Map([...tried].map(([n, t]) => [n, timesOf(t)]));
    let sum = 0;
    for (const { auto, was, pathfindS } of this.autos) {
      const [early, late] = [false, true].map((l) => commandRuns(auto, this.project, (n) => times.get(n) ?? this.of(now(n) ?? own(this.paths, n)), pathfindS, l));
      early.forEach((r, i) => (sum += Math.max(shortS(was[0][i], r), shortS(was[1][i], late[i]))));
    }
    return sum;
  }
}

/** The autos where a faster path can take something from a command: with a race or deadline group, and one of the paths. */
export const stoppable = (autos: Record<string, KAuto>, paths: string[] | null): KAuto[] =>
  Object.keys(autos).sort().map((n) => autos[n]).filter((a) => canStop(a.command) && pathNamesOf(a).some((n) => !paths || paths.includes(n)));

function pathfindSeconds(auto: KAuto, tl: AutoTimeline): (node: string) => number {
  const s = new Map<string, number>();
  walkCommands(auto.command, (n, p) => {
    const d = n.type === 'pathfind' ? tl.drives.find((x) => x.node.join('/') === p.join('/')) : undefined;
    if (d) s.set(p.map((i) => `/${i}`).join(''), d.traj.totalTimeS);
  });
  return (node) => s.get(node) ?? 0;
}

/** An auto with the files that it reads, as drawn or with the new route. */
export interface AutoFiles {
  auto: KAuto;
  paths: Record<string, KPath>;
  project: KProject;
}

export function runsIn({ auto, paths, project }: AutoFiles, alliance: AllianceColor = project.defaultAlliance, tl?: AutoTimeline, late = false): CommandRun[] {
  const path = (n: string) => {
    const p = own(paths, n);
    const t = p ? tryGenerateTrajectory(p, project).traj : null;
    return t && timesOf(t);
  };
  return commandRuns(auto, project, path, pathfindSeconds(auto, tl ?? timelineOf(auto, paths, project, alliance)), late);
}

const sec = (s: number) => `${s.toFixed(2)} s`;
const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/** “intake” in “Auto”, or The 2nd “intake” in “Auto” when the auto runs it more than once. */
function nameIn(runs: CommandRun[], i: number, auto: string, paths: Record<string, KPath>): string {
  const r = runs[i];
  const label = (q: CommandRun) => (q.marker === undefined ? `“${q.name}”` : `“${own(paths, q.marker)?.eventMarkers[Number(q.key.split('#')[1])]?.name}” on “${q.marker}”`);
  const same = runs.filter((q) => (q.marker === undefined) === (r.marker === undefined) && label(q) === label(r));
  const which = same.length > 1 ? `${nth(same.indexOf(r) + 1)} ` : '';
  return `${which ? `The ${which}` : ''}${r.marker === undefined ? '' : which ? 'marker ' : 'Marker '}${label(r)} in “${auto}”`;
}

/** What the commands of an auto lose with the new route, a sentence each.  Every alliance counts that drives it. */
export function lostRuns(name: string, was: AutoFiles, now: AutoFiles): string[] {
  const drawn = was.project.defaultAlliance;
  let pathfind = false;
  walkCommands(was.auto.command, (n) => (pathfind ||= n.type === 'pathfind'));
  // only a pathfind step takes another time on the other alliance
  const sides: AllianceColor[] = pathfind && was.project.allianceFlip !== 'none' ? [drawn, drawn === 'red' ? 'blue' : 'red'] : [drawn];
  const said = new Map<string, AllianceColor[]>();
  for (const side of sides) {
    const a = runsIn(was, side);
    const b = runsIn(now, side);
    const c = runsIn(was, side, undefined, true);
    const d = runsIn(now, side, undefined, true);
    a.forEach((early, i) => {
      // only a race that may take long takes something: said as what can happen
      const may = !shortS(early, b[i]);
      const [w, n] = may ? [c[i], d[i]] : [early, b[i]];
      if (may && !shortS(w, n)) return;
      const left = n.stop - n.from;
      const what = nameIn(a, i, name, was.paths);
      const unsure = 'A command before it has no preview time.';
      const text = may
        ? w.marker !== undefined
          ? `${what} may not be reached any more: a group can end the path before it. ${unsure}`
          : left <= EPS
            ? `${what} may not run any more: its group can end before it starts. ${unsure}`
            : `${what} may be cut off earlier: it can get as little as ${sec(left)}, and needs ${sec(needS(w))}. ${unsure}`
        : w.marker !== undefined
          ? `${what} is not reached any more: a group ends the path before it.`
          : left <= EPS
            ? `${what} does not run any more: its group ends before it starts.`
            : w.seconds
              ? `${what} is cut off earlier: it runs for ${sec(left)}, before ${sec(needS(w))}.`
              : `${what} has almost no time to run any more: ${sec(left)} until its group ends, before ${sec(w.stop - w.from)}.`;
      said.set(text, [...(said.get(text) ?? []), side]);
    });
  }
  return [...said].map(([text, on]) => (on.length === sides.length ? text : `On the ${on[0]} alliance: ${text.charAt(0) === 'T' || text.charAt(0) === 'M' ? text.charAt(0).toLowerCase() + text.slice(1) : text}`));
}

/** The drive that the robot is on or has ended last, and whether it is between that drive's ends. */
function driveAt(tl: AutoTimeline, t: number): { node: string; moving: boolean } {
  let last: AutoTimeline['drives'][number] | null = null;
  for (const d of tl.drives) if (d.t0 < t - EPS && (!last || d.t0 >= last.t0)) last = d;
  return { node: last ? last.node.join('/') : '', moving: !!last && t < last.t1 - EPS };
}

/** Commands of an auto that keep their time, but run elsewhere or with less time to spare than before. */
export function movedRuns(name: string, was: AutoFiles, now: AutoFiles, a: AutoTimeline, b: AutoTimeline): string[] {
  const out: string[] = [];
  const A = runsIn(was, undefined, a);
  const B = runsIn(now, undefined, b);
  A.forEach((w, i) => {
    const n = B[i];
    if (w.marker !== undefined || needS(w) <= 0 || shortS(w, n)) return;
    const parts: string[] = [];
    const place = (t0: number, t1: number, verb: string) => {
      const [p, q, at, to] = [poseAtTime(a, t0), poseAtTime(b, t1), driveAt(a, t0), driveAt(b, t1)];
      // at rest at the end of the same drive: a pose that moved has its own line
      if (!p || !q || (at.node === to.node && !at.moving && !to.moving)) return;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d > MOVE_IN) parts.push(`${verb} ${d.toFixed(1)} in away from its old place`);
    };
    place(w.from, n.from, 'starts');
    if (!parts.length && w.seconds) place(w.from + needS(w), n.from + needS(w), 'ends');
    const less = w.stop - w.from - (n.stop - n.from);
    if (!w.seconds && less > LESS_S) parts.push(`has ${sec(n.stop - n.from)} until its group ends, before ${sec(w.stop - w.from)}`);
    if (parts.length) out.push(`${nameIn(A, i, name, was.paths)} now ${parts.join(', and ')}. Check that it still has the time and place it needs.`);
  });
  return out;
}

/** Whether a command runs beside a path in an auto: `may` when it began before the path, and nobody knows how long it runs. */
export type Meets = 'runs' | 'may' | 'no';
export function meets(runs: CommandRun[], tl: AutoTimeline, command: string, path: string): Meets {
  let best: Meets = 'no';
  for (const r of runs) {
    if (r.name !== command || r.marker !== undefined || r.stop - r.from <= EPS) continue;
    for (const d of tl.drives) {
      if (d.path !== path || r.from >= d.t1 - EPS || r.stop <= d.t0 + EPS) continue;
      if (r.seconds ? r.from + r.seconds > d.t0 + EPS : r.from >= d.t0 - EPS) return 'runs';
      if (!r.seconds) best = 'may';
    }
  }
  return best;
}