// The countdown hook: countdown.ts wired to the window's cancel inputs and the cues.  Used by
// TestControls and by every path that starts something timed on its own (Vision "Record in 5 s", the Color tuner's
// "Freeze in 3 s", Calibrate's "Mark in 5 s", the OpMode runner, the Pedro bridge's Continue).
//
// Nothing reaches the robot while it counts.  Any of these cancels it: any key (a modifier alone excepted, and the
// auto-repeat of a held Enter that started it), any click, gamepad X, any new gamepad press or a stick past 0.5, window
// blur, a hidden page, leaving the page, a connection change, the gate turning blocked, or unmount.  At 0 the gate is
// asked once more (focus and visibility included) and only then onFire runs.
import { useEffect, useRef, useState } from 'react';
import { useNav } from '../lib/nav';
import { useRobot } from '../robot/store';
import { createCountdown, isCountdownCancelKey, type Countdown, type CountdownClock, type CountdownSnapshot } from './countdown';
import { cancelledText, isCancelledText } from './escStop';
import { CANCELLED_TEXT, isEscKey } from './runModel';
import { getRunSettings } from './runSettings';
import { playCue, prepareCues } from './runCues';
import { markRemoteBusy, onPadEvent } from './useGamepadRemote';

export type CancelInput =
  /** repeat: the auto-repeat of a held key. */
  | { via: 'key'; key: string; repeat?: boolean }
  /** onStop: the click was on a run view's STOP button. */
  | { via: 'click'; onStop: boolean }
  /** x: the press was gamepad X. */
  | { via: 'gamepad'; x: boolean }
  | { via: 'blur' }
  | { via: 'hidden' }
  | { via: 'leave' }
  | { via: 'connection' };

/**
 * Calls onInput for every countdown cancel input while active.  The listeners are installed when `active` turns
 * true, so the click or key that started the countdown has already passed.
 */
export function useCancelInputs(active: boolean, onInput: (i: CancelInput) => void, startKey?: string | null): void {
  const cb = useRef(onInput);
  cb.current = onInput;
  const key = useRef(startKey);
  key.current = startKey;
  useEffect(() => {
    if (!active) return;
    const fire = (i: CancelInput) => cb.current(i);
    const onKey = (e: KeyboardEvent) => {
      if (isCountdownCancelKey(e, key.current)) fire({ via: 'key', key: e.key, ...(e.repeat ? { repeat: true } : {}) });
    };
    const onPointer = (e: Event) => {
      const t = e.target as Element | null;
      fire({ via: 'click', onStop: !!(t && typeof t.closest === 'function' && t.closest('[data-run-stop]')) });
    };
    const onBlur = () => fire({ via: 'blur' });
    const onVis = () => {
      if (document.visibilityState === 'hidden') fire({ via: 'hidden' });
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    const unNav = useNav.subscribe((s, prev) => {
      if (s.page !== prev.page) fire({ via: 'leave' });
    });
    const unRobot = useRobot.subscribe((s, prev) => {
      if (s.status !== prev.status || s.source !== prev.source || s.competitionLocal !== prev.competitionLocal) fire({ via: 'connection' });
    });
    const unPad = onPadEvent((e) => {
      if (e.type === 'press' || e.type === 'stick' || e.type === 'x' || e.type === 'chord') fire({ via: 'gamepad', x: e.type === 'x' || (e.type === 'press' && e.button === 'x') });
    });
    const unBusy = markRemoteBusy();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      unNav();
      unRobot();
      unPad();
      unBusy();
    };
  }, [active]);
}

const browserClock: CountdownClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface CountdownStart {
  /** Whole seconds (0 asks the gate and fires at once). */
  seconds: number;
  /** Why it may not fire now: re-checked every second and at 0 (include the focus check, startFocusOk). */
  gate(): string | null;
  onFire(): void;
  /** What will start ("Forward ramp"): the run view's title. */
  label: string;
  /** The one instruction line ("Stand back"). */
  instruction?: string;
  /** The key that started it (Enter): its auto-repeat does not cancel. */
  startKey?: string | null;
  /** It was cancelled (an input, the gate, or unmount). */
  onCancel?(reason: string): void;
  /** Play the ticks and the go cue (default true). */
  cues?: boolean;
  /**
   * A cancel input that arrived after it fired, while its listeners were still installed (until React commits): the
   * owner treats it as a stop input of the run it just started, so a stop pressed at 0 is never lost.
   */
  onInputAfterFire?(i: CancelInput): void;
}

export interface CountdownApi extends CountdownSnapshot {
  label: string;
  instruction: string | undefined;
  /** Starts it; false when the gate refused at once (then state is cancelled with the reason). */
  start(o: CountdownStart): boolean;
  cancel(reason?: string): void;
  /** Back to idle (after the run view showed the result). */
  reset(): void;
}

export function useCountdown(): CountdownApi {
  const ref = useRef<Countdown | null>(null);
  if (!ref.current) ref.current = createCountdown(browserClock);
  const cd = ref.current;
  const [snap, setSnap] = useState<CountdownSnapshot>(() => cd.get());
  const [meta, setMeta] = useState<{ label: string; instruction?: string; startKey?: string | null }>({ label: '' });
  const afterFire = useRef<((i: CancelInput) => void) | null>(null);
  useEffect(() => cd.subscribe(setSnap), [cd]);
  // Unmount cancels (leaving the page or closing the card).
  useEffect(
    () => () => {
      cd.cancel(CANCELLED_TEXT);
      cd.dispose();
    },
    [cd],
  );
  useCancelInputs(
    snap.state === 'counting',
    (i) => {
      if (cd.cancel(cancelledText(i.via === 'key' && isEscKey(i.key)))) return;
      if (cd.get().state === 'fired') afterFire.current?.(i);
    },
    meta.startKey,
  );

  return {
    ...snap,
    label: meta.label,
    instruction: meta.instruction,
    start(o) {
      const settings = getRunSettings();
      const cues = o.cues !== false;
      if (cues) prepareCues(settings);
      setMeta({ label: o.label, instruction: o.instruction, startKey: o.startKey ?? null });
      afterFire.current = o.onInputAfterFire ?? null;
      return cd.start({
        seconds: o.seconds,
        gate: o.gate,
        onTick: (left, last) => {
          if (cues) playCue(last ? 'tickLast' : 'tick', getRunSettings(), left);
        },
        onFire: () => {
          if (cues) playCue('go', getRunSettings());
          o.onFire();
        },
        onCancel: (reason) => {
          if (cues) playCue(isCancelledText(reason) ? 'stopped' : 'fault', getRunSettings());
          o.onCancel?.(reason);
        },
      });
    },
    cancel(reason = CANCELLED_TEXT) {
      cd.cancel(reason);
    },
    reset() {
      cd.reset();
    },
  };
}
