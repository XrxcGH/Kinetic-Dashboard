// One copy of Kinetic per user data folder.  Two copies each keep the whole layout and settings in memory, so the last
// one to save silently undid the other's changes.  The lock belongs to the user data folder: a copy started with another
// --user-data-dir runs beside this one.
export interface InstanceApp {
  requestSingleInstanceLock(): boolean;
  on(event: 'second-instance', cb: () => void): unknown;
  exit(code?: number): void;
}

export interface InstanceWindow {
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
}

/** A copy that is well answers at once; Electron waits 20 s for one that does not. */
const FROZEN_MS = 10_000;

/**
 * True when this copy may run.  Otherwise the copy that is already open comes to the front, and this one ends at once:
 * exit(), not quit(), because the will-quit cleanup deletes the temporary files that both copies share.  `frozen` tells the
 * person when the open copy did not answer.  `silent` finds that out in seconds, before the lock, which takes 20 s.
 */
export function claimSingleInstance(app: InstanceApp, o: { skip: boolean; window(): InstanceWindow | null; log(line: string): void; silent(): boolean; frozen(): void; now?: () => number }): boolean {
  if (o.skip) return true;
  if (o.silent()) {
    o.log('Kinetic is already open with this data folder and does not answer; this copy ended');
    o.frozen();
    app.exit(0);
    return false;
  }
  const now = o.now ?? (() => performance.now());
  const asked = now();
  if (!app.requestSingleInstanceLock()) {
    o.log('Kinetic is already open with this data folder; this copy ended');
    if (now() - asked > FROZEN_MS) o.frozen();
    app.exit(0);
    return false;
  }
  app.on('second-instance', () => {
    const win = o.window();
    if (!win) return; // still starting (its window comes by itself) or already quitting
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  return true;
}
