// What a new route does to the autos that it touches beyond their paths: the points for where the robot stands at the end
// (LEAVE and PARK, by the estimate's own judge in math/score.ts), the steps that find their own way, and the length of the
// auto.  A step like that has no path file, so check.ts does not see it: it is planned again here, with its own heading, for
// each alliance.
import type { AllianceColor, KAuto, KPath, KPose, KProject } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { seasonTiming } from '../../../shared/season.ts';
import { nameMap, own } from '../../lib/own.ts';
import { listText, plural } from '../../lib/text.ts';
import { pathNamesOf, walkCommands } from '../commandTree.ts';
import { checkTrajectory } from '../math/collision.ts';
import { flipPath, flipPose, flipsFor } from '../math/frames.ts';
import { poseAchievementParts } from '../math/score.ts';
import { buildTimeline, poseAtTime, type AutoTimeline } from '../math/timeline.ts';
import { shortestDeltaDeg, tryGenerateTrajectory, type Trajectory } from '../math/trajectory.ts';
import { MIN_GAIN_S } from './block.ts';
import { contactsOf, makeChecker, type Checker, type Contact } from './contacts.ts';
import { applyMoves, isStill, type PoseMove } from './moves.ts';
import type { Move } from './params.ts';
import { alliancesOf } from './startRules.ts';

/** Rounding: of times (s), and of the planner's samples along a way (in) and into an obstacle (in). */
const EPS_S = 1e-6;
const LEN_IN = 0.5;
const DEEP_IN = 0.05;

interface Files {
  project: KProject;
  paths: Record<string, KPath>;
  autos: Record<string, KAuto>;
}

/** Points that the robot gets for its pose at the end. */
interface Part {
  alliance: AllianceColor;
  id: string;
  label: string;
  points: number;
}

interface Side {
  alliance: AllianceColor;
  tl: AutoTimeline;
  /** What each pathfind step touches, by "node|alliance|obstacle", and how long the Issues list would count it. */
  touches: Map<string, Contact>;
  countedS: Map<string, number>;
}

interface Look {
  sides: Side[];
  /** The pose that the points are for (project frame, as drawn for the first alliance), and the points. */
  ends: { alliance: AllianceColor; pose: KPose | null; pastAuto: boolean }[];
  parts: Part[];
}

export interface Harm {
  /** Points that the auto gets no more, a sentence each. */
  lost: string[];
  /** Why the route is not offered: the start of a sentence each. */
  blocked: string[];
  /** How far off the route is, in seconds as the search counts: 0 = nothing of either. */
  lostOff: number;
  blockedOff: number;
}

const findsWay = (auto: KAuto): boolean => {
  let any = false;
  walkCommands(auto.command, (n) => (any ||= n.type === 'pathfind'));
  return any;
};

export class Affected {
  /** Why a faster route was left out: the start of a sentence, and the poses that would have moved. */
  readonly reasons = new Map<string, Set<string>>();
  private files: Files;
  private pack: SeasonPack | null;
  private target: string | null;
  private autos: { name: string; auto: KAuto; finds: boolean; was: Look; early: boolean; moves: Set<PoseMove>; paths: string[] }[];
  private checkers = new Map<AllianceColor, Checker>();
  private flipped = new WeakMap<KPath, { traj: Trajectory | null }>();
  private drawn = new WeakMap<KPath, { traj: Trajectory | null }>();

  /** `target`: the auto that gets faster, or null for a path. */
  constructor(files: Files, pack: SeasonPack | null, target: string | null, moves: PoseMove[]) {
    this.files = files;
    this.pack = pack;
    this.target = target;
    for (const alliance of alliancesOf(files.project)) this.checkers.set(alliance, makeChecker({ ...files.project, defaultAlliance: alliance, allianceFlip: 'none' }, false));
    const autoS = pack ? seasonTiming(pack).autoS : Infinity;
    this.autos = Object.keys(files.autos).sort().map((name) => {
      const auto = files.autos[name];
      const was = this.look(auto, files.paths, files.project, true);
      const { tl } = was.sides[0];
      // the robot ends elsewhere, too, when a group cuts its drive, or AUTO ends before the auto
      const early = tl.totalS > autoS || tl.drives.some((d) => d.t1 - d.t0 < d.traj.totalTimeS - EPS_S);
      return { name, auto, finds: findsWay(auto), was, early, moves: new Set(moves.filter((m) => m.group.autos.includes(name))), paths: pathNamesOf(auto) };
    });
  }

  private traj(path: KPath, flip: boolean): Trajectory | null {
    const known = flip ? this.flipped : this.drawn;
    let v = known.get(path);
    if (!v) known.set(path, (v = { traj: tryGenerateTrajectory(flip ? flipPath(path, this.files.project) : path, this.files.project).traj }));
    return v.traj;
  }

  /** `all`: each alliance by its own preview; else the mirror image of the drawn one stands for the other. */
  private look(auto: KAuto, paths: Record<string, KPath>, project: KProject, all: boolean): Look {
    const every = alliancesOf(project);
    const sides = (all ? every : every.slice(0, 1)).map((alliance): Side => {
      const flip = flipsFor(project, alliance);
      const trajectory = (n: string) => {
        const p = own(paths, n);
        return p ? this.traj(p, flip) : null;
      };
      const tl = buildTimeline(auto, trajectory, project, alliance);
      const touches = new Map<string, Contact>();
      const countedS = new Map<string, number>();
      for (const d of tl.drives) {
        if (d.pathfind === undefined) continue;
        const { contacts } = contactsOf(d.traj, this.checkers.get(alliance)!);
        if (!contacts.size) continue;
        for (const [key, c] of contacts) touches.set(`${d.node.join('/')}|${key}`, c);
        for (const i of checkTrajectory(d.traj, d.path, project, alliance)) {
          const key = `${d.node.join('/')}|${alliance}|${i.obstacleId}`;
          countedS.set(key, (countedS.get(key) ?? 0) + i.durationS);
        }
      }
      return { alliance, tl, touches, countedS };
    });
    const { pack } = this;
    if (!pack) return { sides, ends: [], parts: [] };
    const autoS = seasonTiming(pack).autoS;
    const ends = every.map((alliance) => {
      const mine = sides.find((s) => s.alliance === alliance);
      const { tl } = mine ?? sides[0];
      const at = poseAtTime(tl, Math.min(tl.totalS, autoS));
      const pose = at && { x: at.x, y: at.y, rotationDeg: at.rotationDeg };
      return { alliance, pose: pose && !mine ? flipPose(project.allianceFlip, project.frame, project.fieldSizeIn, pose) : pose, pastAuto: tl.totalS > autoS };
    });
    return { sides, ends, parts: ends.flatMap((e) => this.partsAt(e.pose, e.alliance)) };
  }

  private partsAt(pose: KPose | null, alliance: AllianceColor): Part[] {
    if (!this.pack) return [];
    return poseAchievementParts(this.pack, this.files.project, pose, alliance).map((p) => ({ alliance, id: p.id, label: p.label, points: p.points }));
  }

  /** What a route does to one auto.  `moved`: poses moved, too. */
  private compare(a: Affected['autos'][number], now: Look, moved: boolean): Harm {
    const { was, name } = a;
    const h: Harm = { lost: [], blocked: [], lostOff: 0, blockedOff: 0 };
    const block = (why: string, off: number) => {
      if (!h.blocked.includes(why)) h.blocked.push(why);
      h.blockedOff += off;
    };
    const mine = name === this.target;
    for (const side of now.sides) {
      const old = was.sides.find((s) => s.alliance === side.alliance)!;
      const longer = side.tl.totalS - old.tl.totalS;
      if (moved && !mine && longer > MIN_GAIN_S) block(`“${name}” would get slower`, longer - MIN_GAIN_S);
      const findS = (s: Side) => s.tl.drives.reduce((sum, d) => sum + (d.pathfind === undefined ? 0 : d.t1 - d.t0), 0);
      if (moved && mine && longer > -MIN_GAIN_S && findS(side) > findS(old)) block(`The pathfind steps of “${name}” would take longer than the paths save`, longer + MIN_GAIN_S);
      // a pathfind step that worked before must still find its way
      if (side.tl.issues.length > old.tl.issues.length) block(`A pathfind step of “${name}” would get a new warning`, 0.1);
      for (const d of side.tl.drives) {
        if (d.pathfind === undefined) continue;
        for (const o of [...this.checkers.get(side.alliance)!.sides[0].obstacles, ...[0, 1, 2, 3].map((i) => ({ id: `wall ${i}`, name: null }))]) {
          const key = `${d.node.join('/')}|${side.alliance}|${o.id}`;
          const c = side.touches.get(key);
          if (!c) continue;
          const b = old.touches.get(key);
          const over = Math.max(0, c.timeS - (b?.timeS ?? 0) - EPS_S) + 0.05 * Math.max(0, c.lenIn - (b ? b.lenIn + LEN_IN : 0)) + 0.1 * Math.max(0, c.depthIn - (b ? b.depthIn + DEEP_IN : 0));
          if (over > 0) block(`“${d.path}” in “${name}” would touch ${o.name === null ? 'the wall' : `“${o.name}”`}${b ? ' for longer, or deeper' : ''}`, over);
        }
      }
      for (const [key, s] of side.countedS) if (s > (old.countedS.get(key) ?? 0) + 1e-9 && !h.blocked.length) block(`A pathfind step of “${name}” would touch something for longer`, 0.02);
    }
    const said = new Map<string, AllianceColor[]>();
    now.parts.forEach((p) => {
      const b = was.parts.find((q) => q.alliance === p.alliance && q.id === p.id);
      if (!b || p.points >= b.points) return;
      const end = now.ends.find((e) => e.alliance === p.alliance)!;
      const text = `“${name}” no longer gets ${p.label}, ${plural(b.points - p.points, 'point')}: the robot is at another place when ${end.pastAuto ? 'AUTO' : 'the auto'} ends.`;
      said.set(text, [...(said.get(text) ?? []), p.alliance]);
      h.lostOff += this.farFrom(b, was.ends.find((e) => e.alliance === p.alliance)!.pose, end.pose);
    });
    const alliances = was.ends.length;
    h.lost = [...said].map(([text, on]) => (on.length === alliances ? text : `On the ${on[0]} alliance: ${text}`));
    return h;
  }

  /** How far (s, as the search counts) a pose is from the last one on the way there that still gets the points. */
  private farFrom(part: Part, from: KPose | null, to: KPose | null): number {
    if (!from || !to) return 0.1;
    const turn = shortestDeltaDeg(from.rotationDeg, to.rotationDeg);
    let good = 0;
    let bad = 1;
    for (let i = 0; i < 8; i++) {
      const f = (good + bad) / 2;
      const pose = { x: from.x + f * (to.x - from.x), y: from.y + f * (to.y - from.y), rotationDeg: from.rotationDeg + f * turn };
      if ((this.partsAt(pose, part.alliance).find((p) => p.id === part.id)?.points ?? 0) >= part.points) good = f;
      else bad = f;
    }
    return 1e-3 + 0.05 * (1 - good) * (Math.hypot(to.x - from.x, to.y - from.y) + Math.abs(turn) / 10);
  }

  /** The whole answer for one auto, with the files as they would be saved. */
  whole(name: string, now: Files, moved: boolean): Harm {
    const a = this.autos.find((x) => x.name === name)!;
    return this.compare(a, this.look(now.autos[name], now.paths, now.project, true), moved);
  }

  /**
   * What a candidate does to all autos.  `tried`: its paths; `now`: what the search has found so far for the others;
   * `count`: told of each preview with a way to find, which takes as long as a try.
   */
  harm(tried: Map<string, { path: KPath; traj: Trajectory }>, now: (name: string) => KPath | undefined, moves: { pose: PoseMove; move: Move }[], count: (n: number) => void): Harm {
    const sum: Harm = { lost: [], blocked: [], lostOff: 0, blockedOff: 0 };
    const moving = moves.filter((m) => !isStill(m.move));
    const some = this.autos.filter((a) => (a.early && a.paths.some((n) => tried.has(n))) || moving.some((m) => a.moves.has(m.pose)));
    if (!some.length) return sum;
    const { project, paths, autos } = this.files;
    const applied = applyMoves(moving.map((m) => ({ group: m.pose.group, move: m.move })), project, autos);
    for (const { path, traj } of tried.values()) this.drawn.set(path, { traj });
    for (const a of some) {
      const files = nameMap<KPath>();
      for (const n of a.paths) {
        const p = tried.get(n)?.path ?? now(n) ?? own(paths, n);
        if (p) files[n] = p;
      }
      if (a.finds) count(alliancesOf(project).length);
      const h = this.compare(a, this.look(own(applied.autos, a.name) ?? a.auto, files, applied.project ?? project, a.finds), moving.length > 0);
      sum.lost.push(...h.lost);
      sum.blocked.push(...h.blocked);
      sum.lostOff += h.lostOff;
      sum.blockedOff += h.blockedOff;
    }
    return sum;
  }

  /** Remembers why a faster route is left out. */
  because(blocked: string[], poses: string[]) {
    for (const why of blocked) {
      const labels = this.reasons.get(why) ?? new Set();
      for (const p of poses) labels.add(p);
      this.reasons.set(why, labels);
    }
  }

  /** The reasons as sentences. */
  why(): string[] {
    return [...this.reasons].slice(0, 3).map(([why, poses]) => `${why}${poses.size ? `, so ${listText([...poses].map((p) => `“${p}”`))} stayed in place` : ' with a faster route'}.`);
  }
}
