// One animation-frame loop shared by every running KineticLoader: it runs only while at least one loader needs frames
// (visible, not settled, motion allowed) and stops as soon as the last one leaves.  No DOM here beyond the frame
// functions it is given, so tests drive it with a fake clock.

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
