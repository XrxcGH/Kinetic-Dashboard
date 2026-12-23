// Finds out within seconds whether the Kinetic that is already open still answers.  Chromium's own lock tells too, but
// only after 20 s.  Two small files in the user data folder do it: open-copy (the open copy promises to answer) and
// open-copy-ask (a second start asks; the open copy deletes it).  Only its main thread deletes the question, so a frozen
// copy leaves it.  Files, not a named pipe: Windows file sharing shows a pipe to other computers.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** How long the open copy may be busy before it counts as frozen. */
export const SILENT_MS = 5000;
const LOOK_MS = 200;
const PAUSE_MS = 25;

const promiseFile = (userData: string) => path.join(userData, 'open-copy');
const askFile = (userData: string) => path.join(userData, 'open-copy-ask');

/** macOS and Linux: names one process for good (a process ID alone is used again).  '' when it has ended. */
function processMark(pid: number): string {
  const r = spawnSync('ps', ['-o', 'lstart=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { ...process.env, LC_ALL: 'C' } });
  return r.status === 0 ? r.stdout.trim() : '';
}

/** What the open copy writes in its promise. */
function promiseText(): string {
  return process.platform === 'win32' ? '' : `${process.pid}\n${processMark(process.pid)}`;
}

/** False when the copy that made the promise has ended (a crash leaves the file). */
function stillRuns(userData: string, promise: string): boolean {
  if (process.platform === 'win32') {
    // Chromium holds this file open while its process lives, and lets nobody else write to it.
    try {
      fs.closeSync(fs.openSync(path.join(userData, 'lockfile'), 'r+'));
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EBUSY';
    }
  }
  const [pid, mark] = promise.split('\n');
  return !!mark && processMark(Number(pid)) === mark;
}

export interface OpenCopyAnswer {
  start(): void;
  stop(): void;
}

/** The open copy's side.  Only the copy that holds the lock may use it. */
export function openCopyAnswer(userData: string): OpenCopyAnswer {
  let timer: NodeJS.Timeout | undefined;
  const remove = (file: string) => {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* in use: the next look removes it */
    }
  };
  const look = () => {
    if (fs.existsSync(askFile(userData))) remove(askFile(userData));
  };
  return {
    start() {
      if (timer) return;
      timer = setInterval(look, LOOK_MS);
      timer.unref();
      try {
        fs.writeFileSync(promiseFile(userData), promiseText());
      } catch {
        /* no promise: a second start waits for Chromium's lock instead */
      }
    },
    /** Takes the promise back, also one that a crash left. */
    stop() {
      clearInterval(timer);
      timer = undefined;
      remove(promiseFile(userData));
    },
  };
}

/**
 * True when a copy is open and does not answer for `silentMs`.  It blocks, because the lock must be taken before Electron
 * is ready.  Any doubt (no promise, the copy ends or takes it back meanwhile, a file error) is false, and the lock decides.
 */
export function openCopyIsSilent(userData: string, o: { silentMs?: number; runs?: (userData: string, promise: string) => boolean } = {}): boolean {
  const runs = o.runs ?? stillRuns;
  try {
    if (!fs.existsSync(promiseFile(userData))) return false;
    const promise = fs.readFileSync(promiseFile(userData), 'utf8');
    if (!runs(userData, promise)) return false;
    fs.writeFileSync(askFile(userData), '');
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let waited = 0; waited < (o.silentMs ?? SILENT_MS); ) {
      const from = performance.now();
      Atomics.wait(pause, 0, 0, PAUSE_MS);
      waited += Math.min(performance.now() - from, 4 * PAUSE_MS); // a laptop that slept meanwhile is not a frozen copy
      if (!fs.existsSync(askFile(userData)) || !fs.existsSync(promiseFile(userData))) return false;
    }
    return runs(userData, promise);
  } catch {
    return false;
  }
}
