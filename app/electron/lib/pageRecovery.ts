// Brings the app page back when its renderer process ends unexpectedly.  Without this the window stays open but dead,
// with no STOP and no reason recorded.
import fs from 'node:fs';
import path from 'node:path';

/** This many reloads within the window below; one more crash asks the person instead, so a broken page never loops. */
export const MAX_RELOADS = 3;
export const RELOAD_WINDOW_MS = 60_000;

export interface PageGone {
  reason: string;
  exitCode: number;
}

export interface RecoveryPage {
  on(event: 'render-process-gone', cb: (e: unknown, details: PageGone) => void): unknown;
  isDestroyed(): boolean;
  reload(): void;
}

export interface RecoveryOptions {
  log(line: string): void;
  /** The page keeps ending: resolves to true to load it once more. */
  ask(): Promise<boolean>;
  now?: () => number;
}

export function recoverPage(page: RecoveryPage, o: RecoveryOptions): void {
  const now = o.now ?? Date.now;
  let reloads: number[] = [];
  const reload = () => {
    if (page.isDestroyed()) return;
    reloads.push(now());
    page.reload();
  };
  page.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return; // the window is closing
    reloads = reloads.filter((t) => now() - t < RELOAD_WINDOW_MS);
    const again = reloads.length < MAX_RELOADS;
    o.log(`The app page ended (${d.reason}, exit code ${d.exitCode}); ${again ? 'reloading it' : 'asking before another reload'}`);
    if (again) reload();
    else
      void o.ask().then((yes) => {
        if (!yes) return;
        reloads = [];
        reload();
      });
  });
}

/** Appends a line to <userData>/logs/app.log.  Never throws. */
export function logLine(userData: string, line: string): void {
  try {
    const dir = path.join(userData, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'app.log'), `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* a log must never stop the recovery */
  }
}
