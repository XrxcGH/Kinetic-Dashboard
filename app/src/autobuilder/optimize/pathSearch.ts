// The searches for one path on its own: over all its numbers at once, or, with many waypoints, a few at a time.
import type { KPoint } from '@shared/protocol';
import { CORNER_DEG } from '../math/trajectory.ts';
import type { Block, Control, Item } from './block.ts';
import { joinTurnDeg } from './held.ts';
import { planPath, type PathPlan, type Var } from './params.ts';
import { gauss, seeded } from './search.ts';
import type { OptimizeProgress, OptimizeRequest } from './types.ts';

/** Further starts of one path; four in a row without a gain end the search. */
export const MORE_STARTS = 12;
const MAX_IDLE = 4;
const TRIES_PER_VAR = 70;
/** From this many waypoints on, a search over all numbers at once needs more tries than there are. */
export const LONG_PATH = 6;
const WINDOW = 4;
const WINDOW_TRIES_PER_VAR = 45;
/** The places along the path where the first search bends it. */
const BENDS = 4;
const SMOOTH_TIMES = [0, 1, 2, 4, 8, 16, 32, 64, Infinity];

export function* searchPath(block: Block, item: Item, ctl: Control, until: number, progress: () => OptimizeProgress): Generator<OptimizeProgress> {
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

/** A corner that could be a smooth join (deg). */
export const isCorner = (turnDeg: number) => turnDeg > CORNER_DEG && turnDeg <= 90;

/**
 * A path with many waypoints.  First the whole route as one smooth curve that a few numbers bend, then a few neighbor
 * waypoints at a time, each time from the best route so far.
 */
export function* searchLongPath(block: Block, item: Item, req: OptimizeRequest, ctl: Control, until: number, progress: () => OptimizeProgress): Generator<OptimizeProgress> {
  const rng = seeded(ctl.seed);
  const n = item.base.path.waypoints.length;
  const over = () => ctl.over() || ctl.used() >= until;
  /** The best route so far as the start of a new plan. */
  const planNow = (smoothed?: (j: number) => boolean) => planPath(item.name, item.path, req.project, req.options, item.beside, smoothed);

  function* improve(first: number, spread: number): Generator<OptimizeProgress> {
    const inside = (at: number) => at >= first && at < first + WINDOW;
    const corner = req.options.curves && item.path.waypoints.some((w, j) => inside(j) && j > 0 && j < n - 1 && !w.locked && isCorner(joinTurnDeg(item.path, j)));
    // as it is, straightened, and with its corners smoothed
    for (const kind of corner ? (['now', 'straight', 'smooth'] as const) : (['now', 'straight'] as const)) {
      if (over()) return;
      const was = { x: item.x, plan: item.plan, best: block.best };
      const plan = planNow(kind === 'smooth' ? inside : undefined);
      const only = plan.vars.flatMap((v, i) => (inside(v.at!) ? [i] : []));
      if (!only.length) return;
      const all = kind === 'now' ? plan.vars.map((v) => v.start) : plan.through(plan.averaged(4, inside), inside);
      const from = only.map((i) => all[i] + (spread && gauss(rng) * spread * plan.vars[i].step));
      Object.assign(item, { plan, x: null });
      const few = {
        vars: only.map((i) => plan.vars[i]),
        all: (x: ArrayLike<number>) => {
          only.forEach((i, k) => (all[i] = x[k]));
          return all;
        },
      };
      yield* block.evolve(from, kind === 'now' ? 0.5 : 0.8, 60 + WINDOW_TRIES_PER_VAR * only.length, rng, until, progress, few);
      if (block.best >= was.best) Object.assign(item, { plan: was.plan, x: was.x });
    }
  }

  const bends = Array.from({ length: 2 * BENDS }, (): Var => ({ start: 0, step: 5, lo: -72, hi: 72 }));
  /** The smooth curve through `from`, bent at a few places. */
  function* bend(plan: PathPlan, from: KPoint[], sigma: number): Generator<OptimizeProgress> {
    const all = (z: ArrayLike<number>) =>
      plan.through(
        from.map((p, j) => {
          // between two places, a share of both
          const u = (j / (n - 1)) * (BENDS + 1) - 1;
          const k = Math.floor(u);
          const share = (i: number, axis: 0 | 1) => (i < 0 || i >= BENDS ? 0 : z[2 * i + axis]);
          const mix = (axis: 0 | 1) => share(k, axis) * (k + 1 - u) + share(k + 1, axis) * (u - k);
          return { x: p.x + mix(0), y: p.y + mix(1) };
        }),
      );
    if (!over()) yield* block.evolve(bends.map(() => 0), sigma, 500, rng, until, progress, { vars: bends, all });
  }

  const smooth = req.options.curves && req.options.waypoints;
  // the whole route smoother and smoother, then bent
  for (const plan of smooth ? item.plans : []) {
    const kept = { x: item.x, plan: item.plan, best: block.best };
    Object.assign(item, { plan, x: null });
    let start = plan.averaged(1);
    let least = Infinity;
    for (const times of SMOOTH_TIMES) {
      const at = plan.averaged(times);
      const cost = block.cost(plan.through(at));
      if (cost < least) [start, least] = [at, cost];
    }
    for (const from of [start, plan.averaged(Infinity)]) for (const sigma of [0.4, 1.5]) yield* bend(plan, from, sigma);
    if (block.best >= kept.best) Object.assign(item, { plan: kept.plan, x: kept.x });
  }
  for (let round = 0; !over(); round++) {
    const was = block.best;
    for (let first = round % 2; first < n - 1 && !over(); first += WINDOW / 2) yield* improve(first, 0);
    if (was - block.best < 0.01) break;
  }
  for (let idle = 0; idle < n && !over(); ) {
    const was = block.best;
    if (smooth) {
      const kept = { x: item.x, plan: item.plan };
      const plan = planNow(() => true);
      Object.assign(item, { plan, x: null });
      yield* bend(plan, plan.averaged(idle % 4), 0.4);
      if (block.best >= was) Object.assign(item, kept);
    }
    yield* improve(Math.floor(rng() * (n - WINDOW + 1)), 1);
    idle = was - block.best < 0.002 ? idle + 1 : 0;
  }
  if (!item.x || over()) return;
  const kept = { x: item.x, plan: item.plan, best: block.best };
  const plan = planNow();
  Object.assign(item, { plan, x: null });
  yield* block.evolve(plan.vars.map((v) => v.start), 0.1, 100 + 60 * plan.vars.length, rng, until, progress);
  if (block.best >= kept.best) Object.assign(item, { plan: kept.plan, x: kept.x });
}
