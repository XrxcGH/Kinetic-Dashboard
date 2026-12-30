// Import of Kinetic files, and of PathPlanner and Choreo files through the import dialog.
import type { KAuto, KPath, KProject } from '@shared/protocol';
import { create } from 'zustand';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { isElectron, native } from '../../lib/ipc';
import { baseName } from '../../lib/paths';
import { parseImported } from '../ioCore';
import {
  detectImportKind,
  IMPORT_ACCEPT,
  importKindProblem,
  importToolsLabel,
  isKineticKind,
  planPathPlannerImport,
  type ImportFieldChoice,
  type ImportPlan,
  type ImportSource,
} from '../interop/index';
import { isValidName, sanitizeName } from '../model';
import { fileKey, nameTakenBy, uniqueName, type FileKey } from '../store';
import { st } from './steps';

function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.style.display = 'none';
    let done = false;
    const finish = (f: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      if (isElectron) void native.dialog.fileInput(false).catch(() => undefined);
      resolve(f);
    };
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    if (isElectron) void native.dialog.fileInput(true).catch(() => undefined);
    input.click();
  });
}

/** One .kpath, .kauto, or kinetic.project.json file (renamed when its name is taken). */
async function importKineticText(fileName: string, text: string): Promise<void> {
  const r = parseImported(fileName, text);
  if ('error' in r) {
    notify(`Could not import ${fileName}: ${r.error}`, 'err');
    return;
  }
  if (r.kind === 'project') {
    const ok = await askConfirm({
      title: 'Replace the project settings?',
      message: 'The robot, constraints, field, controller, and no-go area settings are replaced by the imported ones. Undo brings them back.',
      okLabel: 'Replace',
      focusCancel: true,
    });
    if (ok) st().replaceProject(r.doc as KProject);
    return;
  }
  const doc = r.doc as KPath | KAuto;
  const stem = baseName(fileName).replace(/\.[^.]+$/, '');
  const base = isValidName(doc.name) ? doc.name : sanitizeName(stem, r.kind === 'path' ? 'Imported path' : 'Imported auto');
  const name = uniqueName(st(), r.kind, base);
  st().addFile({ kind: r.kind, name, doc: { ...doc, name }, savedJson: null, origin: 'import' }, { activate: true });
  notify(name === base ? `Imported ${name}. Save to keep it.` : `Imported as ${name} (the name was taken). Save to keep it.`, 'ok');
  if (r.kind === 'path' && (doc as KPath).frame !== st().project.frame)
    notify(`${name} is drawn in the ${(doc as KPath).frame === 'ftc' ? 'FTC' : 'Pedro'} frame; the project uses the other one. It is converted when the robot runs it.`, 'info');
}

/** The PathPlanner and Choreo files waiting in the import dialog (panels/ImportDialog.tsx), or null when it is closed. */
export const useImportRequest = create<{ id: number; sources: ImportSource[] | null }>(() => ({ id: 0, sources: null }));

export function closeImport(): void {
  useImportRequest.setState({ sources: null });
}

/** What the import dialog's files become with these field options (nothing is applied). */
export function importPlan(sources: readonly ImportSource[], choice: ImportFieldChoice): ImportPlan {
  const s = st();
  return planPathPlannerImport(sources, choice, { project: s.project, taken: (kind, name) => !!nameTakenBy(s, kind, name), hasPath: (name) => !!s.files[fileKey('path', name)] });
}

/**
 * Adds what the import dialog showed: the project changes (robot settings, no-go areas, linked waypoints) as one
 * undoable edit, then the paths and autos as unsaved files (taken names were renamed by the plan, never overwritten).
 * Opens the first auto, else the first path.  Returns false when nothing could be imported.
 */
export function applyImport(sources: readonly ImportSource[], choice: ImportFieldChoice): boolean {
  const plan = importPlan(sources, choice);
  if (!plan.summary) return false;
  if (plan.project) st().replaceProject(plan.project);
  let firstPath: FileKey | null = null;
  let firstAuto: FileKey | null = null;
  let files = 0;
  for (const p of plan.paths) {
    const key = st().addFile({ kind: 'path', name: p.name, doc: p, savedJson: null, origin: 'import' });
    if (key) files++;
    firstPath = firstPath ?? key;
  }
  for (const a of plan.autos) {
    const key = st().addFile({ kind: 'auto', name: a.name, doc: a, savedJson: null, origin: 'import' });
    if (key) files++;
    firstAuto = firstAuto ?? key;
  }
  const open = firstAuto ?? firstPath;
  if (open) st().setActive(open);
  notify(`Imported ${plan.summary} from ${importToolsLabel(sources.map((x) => x.kind))}. Save to keep ${files === 1 && !plan.project ? 'it' : 'them'}.`, 'ok');
  return true;
}

/**
 * Imports the picked files: Kinetic files (.kpath, .kauto, kinetic.project.json) one by one as before; PathPlanner
 * files (.path, .auto, settings.json, navgrid.json) and Choreo files (.chor, .traj) together through the import dialog,
 * which asks how the source field sits on the project's (and how Choreo trajectories come in) and shows what each file
 * becomes before anything changes.  A PathPlanner auto with choreoAuto: true needs its .traj files
 * in the same import.
 */
export async function importFile(): Promise<void> {
  const files = await pickFiles(IMPORT_ACCEPT);
  if (!files.length) return;
  const sources: ImportSource[] = [];
  for (const f of files) {
    if (f.size > 1048576) {
      notify(`${f.name} is larger than 1 MB.`, 'err');
      continue;
    }
    const text = await f.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const kind = detectImportKind(f.name, json);
    if (isKineticKind(kind)) await importKineticText(f.name, text);
    else sources.push({ fileName: f.name, kind, json });
  }
  if (!sources.length) return;
  if (sources.every((x) => importKindProblem(x.kind) !== null)) {
    for (const x of sources) notify(`Could not import ${x.fileName}: ${importKindProblem(x.kind)}`, 'err');
    return;
  }
  useImportRequest.setState((r) => ({ id: r.id + 1, sources }));
}
