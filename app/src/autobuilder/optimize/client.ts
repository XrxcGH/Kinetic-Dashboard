// Runs the path optimizer beside the page.  When the worker cannot load, the search runs in the page in short slices, so
// the window still answers.
import { emptyResult, optimizeInSlices } from './optimize.ts';
import type { OptimizeProgress, OptimizeRequest, OptimizeResult, OptimizeRun } from './types.ts';
import type { OptimizeJob, OptimizeReply } from './worker.ts';

/** Starts a search.  `done` never rejects; after cancel() it answers status 'none' with the message "Canceled". */
export function startOptimize(req: OptimizeRequest, onProgress: (p: OptimizeProgress) => void): OptimizeRun {
  let worker: Worker | null = null;
  let ready = false;
  let ended = false;
  let finish = false;
  let settle: (r: OptimizeResult) => void = () => {};
  const done = new Promise<OptimizeResult>((resolve) => (settle = resolve));
  const end = (r: OptimizeResult) => {
    if (ended) return;
    ended = true;
    worker?.terminate();
    worker = null;
    settle(r);
  };
  const progress = (p: OptimizeProgress) => {
    if (!ended) onProgress(p);
  };
  const runHere = () => {
    worker?.terminate();
    worker = null;
    void optimizeInSlices(req, { onProgress: progress, stop: () => finish || ended, sliceMs: 10 }).then(end);
  };
  const send = (w: Worker, job: OptimizeJob) => w.postMessage(job);

  try {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'Kinetic path optimizer' });
    worker = w;
    w.onmessage = (e: MessageEvent<OptimizeReply>) => {
      if (e.data.type === 'ready') ready = true;
      else if (e.data.type === 'progress') progress(e.data.progress);
      else end(e.data.result);
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (ended) return;
      if (ready) end(emptyResult('error', 'The search stopped because of an error. Try again.'));
      else runHere();
    };
    send(w, { type: 'run', req });
  } catch {
    runHere();
  }
  return {
    done,
    finishNow() {
      finish = true;
      if (worker) send(worker, { type: 'finish' });
    },
    cancel() {
      end(emptyResult('none', 'Canceled'));
    },
  };
}