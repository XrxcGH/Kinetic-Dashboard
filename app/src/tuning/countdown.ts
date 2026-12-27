// The countdown before a powered run: a pure state machine (idle, counting, fired, cancelled)
// with an injected clock.  Nothing is sent to the robot while it counts; at 0 it asks the gate once more (connection,
// OpMode, fault, battery, competition, replay, the page's own reason, and window focus) and only fires when the gate
// says null.  A countdown that wakes too late (the computer or Kinetic stood still) is cancelled too: the person near the
// robot could not see it count, and a stop pressed meanwhile may still be waiting.  useCountdown.ts wires it to the window's cancel inputs and the cues.
// Pure: node tests load it directly (relative .ts imports only).
import { COUNTDOWN_PAUSED, isModifierKey } from './runModel.ts';

export type CountdownState = 'idle' | 'counting' | 'fired' | 'cancelled';

/**
 * How late (ms) one of its timers may wake.  Chromium wakes the timers of a hidden or minimized window once a second, so
 * a healthy countdown there wakes about 1 s late (1.08 s at most, measured).
 */
export const COUNTDOWN_LATE_MS = 1500;
/** By the wall clock only a longer gap counts: it can be set while the app runs, but performance.now() can stand still in a sleep. */
const SLEEP_MS = 5000;

export interface CountdownClock {
  /** A clock that only goes forward. */
  now(): number;
  /** The time of day (ms). */
  wall(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

/** The clock of every countdown in the app. */
export const browserClock: CountdownClock = {
  now: () => performance.now(),
  wall: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** When a timer is due, by both clocks. */
interface Due {
  now: number;
  wall: number;
}
const dueIn = (clock: CountdownClock, ms: number): Due => ({ now: clock.now() + ms, wall: clock.wall() + ms });
/** Whether it is so late now that the computer or Kinetic stood still. */
const tooLate = (clock: CountdownClock, due: Due): boolean => clock.now() - due.now > COUNTDOWN_LATE_MS || clock.wall() - due.wall > SLEEP_MS;

/** Notices a pause of the computer or Kinetic from now until stop(), for a wait that is not a countdown. */
export function watchPause(clock: CountdownClock = browserClock): { paused(): boolean; stop(): void } {
  let was = false;
  let due: Due;
  let timer: unknown;
  // Asked too, not only timed: what waits for the pause's end can run before this timer does.
  const paused = () => (was ||= tooLate(clock, due));
  const arm = () => {
    due = dueIn(clock, 100);
    timer = clock.setTimeout(() => {
      paused();
      arm();
    }, 100);
  };
  arm();
  return { paused, stop: () => clock.clearTimeout(timer) };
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
  /** Called once when it is cancelled (by cancel(), by the gate, or because it woke too late). */
  onCancel?(reason: string): void;
}

export interface CountdownSnapshot {
  state: CountdownState;
  secondsLeft: number;
  /** Why it was cancelled (the cancel reason, the gate's reason, or COUNTDOWN_PAUSED); null otherwise. */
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
  let due: Due = { now: 0, wall: 0 };
  const subs = new Set<(s: CountdownSnapshot) => void>();

  function set(p: Partial<CountdownSnapshot>) {
    snap = { ...snap, ...p };
    for (const fn of subs) fn(snap);
  }
  function clear() {
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
  }
  function arm(ms: number) {
    due = dueIn(clock, ms);
    timer = clock.setTimeout(step, ms);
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
    if (tooLate(clock, due)) {
      finishCancel(COUNTDOWN_PAUSED);
      return;
    }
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
    arm(Math.max(1, untilNext));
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
      arm(1000);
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
 * Whether a keydown cancels a countdown: any key except a modifier alone, and except the auto-repeat of the key
 * that started it (a held Enter); a new press of that key does cancel.
 */
export function isCountdownCancelKey(e: { key: string; repeat?: boolean }, startKey?: string | null): boolean {
  if (isModifierKey(e.key)) return false;
  if (e.repeat && startKey && e.key === startKey) return false;
  return true;
}
