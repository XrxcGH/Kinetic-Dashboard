// Derived editor data: trajectories, auto timelines, and issues, memoized by object identity so canvas and panels
// can call these every render.
import { useMemo } from 'react';
import { AUTO_TOPICS, type AllianceColor, type KAuto, type KPath, type KProject } from '@shared/protocol';
import { own } from '../lib/own';
import { useRobot } from '../robot/store';
import { walkCommands } from './commandTree';
import { checkTrajectory, type CollisionIssue } from './math/collision';
import { flipPath, flipsFor } from './math/frames';
import { lintJoins, type JoinIssue } from './math/joinLint';
import { wheelOverload, type WheelLoad } from './math/wheelLoad';
import { buildTimeline, pathNamesOf, validateCommandTree, type AutoTimeline, type CommandIssue } from './math/timeline';
import { tryGenerateTrajectory, type TrajectoryResult } from './math/trajectory';
import { shownState, useOptimizer } from './optimize/ui/state';
import { allPaths, fileKey, useAutoBuilder } from './store';

export type { CollisionIssue } from './math/collision';
export type { JoinIssue } from './math/joinLint';
export type { AutoTimeline, CommandIssue } from './math/timeline';
export type { TrajectoryResult } from './math/trajectory';

// ---- memo helpers: WeakMap on the path/auto, then the project, then the alliance key

type Memo<V> = WeakMap<object, WeakMap<object, Map<string, V>>>;
function memo<V>(m: Memo<V>, a: object, b: object, k: string, make: () => V): V {
  let inner = m.get(a);
  if (!inner) m.set(a, (inner = new WeakMap()));
  let byKey = inner.get(b);
  if (!byKey) inner.set(b, (byKey = new Map()));
  const hit = byKey.get(k);
  if (hit !== undefined) return hit;
  const v = make();
  byKey.set(k, v);
  return v;
}

const trajMemo: Memo<TrajectoryResult> = new WeakMap();
const issueMemo: Memo<CollisionIssue[]> = new WeakMap();

export function pathTrajectory(path: KPath, project: KProject, alliance?: AllianceColor | null): TrajectoryResult {
  const flip = flipsFor(project, alliance ?? null);
  return memo(trajMemo, path, project, flip ? 'flip' : 'drawn', () => tryGenerateTrajectory(flip ? flipPath(path, project) : path, project));
}

/** Collisions of a path for the drawn alliance, and for the other one when the project flips. */
export function pathIssues(path: KPath, project: KProject): CollisionIssue[] {
  return memo(issueMemo, path, project, 'both', () => {
    const drawn = project.defaultAlliance;
    const other: AllianceColor = drawn === 'red' ? 'blue' : 'red';
    const out: CollisionIssue[] = [];
    const a = pathTrajectory(path, project, drawn);
    if (a.traj) out.push(...checkTrajectory(a.traj, path.name, project, drawn));
    if (project.allianceFlip !== 'none') {
      const b = pathTrajectory(path, project, other);
      if (b.traj) out.push(...checkTrajectory(b.traj, path.name, project, other));
    }
    return out;
  });
}

const joinMemo: Memo<JoinIssue[]> = new WeakMap();

/** Smooth joins of a path where the sideways acceleration jumps (the join lint), on the drawn alliance's trajectory. */
export function pathJoinIssues(path: KPath, project: KProject): JoinIssue[] {
  return memo(joinMemo, path, project, 'drawn', () => {
    const res = pathTrajectory(path, project, null);
    return res.traj ? lintJoins(res.traj, project) : [];
  });
}

const wheelMemo: Memo<WheelLoad | null> = new WeakMap();

/** The moment a mecanum path asks the most of its wheels, when that is more than they can do. */
export function pathWheelOverload(path: KPath, project: KProject): WheelLoad | null {
  return memo(wheelMemo, path, project, 'drawn', () => {
    const res = pathTrajectory(path, project, null);
    return res.traj ? wheelOverload(res.traj, project) : null;
  });
}

const timelineMemo = new WeakMap<object, WeakMap<object, Map<string, { paths: Record<string, KPath>; tl: AutoTimeline }>>>();

export function autoTimeline(auto: KAuto, paths: Record<string, KPath>, project: KProject, alliance?: AllianceColor | null): AutoTimeline {
  const key = flipsFor(project, alliance ?? null) ? 'flip' : 'drawn';
  const names = pathNamesOf(auto);
  const cached = memo(timelineMemo, auto, project, key, () => ({ paths, tl: build() }));
  // Reuse only while every referenced path is the same object.
  if (names.every((n) => own(cached.paths, n) === own(paths, n))) return cached.tl;
  const fresh = { paths, tl: build() };
  timelineMemo.get(auto)?.get(project)?.set(key, fresh);
  return fresh.tl;

  function build(): AutoTimeline {
    const trajectory = (n: string) => {
      const p = own(paths, n);
      return p ? pathTrajectory(p, project, alliance).traj : null;
    };
    return buildTimeline(auto, trajectory, project, alliance);
  }
}

export function autoIssues(auto: KAuto, paths: Record<string, KPath>, project: KProject, knownNamed: Set<string> | null): { collisions: CollisionIssue[]; commands: CommandIssue[] } {
  const collisions: CollisionIssue[] = [];
  const seen = new Set<string>();
  for (const n of pathNamesOf(auto)) {
    const p = own(paths, n);
    if (seen.has(n) || !p) continue;
    seen.add(n);
    collisions.push(...pathIssues(p, project));
  }
  return { collisions, commands: validateCommandTree(auto.command, new Set(Object.keys(paths)), knownNamed, new Set(Object.keys(project.linkedWaypoints ?? {}))) };
}

// ---- hooks (while the optimizer's result waits for an answer, they give the new route, as the field does)

export function usePathTrajectory(name: string | null): TrajectoryResult | null {
  useOptimizer((o) => o.result);
  const path = useAutoBuilder((s) => (name ? (shownState(s).files[fileKey('path', name)]?.doc as KPath | undefined) : undefined));
  const project = useAutoBuilder((s) => shownState(s).project);
  const alliance = useAutoBuilder((s) => s.view.alliance);
  return useMemo(() => (path ? pathTrajectory(path, project, alliance) : null), [path, project, alliance]);
}

export function useAutoTimeline(name: string | null): AutoTimeline | null {
  useOptimizer((o) => o.result);
  const auto = useAutoBuilder((s) => (name ? (shownState(s).files[fileKey('auto', name)]?.doc as KAuto | undefined) : undefined));
  const files = useAutoBuilder((s) => shownState(s).files);
  const project = useAutoBuilder((s) => shownState(s).project);
  const alliance = useAutoBuilder((s) => s.view.alliance);
  return useMemo(() => (auto ? autoTimeline(auto, allPaths({ files } as never), project, alliance) : null), [auto, files, project, alliance]);
}

/** The strings of the robot's command list (topic Kinetic/Auto/Commands, a string array); null when it is not a list. */
export function robotCommandList(v: unknown): string[] | null {
  return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : null;
}

/** Badge text for each AUTO_COMMAND_SOURCES_TOPIC value; kinetic gets no badge, an unknown value shows as is. */
const COMMAND_SOURCE_LABELS: ReadonlyMap<string, string> = new Map([
  ['ftclib', 'FTCLib'],
  ['solverslib', 'SolversLib'],
  ['ivy', 'Ivy'],
  ['nextftc1', 'NextFTC 1'],
]);

/**
 * The library badge of each robot command that does not come from Kinetic: `commands` is topic Kinetic/Auto/Commands
 * and `sources` the parallel topic Kinetic/Auto/CommandSources (same order).  A name whose source is missing (no
 * topic, a short array, or not a string), empty, or kinetic has no entry.  Pure.
 */
export function robotCommandSources(commands: unknown, sources: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!Array.isArray(commands) || !Array.isArray(sources)) return out;
  const n = Math.min(commands.length, sources.length);
  for (let i = 0; i < n; i++) {
    const name = commands[i];
    const src = sources[i];
    if (typeof name !== 'string' || !name || typeof src !== 'string') continue;
    const value = src.trim();
    if (!value || value === 'kinetic') continue;
    out.set(name, COMMAND_SOURCE_LABELS.get(value) ?? value);
  }
  return out;
}

/** Names the robot registered (topic Kinetic/Auto/Commands, a string array), [] when not published. */
export function useRobotCommandNames(): string[] {
  const v = useRobot((s) => s.values[AUTO_TOPICS.commands]);
  return useMemo(() => (robotCommandList(v) ?? []).filter((x) => x.length > 0), [v]);
}

/** Named-command names known to the editor (robot topic, markers, autos, project hints). */
export function useKnownCommandNames(): string[] {
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const robotNames = useRobotCommandNames();
  return useMemo(() => {
    const names = new Set<string>(Object.keys(project.namedCommands ?? {}));
    for (const n of robotNames) names.add(n);
    for (const e of Object.values(files)) {
      if (e.kind === 'path') for (const m of (e.doc as KPath).eventMarkers) if (!m.command && m.name) names.add(m.name);
      if (e.kind === 'auto')
        walkCommands((e.doc as KAuto).command, (n) => {
          if (n.type === 'named' && n.name) names.add(n.name);
        });
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [files, project, robotNames]);
}
