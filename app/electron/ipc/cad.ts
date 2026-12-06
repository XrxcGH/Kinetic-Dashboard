// cad.* : the desktop CAD import engine (Robot 3D, item 8 S9, C1 and C3).  Every job runs in its own Electron
// utilityProcess (dist-electron/cadWorker.js, built from electron/cad/cadWorker.ts), so a heavy STEP read never takes the
// window down and cancel kills the process at any stage.  The worker reads the file, keeps the raw mesh in
// <userData>/cad-cache/<key>/ (electron/cad/cadCache.ts), and writes exports itself: bytes never cross IPC, only paths,
// summaries, and progress.  Progress goes to every window as 'cad.progress' events (events.ts broadcast) with the
// caller's jobId.  The import dialog that calls these is item 8 S15.
import { app, utilityProcess, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { CadExportResult, CadJobResult, CadProgressEvent } from '../../shared/ipc';
import {
  cacheInfo,
  cacheKeyArg,
  cadCacheDir,
  CAD_CACHE_CAP_BYTES,
  checkExportFolder,
  checkImportFile,
  clearCache,
} from '../cad/cadCache';
import { broadcast } from './events';
import type { Handler } from './util';

// Messages for the import dialog (sentence case, American English; the copy lint reads these constants).
const BAD_JOB_ID = 'Each CAD import needs a job id.';
const JOB_RUNNING = 'A CAD import with this job id is already running.';
const ENGINE_MISSING = 'The CAD import engine is missing from this copy of Kinetic. Reinstall Kinetic and try again.';
const WORKER_STOPPED =
  'The CAD import stopped unexpectedly. Export the robot without fasteners, or export it as STL, and try again.';
const CLEAR_WHILE_RUNNING = 'Wait for the CAD import to finish, then clear the cache.';

/** The worker's file name next to main.js in dist-electron/ (scripts/build-main.mjs). */
export const CAD_WORKER_FILE = 'cadWorker.js';

interface Job {
  child: UtilityProcess;
  canceled: boolean;
  /** False until the process has started (a kill before that does nothing, so it is repeated on 'spawn'). */
  spawned: boolean;
}

const jobs = new Map<string, Job>();

const cacheDir = () => cadCacheDir(app.getPath('userData'));

/** dist-electron/cadWorker.js: next to the running main bundle, else in the app's own dist-electron folder. */
function workerPath(): string {
  const candidates = [path.join(__dirname, CAD_WORKER_FILE), path.join(app.getAppPath(), 'dist-electron', CAD_WORKER_FILE)];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(ENGINE_MISSING);
  return found;
}

function jobIdArg(options: unknown): string {
  const id = options && typeof options === 'object' ? (options as { jobId?: unknown }).jobId : undefined;
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw new Error(BAD_JOB_ID);
  return id;
}

type WorkerReply =
  | { type: 'progress'; event: CadProgressEvent }
  | { type: 'result'; result: CadJobResult | CadExportResult }
  | { type: 'error'; message: string };

/**
 * Forks a worker for one job, relays its progress, and settles with its result.  A canceled job (killed) resolves with
 * status 'canceled'; a worker that exits without an answer (a crash, out of memory) rejects with next steps.
 */
function runJob<T extends CadJobResult | CadExportResult>(jobId: string, request: Record<string, unknown>): Promise<T> {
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
    const canceled = () => resolve({ status: 'canceled' } as T);
    child.on('spawn', () => {
      job.spawned = true;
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
      if (msg.type === 'progress') broadcast('cad.progress', { ...msg.event, jobId });
      else if (msg.type === 'result') finish(() => resolve(msg.result as T));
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
    if (jobs.size) throw new Error(CLEAR_WHILE_RUNNING);
    await clearCache(cacheDir());
  },
} satisfies Record<string, Handler>;
