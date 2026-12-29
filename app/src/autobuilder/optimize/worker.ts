// The path optimizer's Web Worker.  One search per worker: client.ts starts a new one each time, and Cancel ends it.
//   page -> worker  { type: 'run', req }, then maybe { type: 'finish' } (answer with the best so far)
//   worker -> page  { type: 'ready' }, { type: 'progress', progress }, { type: 'result', result }
import { optimizeInSlices } from './optimize.ts';
import type { OptimizeProgress, OptimizeRequest, OptimizeResult } from './types.ts';

export type OptimizeJob = { type: 'run'; req: OptimizeRequest } | { type: 'finish' };
export type OptimizeReply = { type: 'ready' } | { type: 'progress'; progress: OptimizeProgress } | { type: 'result'; result: OptimizeResult };

interface WorkerScope {
  postMessage(message: OptimizeReply): void;
  addEventListener(type: 'message', listener: (e: MessageEvent<OptimizeJob>) => void): void;
}
const scope = globalThis as unknown as Partial<WorkerScope> & { importScripts?: unknown; document?: unknown };

// Only inside a worker (see field/3d/import/meshWorker.ts).
if (typeof scope.importScripts === 'function' && scope.document === undefined && typeof scope.addEventListener === 'function') {
  const ws = scope as WorkerScope;
  let finish = false;
  ws.addEventListener('message', (e) => {
    if (e.data?.type === 'finish') finish = true;
    else if (e.data?.type === 'run') {
      void optimizeInSlices(e.data.req, { onProgress: (progress) => ws.postMessage({ type: 'progress', progress }), stop: () => finish }).then((result) =>
        ws.postMessage({ type: 'result', result }),
      );
    }
  });
  ws.postMessage({ type: 'ready' });
}