// Calibrate's automatic marks (SOLO-TESTING-SPEC §4.4 item 7, Phase B): during the sweep by hand, when the encoder
// reading stays inside a small band for 1.5 s after the mechanism moved, Calibrate sets the next unmarked mark (Zero, then
// the far end, then Horizontal on an arm).  Gamepad A sets the next one on demand.  A still point is used once: it must be
// away from the sweep's start (before the first mark), from every mark, and from any mark the student undid, so a
// mechanism resting where it started, or resting on a mark, never marks again.
//
// Pure module (node tests import it): no imports.

/** How long the reading must stay still before a mark is set. */
export const STILL_MS = 1500;
/** The still band: this share of the range the sweep has covered so far, and at least STILL_MIN_TICKS. */
export const STILL_BAND_SHARE = 0.005;
export const STILL_MIN_TICKS = 3;
/** A still point counts only this far from the start and every mark: at least AUTO_MOVE_MIN_TICKS, or four bands. */
export const AUTO_MOVE_MIN_TICKS = 20;

export type MarkName = 'zero' | 'top' | 'horizontal';

export interface StillState {
  /** The first reading of the sweep (the place it rested before anything moved). */
  start: number | null;
  /** The lowest and highest readings so far. */
  lo: number;
  hi: number;
  /** The reading the still window started at, and when (ms). */
  anchor: number | null;
  anchorAt: number;
}

export const STILL_START: StillState = { start: null, lo: Infinity, hi: -Infinity, anchor: null, anchorAt: 0 };

/** The still band for the range covered so far, in ticks. */
export function stillBand(lo: number, hi: number): number {
  const range = Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? hi - lo : 0;
  return Math.max(STILL_MIN_TICKS, range * STILL_BAND_SHARE);
}

/** How far a still point must be from the start and every mark, in ticks. */
export function moveNeeded(lo: number, hi: number): number {
  return Math.max(AUTO_MOVE_MIN_TICKS, 4 * stillBand(lo, hi));
}

/**
 * One reading: the new state, and the tick value to mark when the reading has been still for STILL_MS at a point away
 * from `taken` (the marks already set and any undone ones; the sweep's start when there are none).  null: no mark.
 */
export function stillStep(s: StillState, ticks: number, nowMs: number, taken: readonly number[]): { state: StillState; mark: number | null } {
  if (!Number.isFinite(ticks)) return { state: s, mark: null };
  const lo = Math.min(s.lo, ticks);
  const hi = Math.max(s.hi, ticks);
  const start = s.start ?? ticks;
  const band = stillBand(lo, hi);
  const moved = s.anchor == null || Math.abs(ticks - s.anchor) > band;
  const state: StillState = { start, lo, hi, anchor: moved ? ticks : s.anchor, anchorAt: moved ? nowMs : s.anchorAt };
  if (moved || nowMs - state.anchorAt < STILL_MS) return { state, mark: null };
  const need = moveNeeded(lo, hi);
  const refs = taken.length ? taken : [start];
  const point = state.anchor as number;
  if (refs.some((r) => Math.abs(point - r) < need)) return { state, mark: null };
  return { state, mark: Math.round(ticks) };
}

/** The next unmarked mark in order (Zero, the far end, then Horizontal on an arm), or null when all are set. */
export function nextMark(marks: Readonly<Record<MarkName, number | null>>, arm: boolean): MarkName | null {
  if (marks.zero == null) return 'zero';
  if (marks.top == null) return 'top';
  if (arm && marks.horizontal == null) return 'horizontal';
  return null;
}

/** Gamepad A marks only during a live sweep on the Mechanisms page, from a real gamepad (never a Kinetic virtual pad). */
export function padMarks(e: { type: string; button?: string; virtual: boolean }, f: { sweepLive: boolean; page: string; padReal: boolean }): boolean {
  return e.type === 'press' && e.button === 'a' && !e.virtual && f.padReal && f.sweepLive && f.page === 'mechanisms';
}
