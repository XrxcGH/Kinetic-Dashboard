// Follows the main process's long-running processes ('proc.output' / 'proc.exit' events) by id.
// Output that arrives before the caller knows the id is buffered, so no line is ever lost.
import type { ProcExitEvent, ProcHandle, ProcOutputEvent } from '@shared/ipc';
import { onNative } from '../../lib/ipc';

interface Sub {
  onOutput(e: ProcOutputEvent): void;
  resolve(e: ProcExitEvent): void;
}
const subs = new Map<string, Sub>();
const early = new Map<string, { out: ProcOutputEvent[]; exit?: ProcExitEvent; at: number }>();
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  onNative('proc.output', (e) => {
    const s = subs.get(e.id);
    if (s) s.onOutput(e);
    else {
      const b = early.get(e.id) ?? { out: [], at: Date.now() };
      if (b.out.length < 5000) b.out.push(e);
      early.set(e.id, b);
    }
  });
  onNative('proc.exit', (e) => {
    const s = subs.get(e.id);
    if (s) {
      subs.delete(e.id);
      s.resolve(e);
    } else {
      const b = early.get(e.id) ?? { out: [], at: Date.now() };
      b.exit = e;
      early.set(e.id, b);
    }
    // forget stale buffers of processes nobody followed
    for (const [id, b] of early) if (Date.now() - b.at > 60_000) early.delete(id);
  });
}

/**
 * Starts a process with `start()` and streams its output to `onOutput` until it exits.
 * `onStart` receives the id (for Cancel).  Resolves with the exit event; rejects only if start() fails.
 */
export async function followProc(
  start: () => Promise<ProcHandle>,
  onOutput: (e: ProcOutputEvent) => void,
  onStart?: (id: string) => void,
): Promise<ProcExitEvent> {
  install();
  const handle = await start();
  onStart?.(handle.id);
  return new Promise<ProcExitEvent>((resolve) => {
    const b = early.get(handle.id);
    early.delete(handle.id);
    for (const e of b?.out ?? []) onOutput(e);
    if (b?.exit) {
      resolve(b.exit);
      return;
    }
    subs.set(handle.id, { onOutput, resolve });
  });
}

// Install as soon as the module loads so events from a process started elsewhere are buffered too.
install();
