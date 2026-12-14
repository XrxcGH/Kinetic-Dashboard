// A bounded sequence of runs from one click (SOLO-TESTING-SPEC §2.2, §3): Mechanisms' "Measure automatically" (a slow
// ramp, then a quick step each way).  It starts run 1 through its card's startRef (the same path as a click), waits for
// its end, and starts the next run only when the previous one ended DONE; any other end (STOPPED from any stop, the
// heartbeat timeout, FAULT including a time cap, the watchdog, a refused start, a cancelled countdown) cancels the rest
// and says which run ended it.  Every run after the first starts with a countdown of at least gapS seconds (the card's
// own countdown, with its full cancel list); each run keeps its own robot cap.  A step can ask for a pause before it (an
// arm that rests at its lower soft limit must be raised by hand before the quick step down): the sequence then waits,
// still running, with the pause line as its message, until resume() starts that run (with its countdown) or cancel()
// ends it; useRunSequence ends it on STOP or Esc during the pause.  The owner cancels it on unmount.
// createRunSequence is pure (node tests load it through a bundle); useRunSequence wires it to React.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { isEscKey, type RunEnd, type StartSource } from './runModel';

/** A programmatic start (TestControls startRef): returns why it was refused, or null when it started (or counts down). */
export type StartFn = (source: StartSource, opts?: { minCountdownS?: number; pad?: 1 | 2 }) => string | null;

export const SEQUENCE_GAP_S = 3;

export type SequenceState = 'idle' | 'running' | 'finished' | 'cancelled';

export interface SequenceSnapshot {
  state: SequenceState;
  /** The run under way or the one that ended the sequence (0-based); -1 before the start. */
  index: number;
  total: number;
  /** What happened, in words ("Run 2 of 3 (Quick step up) stopped, so the rest did not run."); null while idle. */
  message: string | null;
  /** Waiting before run `index` for the person (the message is the pause line); resume() starts it. */
  paused: boolean;
}

export interface RunSequence {
  get(): SequenceSnapshot;
  subscribe(fn: (s: SequenceSnapshot) => void): () => void;
  /** Starts run 1; false when it was refused (the sequence is then cancelled). */
  start(): boolean;
  /** Run `index` ended this way; a refused start's reason (the robot's own sentence) is added to the message. */
  ended(index: number, end: RunEnd, reason?: string | null): void;
  /** Cancels the rest (any cancel input between runs, leaving the page, unmount). */
  cancel(reason?: string): void;
  /** Starts the run the sequence paused before; false when it is not paused or that start was refused. */
  resume(): boolean;
}

const END_WORDS: Record<Exclude<RunEnd, 'done'>, string> = {
  stopped: 'stopped',
  fault: 'ended with a fault',
  cancelled: 'was canceled before it started',
  refused: 'could not start',
};

export function createRunSequence(
  labels: readonly string[],
  startStep: (index: number, minCountdownS: number) => string | null,
  gapS = SEQUENCE_GAP_S,
  /** The line to pause on before run `index` (after the run before it ended DONE), or null to go straight on. */
  pauseBefore?: (index: number) => string | null | undefined,
): RunSequence {
  const total = labels.length;
  let snap: SequenceSnapshot = { state: 'idle', index: -1, total, message: null, paused: false };
  const subs = new Set<(s: SequenceSnapshot) => void>();
  const set = (p: Partial<SequenceSnapshot>) => {
    snap = { ...snap, ...p };
    for (const fn of subs) fn(snap);
  };
  const name = (i: number) => `Run ${i + 1} of ${total} (${labels[i]})`;

  function run(i: number): boolean {
    set({ state: 'running', index: i, message: `${name(i)}.`, paused: false });
    const why = startStep(i, i === 0 ? 0 : gapS);
    if (why) {
      stopAt(i, 'refused', why);
      return false;
    }
    return true;
  }
  function stopAt(i: number, end: Exclude<RunEnd, 'done'>, detail?: string) {
    const rest = i < total - 1 ? ', so the rest did not run' : '';
    set({ state: 'cancelled', index: i, message: `${name(i)} ${END_WORDS[end]}${rest}.${detail ? ` ${detail}` : ''}`, paused: false });
  }

  return {
    get: () => snap,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    start() {
      if (snap.state === 'running' || total === 0) return false;
      return run(0);
    },
    ended(index, end, reason) {
      if (snap.state !== 'running' || index !== snap.index) return;
      // the paused-for run was started from its own card instead of Continue: its end counts as usual
      if (snap.paused) set({ paused: false });
      if (end !== 'done') {
        stopAt(index, end, end === 'refused' ? (reason ?? undefined) : undefined);
        return;
      }
      if (index >= total - 1) {
        set({ state: 'finished', message: total === 1 ? 'The run finished.' : `All ${total} runs finished.` });
        return;
      }
      const line = pauseBefore?.(index + 1);
      if (line) {
        set({ index: index + 1, message: line, paused: true });
        return;
      }
      run(index + 1);
    },
    cancel(reason) {
      if (snap.state !== 'running') return;
      // paused: the run it waited for never started, so it is part of the rest
      const rest = snap.paused || snap.index < total - 1 ? ' The rest did not run.' : '';
      set({ state: 'cancelled', message: `${reason ?? 'Canceled.'}${rest}`, paused: false });
    },
    resume() {
      if (snap.state !== 'running' || !snap.paused) return false;
      return run(snap.index);
    },
  };
}

export interface RunSequenceStep {
  startRef: MutableRefObject<StartFn | null>;
  label: string;
  /** Pause before this run with this line until resume() (the Continue button); omitted or null = no pause. */
  pause?: string | null;
}

export interface RunSequenceApi extends SequenceSnapshot {
  /** One click: starts run 1 (returns false when refused). */
  start(): boolean;
  cancel(reason?: string): void;
  /** Starts the run it paused before (Continue). */
  resume(): boolean;
  /** Wire each step's TestControls onEnded here: onEnded={(e, why) => seq.ended(i, e, why)}. */
  ended(index: number, end: RunEnd, reason?: string | null): void;
}

/** React: a run sequence over the steps' start refs, cancelled on unmount. */
export function useRunSequence(steps: readonly RunSequenceStep[], opts: { gapS?: number } = {}): RunSequenceApi {
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const seqRef = useRef<RunSequence | null>(null);
  const key = steps.map((s) => s.label).join('\n');
  const gapS = opts.gapS ?? SEQUENCE_GAP_S;
  const [snap, setSnap] = useState<SequenceSnapshot>({ state: 'idle', index: -1, total: steps.length, message: null, paused: false });
  useEffect(() => {
    const seq = createRunSequence(
      key ? key.split('\n') : [],
      (i, minCountdownS) => {
        const fn = stepsRef.current[i]?.startRef.current;
        return fn ? fn('laptop', { minCountdownS }) : 'That run is not ready.';
      },
      gapS,
      (i) => stepsRef.current[i]?.pause ?? null,
    );
    seqRef.current = seq;
    setSnap(seq.get());
    const unsub = seq.subscribe(setSnap);
    return () => {
      seq.cancel('Canceled: you left the page.');
      unsub();
      if (seqRef.current === seq) seqRef.current = null;
    };
  }, [key, gapS]);
  // While paused, STOP (any STOP button) or Esc ends the sequence.  A run view still open from the run before takes its
  // own key (any key closes it), so Esc counts only once it has closed.
  const paused = snap.state === 'running' && snap.paused;
  useEffect(() => {
    if (!paused || typeof window === 'undefined') return;
    const viewOpen = () => !!document.querySelector('[data-run-overlay]');
    const onKey = (e: KeyboardEvent) => {
      if (isEscKey(e.key) && !viewOpen()) seqRef.current?.cancel();
    };
    const onPointer = (e: Event) => {
      const t = e.target as Element | null;
      if (t && typeof t.closest === 'function' && t.closest('.btn.stop')) seqRef.current?.cancel();
    };
    // pointerdown for a mouse or touch; click too, for a STOP pressed with Enter or Space (that sends no pointerdown)
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('click', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('click', onPointer, true);
    };
  }, [paused]);
  return {
    ...snap,
    start: () => seqRef.current?.start() ?? false,
    cancel: (reason) => seqRef.current?.cancel(reason),
    resume: () => seqRef.current?.resume() ?? false,
    ended: (index, end, reason) => seqRef.current?.ended(index, end, reason),
  };
}
