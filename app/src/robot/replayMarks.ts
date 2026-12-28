/**
 * The marks of the recording being replayed, for the replay bar (the robot store's replay state carries no marks). The
 * Logs page sets them right before `startReplay` and clears them when replay ends. `setReplayPhaseMarks` and
 * `useReplayPhaseMarks` hold the phase marks that the bar's bands and jumps use (`phaseBands` in robot/events.ts).
 */
import { useSyncExternalStore } from 'react';
import type { RecordingMark } from './events.ts';

const EMPTY: readonly RecordingMark[] = [];
let replayMarks: readonly RecordingMark[] = EMPTY;
const replayListeners = new Set<() => void>();

function replayChanged() {
  for (const l of Array.from(replayListeners)) l();
}

/** Sets the marks of the recording about to be replayed (call right before `startReplay`). */
export function setReplayMarks(marks: readonly RecordingMark[]): void {
  replayMarks = marks.length ? marks : EMPTY;
  replayPhaseMarks = null; // a new replay's phases come from its own marks until setReplayPhaseMarks says otherwise
  replayChanged();
}

/** Clears the replay marks and phase marks (call when the robot source leaves replay). */
export function clearReplayMarks(): void {
  if (replayMarks === EMPTY && replayPhaseMarks === null) return;
  replayMarks = EMPTY;
  replayPhaseMarks = null;
  replayChanged();
}

// Phase sources (field/3d/phaseSource.ts recordingPhaseMarks): the phase marks the replay bar draws its bands and
// phase jumps from. A recording's own practice phase marks, else ones made from its Match/Phase entry, else from its
// OpMode runs and the season timing; the Logs page sets them right after setReplayMarks. Unset, the bar uses the
// replay marks themselves.
let replayPhaseMarks: readonly RecordingMark[] | null = null;

/** Sets the phase marks of the recording about to be replayed (null: use its replay marks). */
export function setReplayPhaseMarks(marks: readonly RecordingMark[] | null): void {
  replayPhaseMarks = marks;
  replayChanged();
}

/** The phase marks of the replay: the ones set by setReplayPhaseMarks, else the replay marks. */
export function getReplayPhaseMarks(): readonly RecordingMark[] {
  return replayPhaseMarks ?? replayMarks;
}

/** The marks of the recording being replayed (empty when none). */
export function getReplayMarks(): readonly RecordingMark[] {
  return replayMarks;
}

function subscribeReplayMarks(listener: () => void): () => void {
  replayListeners.add(listener);
  return () => {
    replayListeners.delete(listener);
  };
}

/** React hook: the marks of the recording being replayed; re-renders when they change. */
export function useReplayMarks(): readonly RecordingMark[] {
  return useSyncExternalStore(subscribeReplayMarks, getReplayMarks, getReplayMarks);
}

/** React hook: the phase marks of the replay (getReplayPhaseMarks); re-renders when they change. */
export function useReplayPhaseMarks(): readonly RecordingMark[] {
  return useSyncExternalStore(subscribeReplayMarks, getReplayPhaseMarks, getReplayPhaseMarks);
}
