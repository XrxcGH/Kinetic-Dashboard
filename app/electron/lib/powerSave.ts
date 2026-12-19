// The bookkeeping of the powerSaveBlocker.* channels (electron/ipc/powerSave.ts; SOLO-TESTING-SPEC §2.8, Phase B):
// keeps the display awake while a test run view is open.  Only blockers started through these channels can be stopped
// or asked about, the type is always 'prevent-display-sleep' (the renderer never picks another), the app holds at
// most POWER_SAVE_MAX at once, and every one is released when the page reloads, its renderer is gone, or its
// webContents is destroyed (the window closed).  Pure, with no electron import, so tests/solo/soloWake.test.mjs loads
// it directly.

/** The only blocker type the channels start: display sleep (it also keeps the system awake). */
export const POWER_SAVE_TYPE = 'prevent-display-sleep';

/** The most blockers the app holds at once (one per open run view; more means something leaked). */
export const POWER_SAVE_MAX = 4;

/** The part of Electron's powerSaveBlocker these channels use. */
export interface PowerSaveApi {
  start(type: typeof POWER_SAVE_TYPE): number;
  stop(id: number): unknown;
  isStarted(id: number): boolean;
}

/** The part of a WebContents the release hooks listen on. */
export interface PowerSavePage {
  on(event: string, listener: (...args: any[]) => void): unknown;
  once(event: string, listener: (...args: any[]) => void): unknown;
}

export interface PowerSaveBlocks {
  /** Starts one blocker and returns its id (refused once POWER_SAVE_MAX are held). */
  start(): number;
  /** Stops one of our blockers; an unknown or already stopped id does nothing. */
  stop(id: unknown): void;
  /** Whether one of our blockers is still blocking (false for any other id). */
  isStarted(id: unknown): boolean;
  /** Stops every blocker we hold. */
  stopAll(): void;
  /** How many blockers we hold. */
  count(): number;
}

/** A blocker id from the renderer: a non-negative integer, else an error. */
export function powerSaveId(v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Error('id must be a wake request id');
  return v;
}

export function createPowerSaveBlocks(api: PowerSaveApi): PowerSaveBlocks {
  const ids = new Set<number>();
  const release = (id: number) => {
    ids.delete(id);
    try {
      if (api.isStarted(id)) api.stop(id);
    } catch {
      /* already gone */
    }
  };
  return {
    start() {
      if (ids.size >= POWER_SAVE_MAX) throw new Error('Too many wake requests are open');
      const id = api.start(POWER_SAVE_TYPE);
      ids.add(id);
      return id;
    },
    stop(v) {
      const id = powerSaveId(v);
      if (ids.has(id)) release(id);
    },
    isStarted(v) {
      const id = powerSaveId(v);
      if (!ids.has(id)) return false;
      try {
        return api.isStarted(id);
      } catch {
        return false;
      }
    },
    stopAll() {
      for (const id of [...ids]) release(id);
    },
    count: () => ids.size,
  };
}

/**
 * Calls `release` when the page ends: a main-frame navigation to a new document (a reload included; in-page route
 * changes are not), the renderer process gone, or the webContents destroyed (the window closed).
 */
export function releaseOnPageEnd(page: PowerSavePage, release: () => void): void {
  page.on('did-start-navigation', (details?: { isMainFrame?: boolean; isSameDocument?: boolean }) => {
    if (details?.isMainFrame && !details.isSameDocument) release();
  });
  page.on('render-process-gone', () => release());
  page.once('destroyed', () => release());
}
