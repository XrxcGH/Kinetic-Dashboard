// "Import CAD" from a file pick to a model shown in the 3D view (Robot 3D, item 8 plan S15, C1 and C3).
//
// - Desktop app: the cad channels (shared/ipc.ts `cad`, electron/ipc/cad.ts). cad.import reads the file in its own
//   utility process and answers a summary (or the memory question for a large STEP, or 'canceled'); the 'cad.progress'
//   events with this job's id drive the stages. To show the model, cad.export writes the GLB and robot3d.json into
//   <userData>/cad-preview/ (a fresh robot3d.json is written there first, so the last model's name and points never
//   carry over), and the renderer reads them back with fs.readBinary and fs.readText. A new quality for the same file
//   runs cad.reprocess on the cached import. Cancel is cad.cancel(jobId), at any stage.
// - Browser: a module Web Worker (meshWorker.ts) reads STL, OBJ, glTF and GLB, and 3MF, and answers the GLB bytes and
//   the robot3d.json. Cancel terminates the worker. STEP and IGES are refused before anything runs (the dialog says to
//   use the desktop app, or to export another format).
//
// Saving the model into the project, the alignment step, and the parts list are 8 S16 (modelStore.ts); nothing here
// writes into a project. The pure parts (formats, the progress reducer, error messages) live in importProgress.ts.
import { isElectron, native, onNative } from '../../../lib/ipc';
import { emptyRobot3d, robot3dToJson } from '../../../../shared/robot3d';
import type { CadJobResult, CadProgressEvent, CadQuality } from '../../../../shared/ipc';
import {
  formatChoice, ImportFailure, modelNameOf, newJobId, fileNameOf, pickMainFile, pickerExtensions, type ImportFormat, type ImportSummary,
  type StepStage,
} from './importProgress';
import type { MeshJobReply, MeshJobRequest } from './meshWorker';

export * from './importProgress';

/** The folder under <userData> the desktop app exports the model to show into (replaced by each import). */
export const PREVIEW_FOLDER = 'cad-preview';
/** The GLB file name in that folder (robot3d.json goes next to it). */
export const PREVIEW_GLB = 'preview.glb';

/** True where STEP and IGES import (the desktop app). */
export const canImportStep = (): boolean => isElectron;

/** A picked model: a path in the desktop app, the File objects (model and side files) in a browser. */
export type ImportSource =
  | { kind: 'path'; path: string; name: string; bytes: number; format: ImportFormat }
  | { kind: 'files'; main: File; side: File[]; name: string; bytes: number; format: ImportFormat };

/** A model to show: the GLB bytes and its robot3d.json (Field3dPanelContext.setRobotModel takes this shape). */
export interface ImportedModel {
  name: string;
  bytes: Uint8Array;
  sidecar: unknown;
}

export type ImportOutcome = { status: 'ok'; model: ImportedModel; summary: ImportSummary } | { status: 'canceled' };

export interface ImportHandlers {
  /** A stage of the current job. */
  onProgress(event: CadProgressEvent): void;
  /** A new job of this import (its id now counts for progress). */
  onJob(jobId: string, stage: StepStage): void;
  /** The memory question of a large STEP: resolve true to go on. */
  onConfirmMemory(estimateBytes: number, freeBytes: number): Promise<boolean>;
  /** The model was read and simplified (before the GLB to show is written). */
  onImported(summary: ImportSummary): void;
}

export interface ImportJob {
  promise: Promise<ImportOutcome>;
  cancel(): void;
}

/** A file filter for the desktop Open dialog and the browser's accept list. */
export function importFilters(desktop = isElectron): { name: string; extensions: string[] }[] {
  return [{ name: desktop ? 'Robot models' : 'Robot models and their side files', extensions: pickerExtensions(desktop) }];
}

/**
 * Lets the user pick a model. Desktop: the Open dialog (side files are read from the model's folder). Browser: a file
 * input that takes several files, so an OBJ's .mtl or a glTF's .bin can come with it. Null when nothing was picked.
 * Throws an ImportFailure for a format this runtime cannot read.
 */
export async function pickImportSource(): Promise<ImportSource | null> {
  if (isElectron) {
    const path = await native.dialog.openFile('Import CAD', importFilters(true));
    if (!path) return null;
    const choice = formatChoice(path, true);
    if (!choice.ok) throw new ImportFailure(choice.error.kind, choice.error.message, choice.error.next);
    const stat = await native.fs.stat(path).catch(() => null);
    return { kind: 'path', path, name: fileNameOf(path), bytes: stat?.size ?? 0, format: choice.format };
  }
  const files = await new Promise<File[] | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = importFilters(false)[0].extensions.map((e) => `.${e}`).join(',');
    input.onchange = () => resolve(input.files?.length ? Array.from(input.files) : null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
  if (!files) return null;
  const pick = pickMainFile(files.map((f) => f.name));
  // A STEP among the files is still the model (refused below with the reason), so ask by every name.
  if (!pick) throw new ImportFailure('unknownFormat');
  const main = files[pick.main];
  const choice = formatChoice(main.name, false);
  if (!choice.ok) throw new ImportFailure(choice.error.kind, choice.error.message, choice.error.next);
  return { kind: 'files', main, side: pick.side.map((i) => files[i]), name: main.name, bytes: main.size, format: choice.format };
}

/** Joins a folder and a name with the folder's own separator. */
function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
}

function summaryOf(r: Extract<CadJobResult, { status: 'ok' }>, name: string, quality: CadQuality): ImportSummary {
  return { name, triangles: r.triangles, originalTriangles: r.originalTriangles, parts: r.parts.length, quality, fromCache: r.fromCache, key: r.key, warnings: [] };
}

/**
 * Starts an import (see the file comment). `key` (desktop) reprocesses the cached import at a new quality instead of
 * reading the file again. The promise rejects with the engine's sentence; importError maps it for the dialog.
 */
export function runImport(source: ImportSource, quality: CadQuality, h: ImportHandlers, key?: string): ImportJob {
  return source.kind === 'path' ? runDesktop(source, quality, h, key) : runBrowser(source, quality, h);
}

function runDesktop(source: Extract<ImportSource, { kind: 'path' }>, quality: CadQuality, h: ImportHandlers, key?: string): ImportJob {
  let canceled = false;
  let jobId = '';
  const name = modelNameOf(source.name);
  const off = onNative('cad.progress', (e) => {
    if (e.jobId === jobId && !canceled) h.onProgress(e);
  });
  const begin = (stage: StepStage) => {
    jobId = newJobId(stage === 'writing' ? 'export' : 'import');
    h.onJob(jobId, stage);
    return jobId;
  };
  const run = async (): Promise<ImportOutcome> => {
    let res: CadJobResult = key
      ? await native.cad.reprocess(key, { jobId: begin('building'), quality })
      : await native.cad.import(source.path, { jobId: begin('reading'), quality });
    if (res.status === 'confirmMemory') {
      const go = await h.onConfirmMemory(res.estimateBytes, res.freeBytes);
      if (!go || canceled) return { status: 'canceled' };
      res = await native.cad.import(source.path, { jobId: begin('reading'), quality, allowLowMemory: true });
    }
    if (canceled || res.status === 'canceled') return { status: 'canceled' };
    // allowLowMemory was set, so a second memory question means the engine still refused to read it
    if (res.status !== 'ok') throw new ImportFailure('memory');
    const summary = summaryOf(res, name, quality);
    h.onImported(summary);

    // The GLB to show: exported into <userData>/cad-preview/ over a fresh robot3d.json (the export keeps an existing one's
    // name and points, which belong to the last model).
    const info = await native.app.info();
    const dir = joinPath(info.userDataDir, PREVIEW_FOLDER);
    await native.fs.mkdir(dir);
    await native.fs.writeText(joinPath(dir, 'robot3d.json'), robot3dToJson(emptyRobot3d(name)));
    if (canceled) return { status: 'canceled' };
    const ex = await native.cad.export(res.key, { jobId: begin('writing'), quality, fileName: PREVIEW_GLB }, dir);
    if (canceled || ex.status === 'canceled') return { status: 'canceled' };
    // an export that answers ok without its files is a failure to show, never a silent cancel
    if (!ex.glbPath || !ex.jsonPath) throw new ImportFailure('showFailed');
    const [bytes, text] = await Promise.all([native.fs.readBinary(ex.glbPath), native.fs.readText(ex.jsonPath)]);
    if (canceled) return { status: 'canceled' };
    let sidecar: unknown = null;
    try {
      sidecar = JSON.parse(text);
    } catch {
      sidecar = null;
    }
    return { status: 'ok', model: { name, bytes, sidecar }, summary };
  };
  const promise = run().finally(off);
  return {
    promise,
    cancel() {
      if (canceled) return;
      canceled = true;
      if (jobId) void native.cad.cancel(jobId).catch(() => {});
    },
  };
}

function runBrowser(source: Extract<ImportSource, { kind: 'files' }>, quality: CadQuality, h: ImportHandlers): ImportJob {
  let worker: Worker | null = null;
  let settle: ((o: ImportOutcome) => void) | null = null;
  let canceled = false;
  const promise = new Promise<ImportOutcome>((resolve, reject) => {
    settle = resolve;
    const jobId = newJobId('import');
    h.onJob(jobId, 'reading');
    void (async () => {
      const bytes = await source.main.arrayBuffer();
      const resources: Record<string, ArrayBuffer> = {};
      for (const f of source.side) resources[f.name] = await f.arrayBuffer();
      if (canceled) return;
      const w = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module', name: 'Kinetic CAD import' });
      worker = w;
      w.onmessage = (e: MessageEvent<MeshJobReply>) => {
        const msg = e.data;
        if (!msg || canceled) return;
        if (msg.type === 'progress') h.onProgress({ ...msg.event, jobId });
        else if (msg.type === 'result') {
          w.terminate();
          h.onImported(msg.summary);
          resolve({ status: 'ok', model: { name: msg.summary.name, bytes: msg.glb, sidecar: msg.sidecar }, summary: msg.summary });
        } else if (msg.type === 'error') {
          w.terminate();
          reject(new Error(msg.message));
        }
      };
      w.onerror = (e) => {
        e.preventDefault();
        w.terminate();
        if (!canceled) reject(new ImportFailure(/memory/i.test(e.message ?? '') ? 'memory' : 'crashed'));
      };
      const req: MeshJobRequest = { type: 'import', jobId, name: source.name, bytes, resources, quality };
      w.postMessage(req, [bytes, ...Object.values(resources)]);
    })().catch((e: unknown) => {
      if (!canceled) reject(e);
    });
  });
  return {
    promise,
    cancel() {
      if (canceled) return;
      canceled = true;
      worker?.terminate();
      settle?.({ status: 'canceled' });
    },
  };
}
