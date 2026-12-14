// A bounded sequence of runs from one click (SOLO-TESTING-SPEC §2.2, §3): Mechanisms' "Measure automatically" (a slow
// ramp, then a quick step each way).  It starts run 1 through its card's startRef (the same path as a click), waits for
// its end, and starts the next run only when the previous one ended DONE; any other end (STOPPED from any stop, the
// heartbeat timeout, FAULT including a time cap, the watchdog, a refused start, a cancelled countdown) cancels the rest
// and says which run ended it.  Every run after the first starts with a countdown of at least gapS seconds (the card's
// own countdown, with its full cancel list); each run keeps its own robot cap.  The owner cancels it on unmount.
// createRunSequence is pure (node tests load it through a bundle); useRunSequence wires it to React.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { RunEnd, StartSource } from './runModel';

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
}

const END_WORDS: Record<Exclude<RunEnd, 'done'>, string> = {
  stopped: 'stopped',
  fault: 'ended with a fault',
  cancelled: 'was canceled before it started',
  refused: 'could not start',
};

export function createRunSequence(labels: readonly string[], startStep: (index: number, minCountdownS: number) => string | null, gapS = SEQUENCE_GAP_S): RunSequence {
  const total = labels.length;
  let snap: SequenceSnapshot = { state: 'idle', index: -1, total, message: null };
  const subs = new Set<(s: SequenceSnapshot) => void>();
  const set = (p: Partial<SequenceSnapshot>) => {
    snap = { ...snap, ...p };
    for (const fn of subs) fn(snap);
  };
  const name = (i: number) => `Run ${i + 1} of ${total} (${labels[i]})`;

  function run(i: number): boolean {
    set({ state: 'running', index: i, message: `${name(i)}.` });
    const why = startStep(i, i === 0 ? 0 : gapS);
    if (why) {
      stopAt(i, 'refused', why);
      return false;
    }
    return true;
  }
  function stopAt(i: number, end: Exclude<RunEnd, 'done'>, detail?: string) {
    const rest = i < total - 1 ? ', so the rest did not run' : '';
    set({ state: 'cancelled', index: i, message: `${name(i)} ${END_WORDS[end]}${rest}.${detail ? ` ${detail}` : ''}` });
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
      if (end !== 'done') {
        stopAt(index, end, end === 'refused' ? (reason ?? undefined) : undefined);
        return;
      }
      if (index >= total - 1) {
        set({ state: 'finished', message: total === 1 ? 'The run finished.' : `All ${total} runs finished.` });
        return;
      }
      run(index + 1);
    },
    cancel(reason) {
      if (snap.state !== 'running') return;
      const rest = snap.index < total - 1 ? ' The rest did not run.' : '';
      set({ state: 'cancelled', message: `${reason ?? 'Canceled.'}${rest}` });
    },
  };
}

export interface RunSequenceStep {
  startRef: MutableRefObject<StartFn | null>;
  label: string;
}

export interface RunSequenceApi extends SequenceSnapshot {
  /** One click: starts run 1 (returns false when refused). */
  start(): boolean;
  cancel(reason?: string): void;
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
  const [snap, setSnap] = useState<SequenceSnapshot>({ state: 'idle', index: -1, total: steps.length, message: null });
  useEffect(() => {
    const seq = createRunSequence(
      key ? key.split('\n') : [],
      (i, minCountdownS) => {
        const fn = stepsRef.current[i]?.startRef.current;
        return fn ? fn('laptop', { minCountdownS }) : 'That run is not ready.';
      },
      gapS,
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
  return {
    ...snap,
    start: () => seqRef.current?.start() ?? false,
    cancel: (reason) => seqRef.current?.cancel(reason),
    ended: (index, end, reason) => seqRef.current?.ended(index, end, reason),
  };
}
