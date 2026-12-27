// Export of one file as a copy, and of a whole project for PathPlanner.
import { create } from 'zustand';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { askChoice } from '../../components/Modal';
import { notify } from '../../components/toast';
import { isElectron, native } from '../../lib/ipc';
import { baseName, joinPath } from '../../lib/paths';
import { osWord } from '../../lib/platform';
import { listText } from '../../lib/text';
import { planPathPlannerExport, type ExportChoice, type ExportPlan } from '../interop/index';
import { allPaths, type HistoryKey } from '../store';
import { errText, st, withBusy } from './steps';
import { relOf, textOf } from './fileText';

/** Saves a copy of one file (or the project file) where the user chooses. */
export async function exportFile(key: HistoryKey): Promise<void> {
  const text = textOf(key);
  if (text === null) return;
  const fileName = relOf(key).replace(/^.*\//, '');
  if (isElectron) {
    const ext = fileName.replace(/^.*\./, '');
    const target = await native.dialog
      .saveFile('Export a copy', fileName, [{ name: ext === 'json' ? 'Kinetic project' : ext === 'kpath' ? 'Kinetic path' : 'Kinetic auto', extensions: [ext] }])
      .catch(() => null);
    if (!target) return;
    try {
      await native.fs.writeText(target, text);
      notify(`Exported ${fileName}.`, 'ok', { timeoutMs: 2500 });
    } catch (e) {
      notify(`Could not export: ${errText(e)}`, 'err');
    }
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** True while the "Export for PathPlanner" dialog (panels/ImportDialog.tsx ExportHost) is open. */
export const useExportRequest = create<{ id: number; open: boolean }>(() => ({ id: 0, open: false }));

export function openPathPlannerExport(): void {
  useExportRequest.setState((r) => ({ id: r.id + 1, open: true }));
}

export function closePathPlannerExport(): void {
  useExportRequest.setState({ open: false });
}

let motorCatalog: ReturnType<typeof parseMotorCatalog>['motors'] | null = null;
const catalogMotors = () => (motorCatalog ??= parseMotorCatalog(catalogJson).motors);

/** The files an export for PathPlanner would write, from the editor as it is (unsaved changes included). */
export function pathPlannerExportPlan(choice: ExportChoice): ExportPlan {
  const s = st();
  return planPathPlannerExport(s.project, Object.values(allPaths(s)), choice, catalogMotors());
}

/** The folder of the last export this session (the folder dialog opens there). */
let lastExportFolder: string | undefined;

/**
 * Writes the export plan's files into a folder the user picks (PathPlanner's own folder, the one that holds
 * settings.json, navgrid.json, and paths/).  Files already there are never replaced without asking: the user replaces
 * them (the old copies go to the trash first), keeps them and writes only the new files, or cancels.  Returns true
 * when the files were written (or the user chose to keep every existing one).
 */
export async function writePathPlannerExport(choice: ExportChoice): Promise<boolean> {
  if (!isElectron) {
    notify('Exporting for PathPlanner writes a folder, which needs the Kinetic desktop app.', 'warn');
    return false;
  }
  const plan = pathPlannerExportPlan(choice);
  const files = plan.files.filter((f) => f.text !== null);
  if (!files.length) return false;
  const dir = await native.dialog.openFolder('Choose the PathPlanner folder', lastExportFolder).catch((e) => {
    notify(`Could not open the folder dialog: ${errText(e)}`, 'err');
    return null;
  });
  if (!dir) return false;
  lastExportFolder = dir;
  const at = (rel: string) => joinPath(dir, rel);
  const found = await withBusy('Checking the folder…', 'Could not read the folder', async () => {
    const out: string[] = [];
    for (const f of files) if (await native.fs.exists(at(f.fileName))) out.push(f.fileName);
    return out;
  });
  if (found === null) return false;
  let replace = false;
  if (found.length) {
    const all = found.length === files.length;
    const names = listText(found.map((n) => `“${n}”`));
    const pick = await askChoice<'replace' | 'keep'>({
      title: found.length === 1 ? 'Replace the existing file?' : `Replace ${found.length} existing files?`,
      message: `${names} ${found.length === 1 ? 'is' : 'are'} already in this folder. Replaced files go to the ${osWord('trash')}.`,
      choices: [{ id: 'replace', label: found.length === 1 ? 'Replace it' : 'Replace them', danger: true }, ...(all ? [] : [{ id: 'keep' as const, label: found.length === 1 ? 'Keep it, write the rest' : 'Keep them, write the rest' }])],
    });
    if (pick === null) return false;
    replace = pick === 'replace';
  }
  const toWrite = replace ? files : files.filter((f) => !found.includes(f.fileName));
  const n = await withBusy('Exporting for PathPlanner…', 'Could not export for PathPlanner', async () => {
    let count = 0;
    for (const f of toWrite) {
      const target = at(f.fileName);
      if (replace && found.includes(f.fileName)) await native.fs.trash(target);
      await native.fs.writeText(target, f.text!);
      count++;
    }
    return count;
  });
  if (n === null) return false;
  const folder = baseName(dir.replace(/[\\/]+$/, '')) || dir;
  const kept = files.length - toWrite.length;
  notify(
    `Exported ${n === 1 ? '1 file' : `${n} files`} for PathPlanner to ${folder}.${kept ? ` ${kept === 1 ? 'One file was' : `${kept} files were`} already there and kept.` : ''}`,
    'ok',
  );
  return true;
}
