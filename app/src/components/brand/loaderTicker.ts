// One animation-frame loop shared by every running KineticLoader: it runs only while at least one loader needs frames
// (visible, not settled, motion allowed) and stops as soon as the last one leaves.  Also the reveal gate that holds a
// full loader back for its first LOADER_DELAY_MS.  No DOM here beyond the functions they are given, so tests drive
// them with a fake clock.

/** Called once per frame with the seconds since the last frame; return false to stop getting frames. */
export type FrameFn = (dt: number) => boolean;

export interface Ticker {
  /** Starts frames for fn; returns the function that stops them (safe to call twice). */
  add(fn: FrameFn): () => void;
  /** How many loaders get frames now. */
  size(): number;
  /** True while a frame is requested. */
  running(): boolean;
}

export function createTicker(raf: (cb: (now: number) => void) => number, caf: (id: number) => void, now: () => number): Ticker {
  const subs = new Set<FrameFn>();
  let id = 0;
  let last = 0;
  const tick = (t: number) => {
    id = 0;
    const dt = Math.max(0, (t - last) / 1000);
    last = t;
    for (const fn of [...subs]) if (subs.has(fn) && !fn(dt)) subs.delete(fn);
    if (subs.size) id = raf(tick);
  };
  return {
    add(fn) {
      subs.add(fn);
      if (!id) {
        last = now();
        id = raf(tick);
      }
      return () => {
        subs.delete(fn);
        if (!subs.size && id) {
          caf(id);
          id = 0;
        }
      };
    },
    size: () => subs.size,
    running: () => id !== 0,
  };
}

export interface RevealGate {
  /** true once the loader may show. */
  shown(): boolean;
  /** Shows it now (the work finished during the wait: the settled logo, never a half-drawn trace). */
  showNow(): void;
  /** Drops the pending timer (unmount). */
  dispose(): void;
}

/**
 * Holds a full loader hidden for delayMs, then calls onShow once.  delayMs <= 0 shows at once (onShow is not called:
 * the caller draws as usual).
 */
export function createRevealGate(
  delayMs: number,
  onShow: () => void,
  setTimer: (fn: () => void, ms: number) => number,
  clearTimer: (id: number) => void,
): RevealGate {
  let shown = !(delayMs > 0);
  let id: number | null = null;
  const show = () => {
    if (shown) return;
    if (id != null) clearTimer(id);
    id = null;
    shown = true;
    onShow();
  };
  if (!shown) id = setTimer(show, delayMs);
  return {
    shown: () => shown,
    showNow: show,
    dispose() {
      if (id != null) clearTimer(id);
      id = null;
    },
  };
}
