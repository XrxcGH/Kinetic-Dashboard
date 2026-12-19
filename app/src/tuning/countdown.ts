// The countdown before a powered run (SOLO-TESTING-SPEC §2.3): a pure state machine (idle, counting, fired, cancelled)
// with an injected clock.  Nothing is sent to the robot while it counts; at 0 it asks the gate once more (connection,
// OpMode, fault, battery, competition, replay, the page's own reason, and window focus) and only fires when the gate
// says null.  useCountdown.ts wires it to the window's cancel inputs and the cues.
// Pure: node tests load it directly (relative .ts imports only).
import { isModifierKey } from './runModel.ts';

export type CountdownState = 'idle' | 'counting' | 'fired' | 'cancelled';

export interface CountdownClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

export interface CountdownStartOptions {
  /** Whole seconds; 0 checks the gate and fires at once. */
  seconds: number;
  /** Why it may not fire now (re-checked every second and at 0), or null. */
  gate(): string | null;
  /** Called once, at 0, after the gate said null. */
  onFire(): void;
  /** Each second while counting: the seconds left (3, 2, 1) and whether it is the last one. */
  onTick?(secondsLeft: number, last: boolean): void;
  /** Called once when it is cancelled (by cancel() or by the gate). */
  onCancel?(reason: string): void;
}

export interface CountdownSnapshot {
  state: CountdownState;
  secondsLeft: number;
  /** Why it was cancelled (the cancel reason or the gate's reason); null otherwise. */
  reason: string | null;
}

export interface Countdown {
  get(): CountdownSnapshot;
  subscribe(fn: (s: CountdownSnapshot) => void): () => void;
  /** Starts counting (a running countdown is cancelled first).  Returns false when the gate refused at once. */
  start(opts: CountdownStartOptions): boolean;
  /** Cancels a running countdown; does nothing otherwise.  Returns whether it cancelled one. */
  cancel(reason: string): boolean;
  /** Back to idle (after showing the result). */
  reset(): void;
  dispose(): void;
}

export function createCountdown(clock: CountdownClock): Countdown {
  let snap: CountdownSnapshot = { state: 'idle', secondsLeft: 0, reason: null };
  let opts: CountdownStartOptions | null = null;
  let timer: unknown = null;
  let endAt = 0;
  const subs = new Set<(s: CountdownSnapshot) => void>();

  function set(p: Partial<CountdownSnapshot>) {
    snap = { ...snap, ...p };
    for (const fn of subs) fn(snap);
  }
  function clear() {
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
  }
  function finishCancel(reason: string) {
    clear();
    const o = opts;
    opts = null;
    set({ state: 'cancelled', reason });
    o?.onCancel?.(reason);
  }
  function fire() {
    const o = opts;
    if (!o) return;
    const why = o.gate();
    if (why) {
      finishCancel(why);
      return;
    }
    clear();
    opts = null;
    set({ state: 'fired', secondsLeft: 0, reason: null });
    o.onFire();
  }
  function step() {
    timer = null;
    if (!opts || snap.state !== 'counting') return;
    const left = Math.max(0, Math.ceil((endAt - clock.now()) / 1000 - 1e-6));
    if (left <= 0) {
      fire();
      return;
    }
    const why = opts.gate();
    if (why) {
      finishCancel(why);
      return;
    }
    if (left !== snap.secondsLeft) {
      set({ secondsLeft: left });
      opts.onTick?.(left, left === 1);
    }
    // the next whole second
    const untilNext = endAt - clock.now() - (left - 1) * 1000;
    timer = clock.setTimeout(step, Math.max(1, untilNext));
  }

  return {
    get: () => snap,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    start(o) {
      if (snap.state === 'counting') finishCancel('Restarted.');
      clear();
      opts = o;
      const seconds = Math.max(0, Math.round(Number.isFinite(o.seconds) ? o.seconds : 0));
      if (seconds === 0) {
        set({ state: 'counting', secondsLeft: 0, reason: null });
        fire();
        return snap.state === 'fired';
      }
      const why = o.gate();
      if (why) {
        set({ state: 'counting', secondsLeft: seconds, reason: null });
        finishCancel(why);
        return false;
      }
      endAt = clock.now() + seconds * 1000;
      set({ state: 'counting', secondsLeft: seconds, reason: null });
      o.onTick?.(seconds, seconds === 1);
      timer = clock.setTimeout(step, 1000);
      return true;
    },
    cancel(reason) {
      if (snap.state !== 'counting') return false;
      finishCancel(reason);
      return true;
    },
    reset() {
      clear();
      opts = null;
      set({ state: 'idle', secondsLeft: 0, reason: null });
    },
    dispose() {
      clear();
      opts = null;
      subs.clear();
    },
  };
}

// ------------------------------------------------------------------------------------------------ cancel inputs

/**
 * Whether a keydown cancels a countdown (§2.3): any key except a modifier alone, and except the auto-repeat of the key
 * that started it (a held Enter); a new press of that key does cancel.
 */
export function isCountdownCancelKey(e: { key: string; repeat?: boolean }, startKey?: string | null): boolean {
  if (isModifierKey(e.key)) return false;
  if (e.repeat && startKey && e.key === startKey) return false;
  return true;
}
