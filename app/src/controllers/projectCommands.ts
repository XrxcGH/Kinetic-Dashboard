// The Auto Builder project's named commands, the first source of the Action autocomplete (CONTROLLERS-SPEC section
// 6.1, plan P17): the Code page's project folder → autos.projectRoot → kinetic.project.json → normalizeProject (the
// Auto Builder's pure model) → the names of namedCommands.  Read only, never written; [] on any failure or outside the
// desktop app, so the autocomplete simply skips this source.
import { useEffect, useState } from 'react';
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { isElectron, native } from '../lib/ipc';
import { useProjectDir } from '../lib/appSettings';
import { normalizeProject } from '../autobuilder/model';

export async function loadProjectCommands(projectDir: string): Promise<string[]> {
  if (!isElectron || !projectDir) return [];
  try {
    const info = await native.autos.projectRoot(projectDir);
    if (!info.exists) return [];
    const text = await native.autos.read(info.root, AUTO_PROJECT_FILE);
    const r = normalizeProject(JSON.parse(text));
    return r.ok ? Object.keys(r.value.namedCommands ?? {}) : [];
  } catch {
    return [];
  }
}

/** The named commands of the linked project (reloaded when the project folder changes, or when reload changes). */
export function useProjectCommands(reload = 0): string[] {
  const [dir] = useProjectDir();
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void loadProjectCommands(dir).then((n) => {
      if (alive) setNames(n);
    });
    return () => {
      alive = false;
    };
  }, [dir, reload]);
  return names;
}
