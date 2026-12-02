// Derived editor data: trajectories, auto timelines, and issues, memoized by object identity so canvas and panels
// can call these every render.
import { useMemo } from 'react';
import { AUTO_TOPICS, type AllianceColor, type KAuto, type KPath, type KProject } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { walkCommands } from './commandTree';
import { checkTrajectory, type CollisionIssue } from './math/collision';
import { flipPath, flipsFor } from './math/frames';
import { buildTimeline, pathNamesOf, validateCommandTree, type AutoTimeline, type CommandIssue } from './math/timeline';
import { tryGenerateTrajectory, type TrajectoryResult } from './math/trajectory';
import { allPaths, fileKey, parseFileKey, useAutoBuilder, type FileKey } from './store';

export type { CollisionIssue } from './math/collision';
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

/** The path as driven by `alliance` (flipped when that alliance is not the drawn one). */
export function pathFor(path: KPath, project: KProject, alliance?: AllianceColor | null): KPath {
  return flipsFor(project, alliance ?? null) ? flipPath(path, project) : path;
}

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

const timelineMemo = new WeakMap<object, WeakMap<object, Map<string, { paths: Record<string, KPath>; tl: AutoTimeline }>>>();

export function autoTimeline(auto: KAuto, paths: Record<string, KPath>, project: KProject, alliance?: AllianceColor | null): AutoTimeline {
  const key = flipsFor(project, alliance ?? null) ? 'flip' : 'drawn';
  const names = pathNamesOf(auto);
  const cached = memo(timelineMemo, auto, project, key, () => ({ paths, tl: build() }));
  // Reuse only while every referenced path is the same object.
  if (names.every((n) => cached.paths[n] === paths[n])) return cached.tl;
  const fresh = { paths, tl: build() };
  timelineMemo.get(auto)?.get(project)?.set(key, fresh);
  return fresh.tl;

  function build(): AutoTimeline {
    return buildTimeline(auto, (n) => (paths[n] ? pathTrajectory(paths[n], project, alliance).traj : null), project, alliance);
  }
}

export function autoIssues(auto: KAuto, paths: Record<string, KPath>, project: KProject, knownNamed: Set<string> | null): { collisions: CollisionIssue[]; commands: CommandIssue[] } {
  const collisions: CollisionIssue[] = [];
  const seen = new Set<string>();
  for (const n of pathNamesOf(auto)) {
    if (seen.has(n) || !paths[n]) continue;
    seen.add(n);
    collisions.push(...pathIssues(paths[n], project));
  }
  return { collisions, commands: validateCommandTree(auto.command, new Set(Object.keys(paths)), knownNamed) };
}

// ---- hooks

export function usePathTrajectory(name: string | null): TrajectoryResult | null {
  const path = useAutoBuilder((s) => (name ? (s.files[fileKey('path', name)]?.doc as KPath | undefined) : undefined));
  const project = useAutoBuilder((s) => s.project);
  const alliance = useAutoBuilder((s) => s.view.alliance);
  return useMemo(() => (path ? pathTrajectory(path, project, alliance) : null), [path, project, alliance]);
}

export function useActiveTrajectory(): TrajectoryResult | null {
  const active = useAutoBuilder((s) => s.active);
  const name = active && parseFileKey(active).kind === 'path' ? parseFileKey(active).name : null;
  return usePathTrajectory(name);
}

export function useAutoTimeline(name: string | null): AutoTimeline | null {
  const auto = useAutoBuilder((s) => (name ? (s.files[fileKey('auto', name)]?.doc as KAuto | undefined) : undefined));
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const alliance = useAutoBuilder((s) => s.view.alliance);
  return useMemo(() => (auto ? autoTimeline(auto, allPaths({ files } as never), project, alliance) : null), [auto, files, project, alliance]);
}

/** The strings of the robot's command list (topic Kinetic/Auto/Commands, a string array); null when it is not a list. */
export function robotCommandList(v: unknown): string[] | null {
  return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : null;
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

export function useIssues(key: FileKey | null): { collisions: CollisionIssue[]; commands: CommandIssue[] } {
  const files = useAutoBuilder((s) => s.files);
  const project = useAutoBuilder((s) => s.project);
  const known = useKnownCommandNames();
  return useMemo(() => {
    if (!key || !files[key]) return { collisions: [], commands: [] };
    const e = files[key];
    if (e.kind === 'path') return { collisions: pathIssues(e.doc as KPath, project), commands: [] };
    return autoIssues(e.doc as KAuto, allPaths({ files } as never), project, new Set(known));
  }, [key, files, project, known]);
}
