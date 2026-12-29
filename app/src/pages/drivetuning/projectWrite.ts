// Writes Kinetic follower values to kinetic.project.json through the Auto Builder's project API:
// the Auto Builder opens the project's folder (assets/kinetic) if it is not open there, the values are set as one
// undoable project edit (robot values also get robot.provenance = "measured"), and the project is saved.  It refuses
// while the Auto Builder has unsaved work, so Drive Tuning never saves someone's half-finished paths along with it.
import { useAutoBuilder } from '../../autobuilder/store';
import { hasUnsavedWork } from '../../autobuilder/files/fileText';
import { openLocation } from '../../autobuilder/files/openLocation';
import { projectRootInfo } from '../../autobuilder/files/storageLocation';
import { saveAll } from '../../autobuilder/files/saveFiles';
import { sameFile } from '../../lib/paths';
import { setProjectValues, type ProjectValue } from './applyModel';

export const AB_UNSAVED =
  'The Auto Builder has unsaved changes. Save or discard them in the Auto Builder first, then write again, so Drive Tuning does not save them for you.';

/** Sets the values in kinetic.project.json and saves it.  Returns the saved project, or throws with a reason in words. */
export async function writeProjectValues(folder: string | null, values: readonly ProjectValue[]): Promise<Record<string, unknown>> {
  const root = folder ?? (await projectRootInfo())?.root ?? null;
  if (!root) throw new Error('Choose your project folder in Code & Deploy first, so Kinetic knows where kinetic.project.json is.');
  const st = useAutoBuilder.getState();
  if (hasUnsavedWork(st)) throw new Error(AB_UNSAVED);
  if (st.location.kind !== 'project' || !sameFile(st.location.root, root)) {
    const ok = await openLocation({ kind: 'project', root }, { skipConfirm: true, quiet: true });
    if (!ok) throw new Error('The Auto Builder could not open the project folder.');
  }
  useAutoBuilder.getState().editProject((p) => setProjectValues(p, values));
  const saved = await saveAll();
  if (!saved) {
    throw new Error(
      hasUnsavedWork(useAutoBuilder.getState())
        ? 'kinetic.project.json was not saved. The new values are unsaved changes in the Auto Builder: save them there, or discard them and write again.'
        : 'Kinetic loaded kinetic.project.json from disk, so the new values are not in it. Check it, then write again.',
    );
  }
  return useAutoBuilder.getState().project as unknown as Record<string, unknown>;
}
