// Store plumbing shared by the panels: edit helpers that carry gesture ids and close them, the robot's physical caps,
// and the named-command names (suggestions and the "registered" set used for the Unknown flag).
import { useCallback, useMemo } from 'react';
import { AUTO_COMMAND_SOURCES_TOPIC, AUTO_TOPICS, type KAuto, type KPath, type KProject } from '@shared/protocol';
import { useRobot } from '../../robot/store';
import { robotCommandList, robotCommandSources, useKnownCommandNames } from '../derived';
import { physicalLimits } from '../model';
import { fileKey, useAutoBuilder, type DocEntry, type FileKind, type Selection } from '../store';

export function usePathEditor(name: string) {
  const editPath = useAutoBuilder((s) => s.editPath);
  const endGesture = useAutoBuilder((s) => s.endGesture);
  const edit = useCallback(
    (recipe: (p: KPath) => KPath, gesture?: string, select?: Selection) => editPath(name, recipe, { gesture, select }),
    [editPath, name],
  );
  const done = useCallback(() => endGesture(fileKey('path', name)), [endGesture, name]);
  return { edit, done };
}

export function useAutoEditor(name: string) {
  const editAuto = useAutoBuilder((s) => s.editAuto);
  const endGesture = useAutoBuilder((s) => s.endGesture);
  const edit = useCallback(
    (recipe: (a: KAuto) => KAuto, gesture?: string, select?: Selection) => editAuto(name, recipe, { gesture, select }),
    [editAuto, name],
  );
  const done = useCallback(() => endGesture(fileKey('auto', name)), [endGesture, name]);
  return { edit, done };
}

/** The folders of the other files of a kind (ioCore.ts folderFor). */
export const otherFolders = (kind: FileKind, name: string) =>
  (Object.values(useAutoBuilder.getState().files) as DocEntry[]).filter((e) => e.kind === kind && e.name !== name).map((e) => e.doc.folder);

export function useProjectEditor() {
  const editProject = useAutoBuilder((s) => s.editProject);
  const endGesture = useAutoBuilder((s) => s.endGesture);
  const edit = useCallback(
    (recipe: (p: KProject) => KProject, gesture?: string, select?: Selection) => editProject(recipe, { gesture, select }),
    [editProject],
  );
  const done = useCallback(() => endGesture('project'), [endGesture]);
  return { edit, done };
}

/** The robot's physical caps for the current project. */
export function usePhysical(): { velIn: number; angVelDeg: number; radiusIn: number } {
  const project = useAutoBuilder((s) => s.project);
  return useMemo(() => physicalLimits(project), [project]);
}

/**
 * Names the robot registers (topic Kinetic/Auto/Commands) plus the names the project declares (namedCommands).  null when
 * neither is known, so nothing gets flagged as unknown before the robot has been seen.
 */
export function useRegisteredCommands(): { names: Set<string> | null; source: 'robot' | 'project' | 'none' } {
  const robotList = useRobot((s) => s.values[AUTO_TOPICS.commands]);
  const declared = useAutoBuilder((s) => s.project.namedCommands);
  return useMemo(() => {
    const fromRobot = robotCommandList(robotList);
    const fromProject = Object.keys(declared ?? {});
    if (!fromRobot && !fromProject.length) return { names: null, source: 'none' as const };
    return { names: new Set([...(fromRobot ?? []), ...fromProject]), source: fromRobot ? ('robot' as const) : ('project' as const) };
  }, [robotList, declared]);
}

/** Suggestions for named-command fields: registered names first, then names used anywhere in the project. */
export function useCommandSuggestions(): string[] {
  const used = useKnownCommandNames();
  const reg = useRegisteredCommands();
  return useMemo(() => {
    const out = new Set<string>(reg.names ? [...reg.names].sort((a, b) => a.localeCompare(b)) : []);
    for (const n of used) out.add(n);
    return [...out];
  }, [used, reg]);
}

/**
 * The library badge ("FTCLib", "SolversLib", "Ivy", "NextFTC 1") of each robot command from another library, by name
 * (topics Kinetic/Auto/Commands and Kinetic/Auto/CommandSources).  Empty while every command is Kinetic's.
 */
export function useCommandSources(): Map<string, string> {
  const commands = useRobot((s) => s.values[AUTO_TOPICS.commands]);
  const sources = useRobot((s) => s.values[AUTO_COMMAND_SOURCES_TOPIC]);
  return useMemo(() => robotCommandSources(commands, sources), [commands, sources]);
}
