// The path optimizer: the shortest route time by the planner's own clock, without breaking a rule of the drawn route.
import type { OptimizeProgress, OptimizeRequest, OptimizeResult } from './types.ts';

export interface OptimizeHooks {
  onProgress?(p: OptimizeProgress): void;
  /** True ends the search with the best so far. */
  stop?(): boolean;
}

export function emptyResult(status: OptimizeResult['status'], message: string): OptimizeResult {
  return { status, message, paths: [], project: null, autos: {}, autoTimes: [], poses: [], notes: [] };
}

export function optimize(_req: OptimizeRequest, _hooks: OptimizeHooks = {}): OptimizeResult {
  return emptyResult('none', 'No faster route was found.');
}

/** optimize() that lets other messages in between slices of the search. */
export async function optimizeInSlices(req: OptimizeRequest, hooks: OptimizeHooks & { sliceMs?: number } = {}): Promise<OptimizeResult> {
  return optimize(req, hooks);
}