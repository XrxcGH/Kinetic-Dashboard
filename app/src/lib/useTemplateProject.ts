// React hook over lib/templateProject.ts (item 9 S16): the starter template of a project folder (the Project setting
// when no folder is given), read through the desktop app, with the library-version note.  In a plain browser, or for a
// folder without kinetic.template.json, `project` is null.
import { useEffect, useState } from 'react';
import { useProjectDir } from './appSettings';
import { isElectron, native } from './ipc';
import { joinPath } from './paths';
import { libraryNote, loadTemplateProject, type TemplateProject } from './templateProject';

export interface TemplateProjectState {
  /** The folder read ('' when none is set). */
  dir: string;
  /** The template, or null when the folder has none (or cannot be read). */
  project: TemplateProject | null;
  /** True until the first read of this folder finishes. */
  loading: boolean;
  /** lib/templateProject.ts libraryNote: the project's Kinetic library is older than the app's. */
  note: string | null;
}

/** Reads `dir`'s template map once per folder (and again when `refresh` changes). */
export function useTemplateProject(dir?: string, refresh = 0): TemplateProjectState {
  const [settingDir] = useProjectDir();
  const folder = dir ?? settingDir;
  const [state, setState] = useState<TemplateProjectState>({ dir: folder, project: null, loading: !!folder && isElectron, note: null });
  useEffect(() => {
    if (!folder || !isElectron) {
      setState({ dir: folder, project: null, loading: false, note: null });
      return;
    }
    let live = true;
    // A new folder drops the last folder's template while it reads; a refresh of the same folder keeps it.
    setState((s) => (s.dir === folder ? { ...s, loading: true } : { dir: folder, project: null, loading: true, note: null }));
    const read = async (rel: string) => {
      const p = joinPath(folder, rel);
      return (await native.fs.exists(p)) ? native.fs.readText(p) : null;
    };
    void (async () => {
      const project = await loadTemplateProject(read);
      const versions = project ? await native.update.libraryVersions(folder).catch(() => null) : null;
      if (live) setState({ dir: folder, project, loading: false, note: project ? libraryNote(versions) : null });
    })();
    return () => {
      live = false;
    };
  }, [folder, refresh]);
  return state;
}
