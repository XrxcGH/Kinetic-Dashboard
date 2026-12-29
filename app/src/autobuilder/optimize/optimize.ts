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
import { besidePaths, type Beside } from './beside.ts';
import { Block, type Control, type Item, type Poses } from './block.ts';
import { baseline, makeChecker, type Checker } from './check.ts';
import { clearanceNotes } from './clearance.ts';
import { applyMoves, isStill, movedPose, moveOf, poseMove, type PoseMove } from './moves.ts';
import { planPath, type Move } from './params.ts';
import { LONG_PATH, MORE_STARTS, isCorner, searchLongPath, searchPath } from './pathSearch.ts';
import { drivingRank, poseGroupInfos, type PoseGroupInfo } from './poses.ts';
import { besideNotes, markerNotes, startNotes, whatChanged } from './report.ts';
import { seeded } from './search.ts';
import { newRuleNotes, startGuards, timelineOf } from './startRules.ts';
import { EXTRA_ROOM_IN, MAX_EXTRA_ROOM_IN, type OptimizeProgress, type OptimizeRequest, type OptimizeResult } from './types.ts';

/** A result is offered from this gain on (s). */
export const MIN_GAIN_S = 0.02;
/** One path of an auto changes, or a pose moves, only for this much (s). */
const MIN_PART_S = 0.005;
/** The budget in timed paths, and how far the clock may go over it on a slow computer. */
const TRIES_PER_MS = 3;
const CLOCK_FACTOR = 2;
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
  const beside = besidePaths(project, paths, autos);
  const notes: string[] = [];
  const items = new Map<string, Item>();
  const why: string[] = [];
  for (const name of names) {
    const path = own(paths, name)!;
    const error = !path ? `“${name}” does not exist.` : isSampledPath(path) ? `“${name}” is an imported path, which stays as it is. Make it editable first.` : undefined;
    const runs = beside.get(name) ?? [];
    const base = error === undefined ? baseline(path, checker, runs) : null;
    if (!base) {
      why.push(error ?? `“${name}” cannot be driven: ${tryGenerateTrajectory(path, project).error ?? 'its time is not a number'}.`);
      continue;
    }
    const plans = [planPath(name, path, project, options, runs)];
    if (options.curves && base.turns.some((t, j) => isCorner(t) && !path.waypoints[j].locked)) plans.push(planPath(name, path, project, options, runs, () => true));
    items.set(name, { name, base, beside: runs, uses: auto ? pathNamesOf(auto).filter((n) => n === name).length : 1, plans, plan: plans[0], x: null, path, timeS: base.m.timeS, poses: [] });
  }
  if (!items.size) return emptyResult('error', why[0] ?? `“${target.name}” drives no path.`);
  notes.push(...why);
  if (!options.heldStretches) for (const i of items.values()) notes.push(...besideNotes(i.name, i.beside));

  const moves = movablePoses(req, items, checker, notes, beside);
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
    const until = ctl.used() + (1 - ctl.used()) / (parts - done);
    if (item.base.path.waypoints.length >= LONG_PATH) yield* searchLongPath(block, item, req, ctl, until, progress);
    else yield* searchPath(block, item, ctl, until, progress);
    done++;
    // not worth a change to the file
    if (item.base.m.timeS - item.timeS < MIN_PART_S) Object.assign(item, { x: null, path: item.base.path, timeS: item.base.m.timeS, plan: item.plans[0] });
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
function movablePoses(req: OptimizeRequest, items: Map<string, Item>, checker: Checker, notes: string[], beside: Map<string, Beside[]>): PoseMove[] {
  const { project, paths } = req;
  if (!req.poses.length) return [];
  const out: PoseMove[] = [];
  const targets = new Set(items.keys());
  for (const group of poseGroupInfos(req)) {
    const allowance = req.poses.find((p) => p.poseId === group.id);
    if (!allowance || !group.paths.some((n) => targets.has(n))) continue;
    const pose = poseMove(group, allowance);
    if (!pose) continue;
    const others = group.paths.filter((n) => !items.has(n)).map((n) => ({ n, base: isSampledPath(paths[n]) ? null : baseline(paths[n], checker, beside.get(n)) }));
    const broken = others.find((o) => !o.base);
    const reason = group.fixedReason ?? (broken ? `“${broken.n}” cannot be driven` : null);
    if (reason) {
      notes.push(`“${group.label}” stayed in place. ${reason}.`);
      continue;
    }
    const still = { ...req.options, curves: false, waypoints: false, turnTiming: false };
    for (const { n, base } of others) {
      const runs = beside.get(n) ?? [];
      const plan = planPath(n, paths[n], project, still, runs);
      items.set(n, { name: n, base: base!, beside: runs, uses: 0, plans: [plan], plan, x: null, path: paths[n], timeS: base!.m.timeS, poses: [] });
    }
    for (const m of group.members) {
      const n = paths[m.path].waypoints.length;
      items.get(m.path)!.poses.push({ pose, index: m.end === 'start' ? 0 : m.end === 'end' ? n - 1 : m.end });
    }
    out.push(pose);
  }
  return out;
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
  for (const i of changed) notes.push(...markerNotes(i.name, i.base.m.traj, tryGenerateTrajectory(i.path, newProject).traj!, project));
  if (req.options.heldStretches) for (const i of changed) notes.push(...besideNotes(i.name, i.beside, i.base.m.traj, tryGenerateTrajectory(i.path, newProject).traj!));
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

