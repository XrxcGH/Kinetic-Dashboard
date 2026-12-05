// Production smoke mode: proves a packaged build starts and loads its page (release.yml runs it on the Windows and Mac
// builds through scripts/smoke-run.mjs).
//
//   KINETIC_SMOKE=1 <Kinetic executable>
//
// Exit code 0 once the main window's page has loaded ('did-finish-load'); exit code 1 when the page fails to load,
// the renderer process dies, or nothing happens within 60 seconds.  Without KINETIC_SMOKE=1 this does nothing.
// app.exit() ends at once: no before-quit work and no window-close bookkeeping (saved bounds) during a smoke run.
import type { BrowserWindow } from 'electron';

export const SMOKE_ENV = 'KINETIC_SMOKE';
export const SMOKE_TIMEOUT_MS = 60_000;

/** What the smoke watch needs from Electron's app (app.exit), so tests can pass a fake. */
export interface SmokeApp {
  exit(code?: number): void;
}

export interface SmokeOptions {
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  log?: (line: string) => void;
}

let watching = false;

/** True when this run is a smoke run (KINETIC_SMOKE=1). */
export function isSmokeRun(env: Record<string, string | undefined> = process.env): boolean {
  return env[SMOKE_ENV] === '1';
}

/**
 * Watches the main window in a smoke run and exits with the result.  Only the first window is watched (macOS can open
 * a second one from the Dock).  Returns true when it started watching.
 */
export function startSmokeWatch(win: BrowserWindow, app: SmokeApp, opts: SmokeOptions = {}): boolean {
  if (watching || !isSmokeRun(opts.env)) return false;
  watching = true;
  const log = opts.log ?? ((line: string) => console.log(line));
  let done = false;
  const finish = (code: number, why: string) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    log(`[smoke] ${code === 0 ? 'ok' : 'failed'}: ${why}`);
    app.exit(code);
  };
  const timeoutMs = opts.timeoutMs ?? SMOKE_TIMEOUT_MS;
  const timer = setTimeout(() => finish(1, `the main window did not finish loading within ${timeoutMs / 1000} s`), timeoutMs);
  const contents = win.webContents;
  contents.once('did-finish-load', () => finish(0, 'the main window finished loading'));
  contents.on('did-fail-load', (_e, errorCode, errorDescription, url, isMainFrame) => {
    if (isMainFrame) finish(1, `the main window failed to load ${url}: ${errorDescription} (${errorCode})`);
  });
  contents.on('render-process-gone', (_e, details) => finish(1, `the renderer process is gone (${details.reason}, exit code ${details.exitCode})`));
  return true;
}

/** Tests only: forget the watched window. */
export function resetSmokeWatchForTests(): void {
  watching = false;
}
