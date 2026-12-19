// cad.* : the desktop CAD import engine (Robot 3D, item 8 S9, C1 and C3).  Every job runs in its own Electron
// utilityProcess (dist-electron/cadWorker.js, built from electron/cad/cadWorker.ts), so a heavy STEP read never takes the
// window down and cancel kills the process at any stage.  The worker reads the file, keeps the raw mesh in
// <userData>/cad-cache/<key>/ (electron/cad/cadCache.ts), and writes exports itself: bytes never cross IPC, only paths,
// summaries, and progress.  Progress goes to every window as 'cad.progress' events (events.ts broadcast) with the
// caller's jobId.  The import dialog that calls these is item 8 S15.
//
// The official field CAD (item 8 S29, ROBOT3D-SPEC §3c): cad.importOfficialField runs electron/cad/officialField.ts,
// which takes the STEP file out of FIRST's zip and sends it through the same worker (an import, then an export) into
// <userData>/field-cad, never into a project or a repository; cad.officialFieldInfo and cad.officialFieldClear list
// and delete it.  Kinetic never ships that CAD.
//
// AdvantageScope robot folders (item 8 S25): cad.importAdvantageScope reads a Robot_<Name>/ folder in the same worker
// (into the cache, like cad.import), and cad.exportAdvantageScope writes the saved model as such a folder.  The same
// jobId, path, progress, and cancel rules hold; a canceled export's temporary folder goes once its worker is gone.
import { app, utilityProcess, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  AdvantageScopeExportResult,
  AdvantageScopeImportResult,
  CadExportResult,
  CadJobResult,
  CadProgressEvent,
  OfficialFieldImportOptions,
} from '../../shared/ipc';
import { parseAscopeTempName } from '../../shared/cad/advantageScope';
import {
  cacheInfo,
  cacheKeyArg,
  cadCacheDir,
  CAD_CACHE_CAP_BYTES,
  checkExportFolder,
  checkImportFile,
  clearCache,
} from '../cad/cadCache';
import { clearOfficialField, importOfficialField, officialFieldInfo, presetIdArg } from '../cad/officialField';
import { broadcast } from './events';
import type { Handler } from './util';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const BAD_JOB_ID = 'Each CAD import needs a job id.';
const JOB_RUNNING = 'A CAD import with this job id is already running.';
const ENGINE_MISSING = 'The CAD import engine is missing from this copy of Kinetic. Reinstall Kinetic and try again.';
const WORKER_STOPPED =
  'The CAD import stopped unexpectedly. Export the robot without fasteners, or export it as STL, and try again.';
const CLEAR_WHILE_RUNNING = 'Wait for the CAD import to finish, then clear the cache.';
const OFFICIAL_RUNNING = 'The official field is already being imported. Wait for it to finish.';
const OFFICIAL_CLEAR_WHILE_RUNNING = 'Wait for the official field import to finish, then clear it.';
const NOT_FULL_PATH = 'This path is not a full path. Choose the folder again.';

/** How long a canceled export waits for its killed worker to exit before removing its temporary file anyway. */
const EXIT_WAIT_MS = 5000;

/** The worker's file name next to main.js in dist-electron/ (scripts/build-main.mjs). */
export const CAD_WORKER_FILE = 'cadWorker.js';

interface Job {
  child: UtilityProcess;
  canceled: boolean;
  /** False until the process has started (a kill before that does nothing, so it is repeated on 'spawn'). */
  spawned: boolean;
}

const jobs = new Map<string, Job>();

/** Official field imports by jobId: canceled stops the steps between worker jobs too. */
const officialJobs = new Map<string, { presetId: string; canceled: boolean }>();

const cacheDir = () => cadCacheDir(app.getPath('userData'));

/** dist-electron/cadWorker.js: next to the running main bundle, else in the app's own dist-electron folder. */
function workerPath(): string {
  const candidates = [path.join(__dirname, CAD_WORKER_FILE), path.join(app.getAppPath(), 'dist-electron', CAD_WORKER_FILE)];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(ENGINE_MISSING);
  return found;
}

/** A full path (the worker checks the folder itself, with the words for its job). */
function folderArg(v: unknown): string {
  if (typeof v !== 'string' || !v || v.includes('\0') || !path.isAbsolute(v)) throw new Error(NOT_FULL_PATH);
  return path.normalize(v);
}

function jobIdArg(options: unknown): string {
  const id = options && typeof options === 'object' ? (options as { jobId?: unknown }).jobId : undefined;
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw new Error(BAD_JOB_ID);
  return id;
}

type JobResult = CadJobResult | CadExportResult | AdvantageScopeImportResult | AdvantageScopeExportResult;

type WorkerReply =
  | { type: 'progress'; event: CadProgressEvent }
  | { type: 'result'; result: JobResult }
  | { type: 'error'; message: string };

/** The temporary file name of the worker's atomic write: <name>.<pid>.<random>.tmp (electron/lib/atomicWrite.ts). */
export function isWorkerTempFile(name: string, pid: number): boolean {
  const m = /^(.+)\.(\d+)\.[a-z0-9]{1,12}\.tmp$/.exec(name);
  return !!m && Number(m[2]) === pid && (/\.glb$/i.test(m[1]) || m[1] === 'robot3d.json');
}

/**
 * After an export was canceled (its worker killed), removes the temporary GLB or robot3d.json the worker may have been
 * writing into the export folder.  Only that worker's files (its process id) go.
 */
export async function removeWorkerTemps(destDir: string, pid: number): Promise<void> {
  for (const name of await fsp.readdir(destDir).catch((): string[] => [])) {
    if (isWorkerTempFile(name, pid)) await fsp.rm(path.join(destDir, name), { force: true }).catch(() => undefined);
  }
}

/**
 * After an AdvantageScope export was canceled, removes that worker's temporary folder (`<folder>.<pid>.<random>.tmp`)
 * and puts back a folder it had moved aside to replace (`.old`) when the new one never took its place.
 */
export async function removeAscopeTemps(destDir: string, pid: number): Promise<void> {
  for (const name of await fsp.readdir(destDir).catch((): string[] => [])) {
    const t = parseAscopeTempName(name);
    if (!t || t.pid !== pid) continue;
    const at = path.join(destDir, name);
    if (t.kind === 'old' && !fs.existsSync(path.join(destDir, t.folder))) await fsp.rename(at, path.join(destDir, t.folder)).catch(() => undefined);
    else await fsp.rm(at, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Forks a worker for one job, relays its progress, and settles with its result.  A canceled job (killed) resolves with
 * status 'canceled'; a worker that exits without an answer (a crash, out of memory) rejects with next steps.  `relay`
 * may change or drop a progress event before it goes out (the official field import joins two jobs into one).
 */
function runJob<T extends JobResult>(
  jobId: string,
  request: Record<string, unknown>,
  relay: (e: CadProgressEvent) => CadProgressEvent | null = (e) => e,
): Promise<T> {
  if (jobs.has(jobId)) return Promise.reject(new Error(JOB_RUNNING));
  let child: UtilityProcess;
  try {
    child = utilityProcess.fork(workerPath(), [], { serviceName: 'Kinetic CAD import' });
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(ENGINE_MISSING));
  }
  const job: Job = { child, canceled: false, spawned: false };
  jobs.set(jobId, job);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    // The worker's process id (Electron clears child.pid once it exits) and its exit.
    let pid: number | undefined;
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (jobs.get(jobId) === job) jobs.delete(jobId);
      fn();
      // The job is over: the process goes either way (a finished worker holds the wasm heap).
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    };
    const canceled = () => {
      // A canceled export may leave the worker's temporary file in the folder (killed during the final write): once the
      // process is gone, that file goes too.
      const writes = request.type === 'export' || request.type === 'ascopeExport';
      const destDir = writes && typeof request.destDir === 'string' ? request.destDir : null;
      const workerPid = pid;
      if (destDir && workerPid) {
        // a worker that does not exit never holds the call open
        const gone = Promise.race([exited, new Promise<void>((r) => setTimeout(r, EXIT_WAIT_MS))]);
        const clean = request.type === 'ascopeExport' ? removeAscopeTemps : removeWorkerTemps;
        void gone.then(() => clean(destDir, workerPid)).finally(() => resolve({ status: 'canceled' } as T));
      } else resolve({ status: 'canceled' } as T);
    };
    child.on('spawn', () => {
      job.spawned = true;
      pid = child.pid;
      if (job.canceled) child.kill();
    });
    child.on('message', (raw: unknown) => {
      const msg = raw as WorkerReply | null;
      if (!msg || typeof msg !== 'object') return;
      // After a cancel, nothing the worker still sends counts: the call ends as canceled.
      if (job.canceled) {
        if (msg.type !== 'progress') finish(canceled);
        return;
      }
      if (msg.type === 'progress') {
        const event = relay({ ...msg.event, jobId });
        if (event) broadcast('cad.progress', event);
      } else if (msg.type === 'result') finish(() => resolve(msg.result as T));
      else if (msg.type === 'error') finish(() => reject(new Error(msg.message)));
    });
    child.on('exit', () => {
      finish(() => (job.canceled ? canceled() : reject(new Error(WORKER_STOPPED))));
    });
    child.postMessage({ ...request, jobId });
  });
}

/**
 * Kills a job's worker; its call resolves with status 'canceled'.  A job whose process has not started yet is killed as
 * soon as it starts.  An unknown or finished job is a no-op.
 */
export function cancelJob(jobId: string): void {
  const official = officialJobs.get(jobId);
  if (official) official.canceled = true;
  const job = jobs.get(jobId);
  if (!job) return;
  job.canceled = true;
  if (!job.spawned) return;
  try {
    job.child.kill();
  } catch {
    /* already gone */
  }
}

export const cadHandlers = {
  'cad.import': (filePath, options) => {
    const file = checkImportFile(filePath);
    const jobId = jobIdArg(options);
    return runJob<CadJobResult>(jobId, { type: 'import', path: file, options, cacheDir: cacheDir(), capBytes: CAD_CACHE_CAP_BYTES });
  },
  'cad.reprocess': (key, options) => {
    const k = cacheKeyArg(key);
    const jobId = jobIdArg(options);
    return runJob<CadJobResult>(jobId, { type: 'reprocess', key: k, options, cacheDir: cacheDir() });
  },
  'cad.export': (key, options, destDir) => {
    const k = cacheKeyArg(key);
    const jobId = jobIdArg(options);
    const dir = checkExportFolder(destDir);
    return runJob<CadExportResult>(jobId, { type: 'export', key: k, options, destDir: dir, cacheDir: cacheDir() });
  },
  'cad.cancel': async (jobId) => {
    if (typeof jobId === 'string') cancelJob(jobId);
  },
  'cad.cacheInfo': () => cacheInfo(cacheDir(), CAD_CACHE_CAP_BYTES),
  'cad.cacheClear': async () => {
    if (jobs.size || officialJobs.size) throw new Error(CLEAR_WHILE_RUNNING);
    await clearCache(cacheDir());
  },
  'cad.importOfficialField': async (filePath, presetId, options) => {
    const file = checkImportFile(filePath);
    const preset = presetIdArg(presetId);
    const jobId = jobIdArg(options);
    if (officialJobs.has(jobId) || [...officialJobs.values()].some((j) => j.presetId === preset)) throw new Error(OFFICIAL_RUNNING);
    const job = { presetId: preset, canceled: false };
    officialJobs.set(jobId, job);
    const started = Date.now();
    const send = (stage: CadProgressEvent['stage']) => broadcast('cad.progress', { jobId, stage, elapsedMs: Date.now() - started });
    try {
      return await importOfficialField({
        source: file,
        presetId: preset,
        userData: app.getPath('userData'),
        cacheDir: cacheDir(),
        capBytes: CAD_CACHE_CAP_BYTES,
        allowLowMemory: (options as OfficialFieldImportOptions | undefined)?.allowLowMemory === true,
        isCanceled: () => job.canceled,
        // Two worker jobs make one import: their own 'done' stays back, and the time counts from the start.
        run: (request) =>
          runJob<CadJobResult | CadExportResult>(jobId, request, (e) => (e.stage === 'done' ? null : { ...e, elapsedMs: Date.now() - started })),
        progress: send,
        // A development copy runs from the Kinetic repository: its app folder is never a destination.
        roots: app.isPackaged ? [] : [app.getAppPath()],
      });
    } finally {
      officialJobs.delete(jobId);
    }
  },
  'cad.importAdvantageScope': (folder, options) => {
    const dir = folderArg(folder);
    const jobId = jobIdArg(options);
    return runJob<AdvantageScopeImportResult>(jobId, { type: 'ascopeImport', folder: dir, options, cacheDir: cacheDir(), capBytes: CAD_CACHE_CAP_BYTES });
  },
  'cad.exportAdvantageScope': (options, destDir) => {
    const jobId = jobIdArg(options);
    const dir = checkExportFolder(destDir);
    folderArg((options as { sourceDir?: unknown }).sourceDir);
    return runJob<AdvantageScopeExportResult>(jobId, { type: 'ascopeExport', options, destDir: dir });
  },
  'cad.officialFieldInfo': (presetId) => officialFieldInfo(app.getPath('userData'), presetIdArg(presetId)),
  'cad.officialFieldClear': async (presetId) => {
    const preset = presetIdArg(presetId);
    if ([...officialJobs.values()].some((j) => j.presetId === preset)) throw new Error(OFFICIAL_CLEAR_WHILE_RUNNING);
    await clearOfficialField(app.getPath('userData'), preset);
  },
} satisfies Record<string, Handler>;
