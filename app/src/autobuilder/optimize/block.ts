// What the searches share: the paths and the poses that change together, what a candidate costs, and the best one so far.
import type { KPath } from '@shared/protocol';
import type { Affected } from './affected.ts';
import type { Beside } from './beside.ts';
import { collidesLonger, excess, measure, type Baseline, type Checker } from './check.ts';
import type { Keep } from './commandRuns.ts';
import { isStill, moveInFrame, moveOf, type PoseMove } from './moves.ts';
import type { Move, PathPlan, Var } from './params.ts';
import { evolve, type Rng } from './search.ts';
import type { StartExcess } from './startRules.ts';
import type { OptimizeProgress } from './types.ts';

/**
 * What a broken rule costs the search (s): a small step, then steeper than any gain.  A high step would make the search
 * settle wherever it first meets a limit.  Whatever it costs, a candidate that breaks a rule is never kept.
 */
const BROKEN_S = 0.02;
const BROKEN_SLOPE = 4;
/** Of this many tries, one in ten must break no rule; the price of a broken one doubles until it is so. */
const PRICE_TRIES = 60;
const PRICE_MAX = 64;

/** A result is offered from this gain on (s). */
export const MIN_GAIN_S = 0.02;

/** One path in the search. */
export interface Item {
  name: string;
  base: Baseline;
  /** How often the target drives it; 0 = it only moves along with a pose. */
  uses: number;
  beside: Beside[];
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

export type Poses = Map<PoseMove, number[]>;

export interface Control {
  evals: number;
  seed: number;
  starts: number;
  over(): boolean;
  /** Share of the budget used, 0 to 1. */
  used(): number;
}

/** The autos that a candidate changes: what it takes from them, and the paths that the search has found so far. */
export interface Autos {
  affected: Affected;
  /** Set while the search keeps every command and every point. */
  keep: Keep | null;
  now(name: string): KPath | undefined;
}

/** Paths, and at most one pose, that change together. */
export class Block {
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
  private autos: Autos;

  constructor(items: Item[], moving: PoseMove[], poses: Poses, checker: Checker, ctl: Control, guards: Map<PoseMove, StartExcess>, autos: Autos) {
    this.items = items;
    this.moving = moving;
    this.poses = poses;
    this.checker = checker;
    this.ctl = ctl;
    this.guards = guards;
    this.autos = autos;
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
    const { keep, affected, now } = this.autos;
    if (keep) {
      const short = keep.short(new Map(made.map((c) => [c.item.name, c.m.traj])), now);
      if (short > 0) {
        if (!broken && sum < this.best - MIN_GAIN_S) keep.hit = true;
        broken += BROKEN_S + BROKEN_SLOPE * short;
      }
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
      const moves = [...this.poses].map(([pose, v]) => ({ pose, move: moved.get(pose) ?? moveOf(pose, v, 0) }));
      const harm = affected.harm(new Map(made.map((c) => [c.item.name, { path: c.path, traj: c.m.traj }])), now, moves, (n) => (this.ctl.evals += n));
      const off = harm.blockedOff + (keep ? harm.lostOff : 0);
      if (off > 0) {
        if (sum < this.best - MIN_GAIN_S) {
          if (harm.blocked.length) affected.because(harm.blocked, this.moving.map((p) => p.group.label));
          else if (keep) keep.points = true;
        }
        return this.best + (BROKEN_S + BROKEN_SLOPE * off) * this.price;
      }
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

  /** `few`: a search over fewer numbers, and all the numbers that they stand for. */
  *evolve(from: number[], sigma: number, maxEvals: number, rng: Rng, until: number, progress: () => OptimizeProgress, few?: { vars: Var[]; all(x: ArrayLike<number>): number[] }): Generator<OptimizeProgress> {
    this.price = 1;
    this.tries = this.sound = 0;
    for (const _ of evolve(few?.vars ?? this.vars(), from, (x) => this.cost(few ? few.all(x) : x), rng, { sigma, maxEvals, tol: 5e-4 })) {
      yield progress();
      if (this.ctl.over() || this.ctl.used() >= until) return;
    }
  }
}
