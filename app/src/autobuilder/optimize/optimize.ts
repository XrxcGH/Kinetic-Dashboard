// The path optimizer: the shortest route time by the planner's own clock, without breaking a rule of the drawn route.
//
// First each path alone, from several starts.  Then, for each pose that may move, the pose together with the paths that
// meet there, a few rounds.  Every candidate is the rounded path that would be saved, timed by the planner; one that
// breaks a rule costs more than it could win and is never kept.  The budget is counted in tries, so the same input gives
// the same route on every computer; only a very slow one stops by the clock, and then a note says so.
import type { KAuto, KPath, KProject } from '@shared/protocol';
import { own } from '../../lib/own.ts';
import { pathNamesOf } from '../commandTree.ts';
import { isSampledPath } from '../modelParse.ts';
import { tryGenerateTrajectory } from '../math/trajectory.ts';
import { baseline, collidesLonger, excess, makeChecker, measure, type Baseline, type Checker } from './check.ts';
import { clearanceNotes } from './clearance.ts';
import { applyMoves, isStill, moveInFrame, movedPose, moveOf, poseMove, type PoseMove } from './moves.ts';
import { planPath, type Move, type PathPlan, type Var } from './params.ts';
import { drivingRank, poseGroupInfos, type PoseGroupInfo } from './poses.ts';
import { markerNotes, startNotes, whatChanged } from './report.ts';
import { evolve, gauss, seeded, type Rng } from './search.ts';
import { newRuleNotes, startGuards, timelineOf, type StartExcess } from './startRules.ts';
import { EXTRA_ROOM_IN, MAX_EXTRA_ROOM_IN, type OptimizeProgress, type OptimizeRequest, type OptimizeResult } from './types.ts';

/** A result is offered from this gain on (s). */
export const MIN_GAIN_S = 0.02;
/** One path of an auto changes, or a pose moves, only for this much (s). */
const MIN_PART_S = 0.005;
/**
 * What a broken rule costs the search (s): a small step, then steeper than any gain.  A high step would make the search
 * settle wherever it first meets a limit.  Whatever it costs, a candidate that breaks a rule is never kept.
 */
const BROKEN_S = 0.02;
const BROKEN_SLOPE = 4;
/** Of this many tries, one in ten must break no rule; the price of a broken one doubles until it is so. */
const PRICE_TRIES = 60;
const PRICE_MAX = 64;
/** The budget in timed paths, and how far the clock may go over it on a slow computer. */
const TRIES_PER_MS = 3;
const CLOCK_FACTOR = 2;
/** Further starts of one path; four in a row without a gain end the search. */
const MORE_STARTS = 12;
const MAX_IDLE = 4;
const TRIES_PER_VAR = 70;
const POSE_ROUNDS = 3;

export interface OptimizeHooks {
  onProgress?(p: OptimizeProgress): void;
  /** True ends the search with the best so far. */
  stop?(): boolean;
  /** Ends the search after this many timed paths, whatever the budget and the clock (tests). */
  maxEvals?: number;
  /** Other random numbers and more starts than usual, to see how good the usual search is. */
  seed?: number;
  starts?: number;
}

export function emptyResult(status: OptimizeResult['status'], message: string): OptimizeResult {
  return { status, message, paths: [], project: null, autos: {}, autoTimes: [], poses: [], notes: [] };
}
const NONE = 'No faster route was found.';

/** One path in the search. */
interface Item {
  name: string;
  base: Baseline;
  /** How often the target drives it; 0 = it only moves along with a pose. */
  uses: number;
  /** Another plan when corners could be smoothed. */
  plans: PathPlan[];
  plan: PathPlan;
  /** The best so far: null = as drawn (apart from moved poses). */
  x: number[] | null;
  path: KPath;
  timeS: number;
  /** Poses that may move, and the waypoint they move. */
  poses: { pose: PoseMove; index: number }[];
}

type Poses = Map<PoseMove, number[]>;

interface Control {
  evals: number;
  seed: number;
  starts: number;
  over(): boolean;
  /** Share of the budget used, 0 to 1. */
  used(): number;
}

export function optimize(req: OptimizeRequest, hooks: OptimizeHooks = {}): OptimizeResult {
  try {
    const run = search(req, hooks);
    for (;;) {
      const r = run.next();
      if (r.done) return r.value;
      hooks.onProgress?.(r.value);
    }
  } catch (e) {
    return emptyResult('error', failed(e));
  }
}

/** optimize() that lets messages in (Stop, a click) between slices of the search. */
export async function optimizeInSlices(req: OptimizeRequest, hooks: OptimizeHooks & { sliceMs?: number } = {}): Promise<OptimizeResult> {
  try {
    const run = search(req, hooks);
    let told = -Infinity;
    for (;;) {
      const until = performance.now() + (hooks.sliceMs ?? 25);
      do {
        const r = run.next();
        if (r.done) return r.value;
        if (performance.now() - told > 100) {
          told = performance.now();
          hooks.onProgress?.(r.value);
        }
      } while (performance.now() < until);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } catch (e) {
    return emptyResult('error', failed(e));
  }
}
const failed = (e: unknown) => `The search stopped because of an error: ${e instanceof Error ? e.message : String(e)}`;

function* search(req: OptimizeRequest, hooks: OptimizeHooks): Generator<OptimizeProgress, OptimizeResult> {
  const { project, paths, autos, options, target } = req;
  const started = performance.now();
  const budgetMs = Number.isFinite(req.budgetMs) && req.budgetMs > 0 ? req.budgetMs : 5000;
  const maxEvals = hooks.maxEvals ?? budgetMs * TRIES_PER_MS;
  const clock = () => (hooks.maxEvals === undefined ? (performance.now() - started) / (budgetMs * CLOCK_FACTOR) : 0);
  let late = false;
  const ctl: Control = {
    evals: 0,
    seed: hooks.seed ?? 1,
    starts: hooks.starts ?? MORE_STARTS,
    over: () => (late ||= clock() >= 1) || ctl.used() >= 1 || !!hooks.stop?.(),
    used: () => ctl.evals / maxEvals,
  };

  const auto = target.kind === 'auto' ? own(autos, target.name) : null;
  if (target.kind === 'auto' && !auto) return emptyResult('error', `“${target.name}” does not exist.`);
  const names = auto ? [...new Set(pathNamesOf(auto))] : [target.name];
  const room = Number.isFinite(options.extraRoomIn) ? Math.min(MAX_EXTRA_ROOM_IN, Math.max(0, options.extraRoomIn)) : EXTRA_ROOM_IN;
  const checker = makeChecker(project, options.heldStretches, room);
  const notes: string[] = [];
  const items = new Map<string, Item>();
  const why: string[] = [];
  for (const name of names) {
    const path = own(paths, name)!;
    const error = !path ? `“${name}” does not exist.` : isSampledPath(path) ? `“${name}” is an imported path, which stays as it is. Make it editable first.` : undefined;
    const base = error === undefined ? baseline(path, checker) : null;
    if (!base) {
      why.push(error ?? `“${name}” cannot be driven: ${tryGenerateTrajectory(path, project).error ?? 'its time is not a number'}.`);
      continue;
    }
    const plans = [planPath(name, path, project, options)];
    if (options.curves && base.turns.some((t, j) => t > 2 && t <= 90 && !path.waypoints[j].locked)) plans.push(planPath(name, path, project, options, true));
    items.set(name, { name, base, uses: auto ? pathNamesOf(auto).filter((n) => n === name).length : 1, plans, plan: plans[0], x: null, path, timeS: base.m.timeS, poses: [] });
  }
  if (!items.size) return emptyResult('error', why[0] ?? `“${target.name}” drives no path.`);
  notes.push(...why);

  const moves = movablePoses(req, items, checker, notes);
  const guards = startGuards(moves, req.season ?? null, project, paths, autos);
  const targets = [...items.values()].filter((i) => i.uses > 0);
  if (!moves.length && targets.every((i) => i.plan.vars.length === 0)) {
    return { ...emptyResult('none', 'Nothing on this route may change: it is locked, held by a zone or a running command, or not chosen under “What may change”.'), notes };
  }

  const total = () => targets.reduce((s, i) => s + i.uses * i.timeS, 0);
  const before = total();
  let shown = 0;
  const progress = (): OptimizeProgress => {
    shown = Math.max(shown, Math.min(1, Math.max(ctl.used(), clock(), done / parts)));
    return { fraction: shown, before, best: Math.min(before, total()) };
  };
  const parts = targets.length + moves.length * 2;
  let done = 0;
  const poses: Poses = new Map(moves.map((m) => [m, m.vars.map((v) => v.start)]));
  yield progress();

  for (const item of targets) {
    const block = new Block([item], [], poses, checker, ctl, guards);
    yield* searchPath(block, item, ctl, ctl.used() + (1 - ctl.used()) / (parts - done), progress);
    done++;
    // not worth a change to the file
    if (item.base.m.timeS - item.timeS < MIN_PART_S) Object.assign(item, { x: null, path: item.base.path, timeS: item.base.m.timeS });
  }

  const plain = new Map([...items].map(([k, i]) => [k, { ...i }]));
  for (let round = 0; round < POSE_ROUNDS && moves.length && !ctl.over(); round++) {
    const was = total();
    for (const [i, pose] of moves.entries()) {
      const blocksLeft = moves.length * Math.max(1, 2 - round) - i;
      const block = new Block([...items.values()].filter((it) => it.poses.some((p) => p.pose === pose)), [pose], poses, checker, ctl, guards);
      yield* searchPose(block, ctl, round, ctl.used() + (1 - ctl.used()) / Math.max(1, blocksLeft), progress);
      done = Math.min(parts, done + 1);
    }
    if (was - total() < 0.002) break;
  }

  if (late) notes.push('The search ran out of time on this computer, so another run may find a slightly different route.');
  const groups = moves.map((m) => ({ group: m.group, move: moveOf(m, poses.get(m)!, 0) })).filter((g) => !isStill(g.move));
  const full = groups.length ? finish(req, items, groups, notes) : null;
  return full ?? finish(req, plain, [], notes) ?? { ...emptyResult('none', NONE), notes };
}

/** The allowed poses that touch the target; the other paths that meet there join `items`. */
function movablePoses(req: OptimizeRequest, items: Map<string, Item>, checker: Checker, notes: string[]): PoseMove[] {
  const { project, paths } = req;
  if (!req.poses.length) return [];
  const out: PoseMove[] = [];
  const targets = new Set(items.keys());
  for (const group of poseGroupInfos(req)) {
    const allowance = req.poses.find((p) => p.poseId === group.id);
    if (!allowance || !group.paths.some((n) => targets.has(n))) continue;
    const pose = poseMove(group, allowance);
    if (!pose) continue;
    const others = group.paths.filter((n) => !items.has(n)).map((n) => ({ n, base: isSampledPath(paths[n]) ? null : baseline(paths[n], checker) }));
    const broken = others.find((o) => !o.base);
    const reason = group.fixedReason ?? (broken ? `“${broken.n}” cannot be driven` : null);
    if (reason) {
      notes.push(`“${group.label}” stayed in place. ${reason}.`);
      continue;
    }
    const still = { ...req.options, curves: false, waypoints: false, turnTiming: false };
    for (const { n, base } of others) {
      const plan = planPath(n, paths[n], project, still);
      items.set(n, { name: n, base: base!, uses: 0, plans: [plan], plan, x: null, path: paths[n], timeS: base!.m.timeS, poses: [] });
    }
    for (const m of group.members) {
      const n = paths[m.path].waypoints.length;
      items.get(m.path)!.poses.push({ pose, index: m.end === 'start' ? 0 : m.end === 'end' ? n - 1 : m.end });
    }
    out.push(pose);
  }
  return out;
}

/** Paths, and at most one pose, that change together. */
class Block {
  /** Drawn or found so far, the number a candidate has to beat. */
  best: number;
  items: Item[];
  moving: PoseMove[];
  private price = 1;
  private tries = 0;
  private sound = 0;
  private poses: Poses;
  private checker: Checker;
  private ctl: Control;
  private guards: Map<PoseMove, StartExcess>;

  constructor(items: Item[], moving: PoseMove[], poses: Poses, checker: Checker, ctl: Control, guards: Map<PoseMove, StartExcess>) {
    this.items = items;
    this.moving = moving;
    this.poses = poses;
    this.checker = checker;
    this.ctl = ctl;
    this.guards = guards;
    this.best = items.reduce((s, i) => s + this.share(i, i.timeS), 0);
  }

  /** A path of the target counts each time it is driven; another one only when it gets slower. */
  private share(i: Item, timeS: number): number {
    return i.uses ? i.uses * timeS : Math.max(0, timeS - i.base.m.timeS);
  }

  vars(): Var[] {
    return [...this.moving.flatMap((p) => p.vars), ...this.items.flatMap((i) => i.plan.vars)];
  }

  /** The best so far as numbers. */
  now(): number[] {
    return [...this.moving.flatMap((p) => this.poses.get(p)!), ...this.items.flatMap((i) => i.x ?? i.plan.vars.map((v) => v.start))];
  }

  straight(): number[] {
    return [...this.moving.flatMap((p) => this.poses.get(p)!), ...this.items.flatMap((i) => i.plan.straight)];
  }

  /** Time (s) plus what broken rules cost.  Keeps the candidate when it is the best that breaks none. */
  cost(x: ArrayLike<number>): number {
    this.ctl.evals += this.items.length;
    const { project } = this.checker;
    let at = 0;
    let broken = 0;
    const moved = new Map<PoseMove, Move>();
    for (const p of this.moving) {
      const m = moveOf(p, x, at);
      moved.set(p, m);
      const off = isStill(m) ? 0 : (this.guards.get(p)?.(m) ?? 0);
      if (off > 0) broken += BROKEN_S + BROKEN_SLOPE * 0.05 * off;
      at += p.vars.length;
    }
    let sum = 0;
    const made: { item: Item; x: number[] | null; path: KPath; m: NonNullable<ReturnType<typeof measure>> }[] = [];
    for (const item of this.items) {
      const moves = new Map<number, Move>();
      for (const { pose, index } of item.poses) {
        const m = moved.get(pose) ?? moveOf(pose, this.poses.get(pose)!, 0);
        if (!isStill(m)) moves.set(index, moveInFrame(m, item.base.path.frame, project));
      }
      const n = item.plan.vars.length;
      const path = item.plan.build(x, at, moves);
      const m = measure(path, this.checker);
      if (!m) return 1000;
      sum += this.share(item, m.timeS);
      const e = excess(item.base, path, m, this.checker);
      if (e > 0) broken += BROKEN_S + BROKEN_SLOPE * e;
      made.push({ item, x: Array.from({ length: n }, (_, i) => x[at + i]), path, m });
      at += n;
    }
    if (!broken) this.sound++;
    if (++this.tries === PRICE_TRIES) {
      if (this.sound < PRICE_TRIES / 10) this.price = Math.min(PRICE_MAX, this.price * 2);
      else if (this.sound > PRICE_TRIES / 2) this.price = Math.max(1, this.price / 2);
      this.tries = this.sound = 0;
    }
    if (broken) return sum + broken * this.price;
    if (sum < this.best - 1e-6) {
      if (made.some((c) => collidesLonger(c.item.base, c.path, c.m, this.checker))) return sum + BROKEN_S;
      this.best = sum;
      for (const c of made) Object.assign(c.item, { x: c.x, path: c.path, timeS: c.m.timeS });
      at = 0;
      for (const p of this.moving) {
        this.poses.set(p, Array.from({ length: p.vars.length }, (_, i) => x[at + i]));
        at += p.vars.length;
      }
    }
    return sum;
  }

  *evolve(from: number[], sigma: number, maxEvals: number, rng: Rng, until: number, progress: () => OptimizeProgress): Generator<OptimizeProgress> {
    this.price = 1;
    this.tries = this.sound = 0;
    for (const _ of evolve(this.vars(), from, (x) => this.cost(x), rng, { sigma, maxEvals, tol: 5e-4 })) {
      yield progress();
      if (this.ctl.over() || this.ctl.used() >= until) return;
    }
  }
}

function* searchPath(block: Block, item: Item, ctl: Control, until: number, progress: () => OptimizeProgress): Generator<OptimizeProgress> {
  if (!item.plan.vars.length) return;
  const rng = seeded(ctl.seed);
  let idle = 0;
  let bestPlan = item.plan;
  // both versions of the corners from the drawn, the straightened, and the most direct route; then the better one goes on
  const first = [
    ...item.plans.map((plan) => ({ plan, from: plan.vars.map((v) => v.start), sigma: 0.5 })),
    ...item.plans.map((plan) => ({ plan, from: plan.straight, sigma: 1 })),
    ...item.plans.filter((plan) => plan.direct !== plan.straight).map((plan) => ({ plan, from: plan.direct, sigma: 1 })),
  ];
  for (let s = 0; s < first.length + ctl.starts && (idle < MAX_IDLE || ctl.starts > MORE_STARTS) && !ctl.over() && ctl.used() < until; s++) {
    const was = block.best;
    const { plan, from, sigma } = first[s] ?? next(s - first.length);
    item.plan = plan;
    yield* block.evolve(from, sigma, 200 + TRIES_PER_VAR * plan.vars.length, rng, until, progress);
    if (block.best < was) bestPlan = plan;
    idle = s >= first.length && was - block.best < 0.002 ? idle + 1 : 0;
  }

  /** In turn: near the best, and from somewhere else. */
  function next(k: number): (typeof first)[number] {
    const plan = bestPlan;
    if (k % 2 === 0 && item.x) return { plan, from: item.x, sigma: 0.3 };
    const from = k % 4 === 1 ? plan.direct : plan.straight;
    return { plan, from: from.map((v, i) => v + gauss(rng) * 1.5 * plan.vars[i].step), sigma: 1 };
  }
  item.plan = bestPlan;
  if (item.x && !ctl.over()) yield* block.evolve(item.x, 0.1, 100 + 60 * item.plan.vars.length, rng, until, progress);
}

function* searchPose(block: Block, ctl: Control, round: number, until: number, progress: () => OptimizeProgress): Generator<OptimizeProgress> {
  const rng = seeded(ctl.seed + 7 + round);
  const n = block.vars().length;
  const starts = round === 0 ? [block.now(), block.straight(), block.now()] : [block.now()];
  for (const [s, from] of starts.entries()) {
    if (ctl.over() || ctl.used() >= until) return;
    yield* block.evolve(s === 1 ? from : block.now(), round === 0 && s < 2 ? 0.6 : 0.2, 200 + 120 * n, rng, until, progress);
  }
}

/** The result for the found paths, checked as a whole; null when it is not worth it, or an auto would lose by it. */
function finish(req: OptimizeRequest, items: Map<string, Item>, groups: { group: PoseGroupInfo; move: Move }[], extra: string[]): OptimizeResult | null {
  const { project, paths, autos, target } = req;
  const changed = [...items.values()].filter((i) => i.path !== i.base.path && (i.poses.length > 0 || i.base.m.timeS - i.timeS >= MIN_PART_S));
  const gain = changed.reduce((s, i) => s + (i.uses ? i.uses * (i.base.m.timeS - i.timeS) : Math.min(0, i.base.m.timeS - i.timeS)), 0);
  if (!changed.length || gain < MIN_GAIN_S) return null;

  const after: Record<string, KPath> = { ...paths };
  for (const i of changed) after[i.name] = i.path;
  const applied = applyMoves(groups, project, autos);
  const newProject = applied.project ?? project;
  const names = new Set(changed.map((i) => i.name));
  const autoTimes: OptimizeResult['autoTimes'] = [];
  const ruleNotes: string[] = [];
  for (const [name, auto] of Object.entries(autos)) {
    const now = own(applied.autos, name) ?? auto;
    if (now === auto && !pathNamesOf(auto).some((n) => names.has(n)) && !groups.some((g) => g.group.autos.includes(name))) continue;
    const a = timelineOf(auto, paths, project);
    const b = timelineOf(now, after, newProject);
    ruleNotes.push(...newRuleNotes(name, { auto, paths, project }, { auto: now, paths: after, project: newProject }, req.season ?? null));
    const mine = target.kind === 'auto' && target.name === name;
    if (mine ? a.totalS - b.totalS < MIN_GAIN_S : groups.length > 0 && b.totalS > a.totalS + MIN_GAIN_S) return null;
    // a pathfind step that worked before must still find its way
    if (b.issues.length > a.issues.length) return null;
    autoTimes.push({ name, before: a.totalS, after: b.totalS });
  }
  const first = (n: string) => (n === target.name ? 0 : 1);
  autoTimes.sort((a, b) => first(a.name) - first(b.name));
  changed.sort((a, b) => Number(b.uses > 0) - Number(a.uses > 0));

  const order = target.kind === 'auto' ? pathNamesOf(autos[target.name]) : [target.name];
  groups.sort((a, b) => drivingRank(a.group, order) - drivingRank(b.group, order));

  const notes = [...ruleNotes, ...extra, ...startNotes(groups, autos, project)];
  for (const i of changed) notes.push(...markerNotes(i.name, i.base.m.traj, tryGenerateTrajectory(i.path, newProject).traj!));
  notes.push(...clearanceNotes(changed.map((i) => ({ name: i.name, was: i.base.path, now: i.path })), project));
  return {
    status: 'faster',
    message: '',
    paths: changed.map((i) => ({ name: i.name, before: i.base.m.timeS, after: i.timeS, path: i.path, what: whatChanged(i.base.path, i.path, project) })),
    project: applied.project,
    autos: applied.autos,
    autoTimes,
    poses: groups.map(({ group, move }) => ({ id: group.id, label: group.label, from: group.at, to: movedPose(group.at, move) })),
    notes,
  };
}

