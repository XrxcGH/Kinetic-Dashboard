// Replay bar range and zoom math (item 8 plan S28, ROBOT3D-SPEC §3b timeline row, plan C4): the visible window
// [t0, t1] inside the recording, zoom around a time with min and max spans, pan, follow the playhead (the live-lock),
// a selected range from a drag (clamped, ordered, a minimum width), and the time <-> x mapping the bar draws with.
// All times are milliseconds from the start of the recording, like ReplayInfo.positionMs.
// Pure (no DOM, no React): node loads it directly in app/tests/robot3d/replayRange.test.mjs.  The small pub/sub at the
// end holds the selected range and the visible window for later steps (shell/ReplayBar.tsx useReplayRange reads it).

/** The part of the recording the bar shows: t0 <= t1, both inside [0, duration]. */
export interface TimeWindow {
  t0: number;
  t1: number;
}

/** A selected range of the recording: start < end, both inside [0, duration]. */
export interface TimeRange {
  start: number;
  end: number;
}

/** The shortest window the zoom allows (ms).  A recording shorter than this is always shown whole. */
export const MIN_SPAN_MS = 500;
/** The shortest range a drag selects (ms): a shorter drag is widened around its middle. */
export const MIN_RANGE_MS = 100;
/** One zoom step from the buttons and the keyboard: the span halves (in) or doubles (out). */
export const ZOOM_STEP = 2;
/** Follow (the live-lock): the playhead is kept between these fractions of the window; past them the window pages. */
export const FOLLOW_MARGIN = 0.05;
/** Where a page puts the playhead: this fraction of the window from its start. */
export const FOLLOW_LEAD = 0.25;

export interface SpanLimits {
  /** Shortest span in ms (default MIN_SPAN_MS). */
  minSpan?: number;
  /** Longest span in ms (default and at most the duration). */
  maxSpan?: number;
}

const finite = (v: number, d: number) => (Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The recording's length, never negative or NaN. */
function dur(duration: number): number {
  return Math.max(0, finite(duration, 0));
}

/** The allowed span range [lo, hi] for a recording `duration` ms long. */
export function spanLimits(duration: number, limits: SpanLimits = {}): { lo: number; hi: number } {
  const d = dur(duration);
  const hi = clamp(finite(limits.maxSpan ?? d, d), 0, d);
  const lo = clamp(finite(limits.minSpan ?? MIN_SPAN_MS, MIN_SPAN_MS), 0, hi);
  return { lo, hi };
}

/** The whole recording. */
export function fullWindow(duration: number): TimeWindow {
  return { t0: 0, t1: dur(duration) };
}

/** true when `w` shows the whole recording (within a millisecond). */
export function isFullWindow(w: TimeWindow, duration: number): boolean {
  const d = dur(duration);
  return w.t0 <= 0.5 && w.t1 >= d - 0.5;
}

/** true when the two windows are the same (within a microsecond). */
export function sameWindow(a: TimeWindow, b: TimeWindow): boolean {
  return Math.abs(a.t0 - b.t0) < 1e-3 && Math.abs(a.t1 - b.t1) < 1e-3;
}

/**
 * `w` made valid: ordered, its span inside the span limits, and moved (not shrunk) to lie inside [0, duration].
 * A window with NaN ends becomes the whole recording.
 */
export function clampWindow(w: TimeWindow, duration: number, limits: SpanLimits = {}): TimeWindow {
  const d = dur(duration);
  if (!Number.isFinite(w.t0) || !Number.isFinite(w.t1)) return fullWindow(d);
  const { lo, hi } = spanLimits(d, limits);
  let t0 = Math.min(w.t0, w.t1);
  let t1 = Math.max(w.t0, w.t1);
  const span = clamp(t1 - t0, lo, hi);
  const mid = (t0 + t1) / 2;
  t0 = mid - span / 2;
  t1 = t0 + span;
  if (t0 < 0) {
    t1 -= t0;
    t0 = 0;
  }
  if (t1 > d) {
    t0 -= t1 - d;
    t1 = d;
  }
  return { t0: Math.max(0, t0), t1: Math.min(d, t1) };
}

/**
 * Zoom `w` by `factor` (below 1 zooms in, above 1 out) around the time `anchor`: the anchor stays at the same place
 * in the window (the same x on the bar) unless the span limits or the recording's ends stop it.
 */
export function zoomAt(w: TimeWindow, anchor: number, factor: number, duration: number, limits: SpanLimits = {}): TimeWindow {
  const d = dur(duration);
  const cur = clampWindow(w, d, limits);
  const span = cur.t1 - cur.t0;
  const f = finite(factor, 1) > 0 ? finite(factor, 1) : 1;
  const { lo, hi } = spanLimits(d, limits);
  const next = clamp(span * f, lo, hi);
  if (!(span > 0)) return clampWindow({ t0: cur.t0, t1: cur.t0 + next }, d, limits);
  const a = clamp(finite(anchor, (cur.t0 + cur.t1) / 2), cur.t0, cur.t1);
  const frac = (a - cur.t0) / span;
  const t0 = a - frac * next;
  return clampWindow({ t0, t1: t0 + next }, d, limits);
}

/** The zoom factor for one wheel event: a smooth exponential of its vertical delta (pixels, lines, or pages). */
export function wheelZoomFactor(deltaY: number, deltaMode = 0, pageHeight = 800): number {
  const px = finite(deltaY, 0) * (deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(1, pageHeight) : 1);
  // 100 px of wheel (one notch on most mice) is a factor of about 1.3; a single event is capped at one zoom step
  return clamp(Math.pow(2, px / 260), 1 / ZOOM_STEP, ZOOM_STEP);
}

/** `w` moved by `delta` ms (negative is earlier), stopped at the recording's ends; the span never changes. */
export function panBy(w: TimeWindow, delta: number, duration: number, limits: SpanLimits = {}): TimeWindow {
  const cur = clampWindow(w, duration, limits);
  const dt = finite(delta, 0);
  return clampWindow({ t0: cur.t0 + dt, t1: cur.t1 + dt }, duration, limits);
}

/** `w` moved by `fraction` of its own span (0.25 is a quarter of the window later). */
export function panByFraction(w: TimeWindow, fraction: number, duration: number, limits: SpanLimits = {}): TimeWindow {
  const cur = clampWindow(w, duration, limits);
  return panBy(cur, (cur.t1 - cur.t0) * finite(fraction, 0), duration, limits);
}

/**
 * Follow (the live-lock): `w` as it should be with the playhead at `cursor`.  While the playhead is inside the window
 * (away from its edges by FOLLOW_MARGIN) the window stays; past an edge it pages so the playhead sits FOLLOW_LEAD into
 * it.  For a recording that grows (a live source, the playhead at its end) that pins the window to the end.
 */
export function followWindow(w: TimeWindow, cursor: number, duration: number, limits: SpanLimits = {}): TimeWindow {
  const d = dur(duration);
  const cur = clampWindow(w, d, limits);
  const span = cur.t1 - cur.t0;
  if (isFullWindow(cur, d) || !(span > 0)) return cur;
  const c = clamp(finite(cursor, 0), 0, d);
  const lo = cur.t0 + span * FOLLOW_MARGIN;
  const hi = cur.t1 - span * FOLLOW_MARGIN;
  if ((c >= lo || cur.t0 <= 0) && (c <= hi || cur.t1 >= d)) return cur;
  const t0 = c - span * FOLLOW_LEAD;
  return clampWindow({ t0, t1: t0 + span }, d, limits);
}

/** Where the time `t` is on a bar `width` px wide showing `w` (not clamped: times outside the window fall outside). */
export function timeToX(t: number, w: TimeWindow, width: number): number {
  const span = w.t1 - w.t0;
  if (!(span > 0) || !(width > 0)) return 0;
  return ((t - w.t0) / span) * width;
}

/** The time at `x` px on a bar `width` px wide showing `w`, clamped to the window. */
export function xToTime(x: number, w: TimeWindow, width: number): number {
  const span = w.t1 - w.t0;
  if (!(width > 0) || !(span > 0)) return w.t0;
  return clamp(w.t0 + (finite(x, 0) / width) * span, w.t0, w.t1);
}

/** The left and width of a time span on a bar showing `w`, as percentages clipped to the bar (null when not visible). */
export function spanToPercent(start: number, end: number, w: TimeWindow): { left: number; width: number } | null {
  const span = w.t1 - w.t0;
  if (!(span > 0)) return null;
  const a = clamp(((Math.min(start, end) - w.t0) / span) * 100, 0, 100);
  const b = clamp(((Math.max(start, end) - w.t0) / span) * 100, 0, 100);
  if (b <= a && !(start === end && a > 0 && a < 100)) return null;
  return { left: a, width: b - a };
}

/**
 * The range a drag from time `a` to time `b` selects: ordered, clamped to the recording, and at least `minWidth` ms
 * long (a shorter drag is widened around its middle, then kept inside the recording).  null for a recording too short
 * to hold the minimum or a drag with a NaN end.
 */
export function rangeFromDrag(a: number, b: number, duration: number, minWidth = MIN_RANGE_MS): TimeRange | null {
  const d = dur(duration);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const min = Math.max(0, finite(minWidth, MIN_RANGE_MS));
  if (d <= 0 || d < min) return null;
  let start = clamp(Math.min(a, b), 0, d);
  let end = clamp(Math.max(a, b), 0, d);
  if (end - start < min) {
    const mid = (start + end) / 2;
    start = mid - min / 2;
    end = mid + min / 2;
    if (start < 0) {
      end -= start;
      start = 0;
    }
    if (end > d) {
      start -= end - d;
      end = d;
    }
  }
  if (!(end > start)) return null;
  return { start, end };
}

/**
 * The range after one end is set from the keyboard at time `t` (`which` is the end to set): the other end is kept when
 * it is on the right side, else the range starts (or ends) at `t` and runs the minimum width.
 */
export function setRangeEnd(range: TimeRange | null, which: 'start' | 'end', t: number, duration: number, minWidth = MIN_RANGE_MS): TimeRange | null {
  const d = dur(duration);
  const at = clamp(finite(t, 0), 0, d);
  if (which === 'start') {
    const end = range && range.end > at ? range.end : at + minWidth;
    return rangeFromDrag(at, end, d, minWidth);
  }
  const start = range && range.start < at ? range.start : at - minWidth;
  return rangeFromDrag(start, at, d, minWidth);
}

/** The window that shows `range` with a little room on both sides (for "Zoom to range"). */
export function windowForRange(range: TimeRange, duration: number, limits: SpanLimits = {}): TimeWindow {
  const pad = (range.end - range.start) * 0.05;
  return clampWindow({ t0: range.start - pad, t1: range.end + pad }, duration, limits);
}

// ------------------------------------------------------------------------------------------------ the shared selection

/** What the replay bar shows and has selected; null while no replay runs. */
export interface ReplaySelection {
  /** The visible window of the bar. */
  view: TimeWindow;
  /** The selected range, or null when none is selected. */
  range: TimeRange | null;
  /** The recording's length in ms. */
  durationMs: number;
}

let selection: ReplaySelection | null = null;
const listeners = new Set<() => void>();

/** The replay bar's current window and range (null while no replay runs).  Nothing reads it yet (later ROBOT3D steps). */
export function getReplaySelection(): ReplaySelection | null {
  return selection;
}

/** Set by the replay bar only. */
export function setReplaySelection(next: ReplaySelection | null): void {
  if (next === selection) return;
  if (
    next &&
    selection &&
    next.durationMs === selection.durationMs &&
    sameWindow(next.view, selection.view) &&
    (next.range === selection.range ||
      (next.range != null && selection.range != null && next.range.start === selection.range.start && next.range.end === selection.range.end))
  )
    return;
  selection = next;
  for (const l of listeners) l();
}

export function subscribeReplaySelection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
