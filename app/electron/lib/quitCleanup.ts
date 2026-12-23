// The quit waits once for work that must finish first (closing the recording file), then goes on.
export interface QuitApp {
  on(event: 'will-quit', cb: (e: { preventDefault(): void }) => void): unknown;
  quit(): void;
}

/**
 * `now` runs at each will-quit; `wait` runs once and holds the quit until it settles.  The second quit() comes in a
 * later turn: with nothing to wait for, a promise settles while Electron is still handling the first quit, and it
 * ignores a quit() made then.  Kinetic then ran on with no window, and the one-copy rule kept it from opening again.
 */
export function holdQuitFor(app: QuitApp, now: () => void, wait: () => Promise<void>): void {
  let done = false;
  app.on('will-quit', (e) => {
    now();
    if (done) return;
    done = true;
    e.preventDefault();
    void wait()
      .catch(() => {})
      .finally(() => setTimeout(() => app.quit(), 0));
  });
}
