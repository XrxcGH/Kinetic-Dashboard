// The math of a time chart: its time ticks, y range and labels, where a line enters the window, and the staircase of a
// stepped line.
import { formatNumber } from '../../lib/format';
import { clamp, lowerBound, ticksFrom } from '../../lib/num';

/**
 * Where one line starts inside a window that begins at `t0` (robot seconds), for samples `t`/`v` up to index `end`:
 * `first` is the first sample at or after t0, and `edge` the line's value at t0 (linear between the last sample
 * before the window and `first`) when there is a sample before the window.  The line is drawn from the plot's left
 * edge at that value, never from the sample itself: that one lies left of the plot, under the y labels, where the
 * canvas clips it.
 */
export function windowStart(t: number[], v: ArrayLike<number>, t0: number, end: number): { first: number; edge: number | null } {
  const first = lowerBound(t, t0);
  if (first >= end) return { first: end, edge: null };
  if (first === 0 || t[first] === t0) return { first, edge: null };
  const a = first - 1;
  return { first, edge: v[a] + ((v[first] - v[a]) * (t0 - t[a])) / (t[first] - t[a]) };
}

/** A round step (1, 2, or 5 times a power of ten) that splits `range` into about `target` steps. */
export function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

/** The smallest 1, 2, or 5 step (times a power of ten) that splits `range` into at most `count` steps. */
function niceStepAtMost(range: number, count: number): number {
  const raw = range / Math.max(count, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return ([1, 2, 5].find((m) => m * mag >= raw * (1 - 1e-9)) ?? 10) * mag;
}

/** A window this long or longer (s) gets its time ticks on whole minutes, labeled "-5 min". */
export const MINUTE_TICKS_FROM_S = 120;

/**
 * The time axis of a plot `w` px wide showing the last `windowSecs` seconds: the step between ticks (s) and the label of
 * a tick `s` seconds back.  About one label per 120 px, at least 2 and at most 8, so a wide plot never prints a solid
 * row of labels; a window of 2 minutes or more steps by whole minutes.
 */
export function xTicks(windowSecs: number, w: number): { step: number; label: (s: number) => string } {
  const target = Math.min(8, Math.max(2, Math.floor(w / 120)));
  if (windowSecs >= MINUTE_TICKS_FROM_S) {
    const step = Math.max(1, niceStepAtMost(windowSecs / 60, target)) * 60;
    return { step, label: (s) => (s === 0 ? 'Now' : `-${formatNumber(s / 60, 0)} min`) };
  }
  const step = niceStepAtMost(windowSecs, target);
  return { step, label: (s) => (s === 0 ? 'Now' : `-${formatNumber(s, step < 1 ? 1 : 0)} s`) };
}

/**
 * The y range [lo, hi] for data from lo to hi (Infinity / -Infinity when there is none): a fixed minimum or maximum
 * wins, an empty range opens to +-1, and an automatic end gets 8 % of padding.  Huge values are held where the span is
 * still a number, and a range too narrow for its values (1e17 to 1e17 + 1) counts as empty and opens wider.
 */
export function fitRange(lo: number, hi: number, yMin: number | undefined, yMax: number | undefined): [number, number] {
  if (!Number.isFinite(lo)) {
    lo = 0;
    hi = 1;
  }
  if (yMin != null) lo = yMin;
  if (yMax != null) hi = yMax;
  if (lo > hi) [lo, hi] = [hi, lo];
  lo = clamp(lo, -5e307, 5e307);
  hi = clamp(hi, -5e307, 5e307);
  const size = Math.max(Math.abs(lo), Math.abs(hi));
  if (hi - lo < Math.max(1e-9, size * 1e-14)) {
    const open = Math.max(1, size * 1e-12);
    hi += open;
    lo -= open;
  } else if (yMin == null || yMax == null) {
    const pad = (hi - lo) * 0.08;
    if (yMin == null) lo -= pad;
    if (yMax == null) hi += pad;
  }
  return [lo, hi];
}

/** The step between the y labels of a scale from lo to hi on a plot `h` px tall. */
const yStepOf = (lo: number, hi: number, h: number) => niceStep(hi - lo, Math.max(2, Math.floor(h / 36)));

/** The range from lo to hi opened to whole y label steps, so both its ends have a label (yScaleLabels with `ends`). */
export function wholeRange(lo: number, hi: number, h: number): [number, number] {
  // a wider range may get a larger step, so once more until it fits
  for (let i = 0; i < 4; i++) {
    const step = yStepOf(lo, hi, h);
    const a = Math.floor(lo / step + 1e-9) * step;
    const b = Math.ceil(hi / step - 1e-9) * step;
    if (a === lo && b === hi) break;
    [lo, hi] = [a, b];
  }
  return [lo, hi];
}

/** The text of the y labels of a scale `step` apart whose largest value is `max`: no two labels read the same. */
function yLabelText(step: number, max: number): (v: number) => string {
  const digits = (n: number) => Math.floor(Math.log10(n) + 1e-9);
  // Tiny values, as the legend writes them: "5e-5", "-1.5e-4".
  if (max < 0.001) return (v) => (v === 0 ? '0' : v.toExponential(clamp(digits(Math.abs(v)) - digits(step), 0, 20)).replace(/\.0+e/, 'e'));
  const decimals = step < 1 ? Math.ceil(-Math.log10(step) - 1e-9) : 0;
  return (v) => formatNumber(v, decimals);
}

/**
 * The y labels of a scale from lo to hi on a plot `h` px tall from `top`, and the width of the widest (CSS px).  `ends`:
 * the labels at the ends show too, moved inside.
 */
export function yScaleLabels(ctx: CanvasRenderingContext2D, lo: number, hi: number, top: number, h: number, ends = false): { step: number; labels: { y: number; text: string }[]; width: number } {
  const step = yStepOf(lo, hi, h);
  const textOf = yLabelText(step, Math.max(Math.abs(lo), Math.abs(hi)));
  const labels: { y: number; text: string }[] = [];
  let width = 0;
  for (const v of ticksFrom(Math.ceil(lo / step) * step, hi + (ends ? step / 1e6 : 0), step)) {
    let y = top + (1 - (v - lo) / (hi - lo)) * h;
    if (ends) y = Math.min(top + h - 5, Math.max(top + 5, y));
    if (y < top + 5 || y > top + h - 5) continue;
    const text = textOf(Math.abs(v) < step / 1e6 ? 0 : v);
    labels.push({ y, text });
    width = Math.max(width, ctx.measureText(text).width);
  }
  return { step, labels, width };
}

/**
 * A stepped line's points as a staircase: from each point the line runs level to the next point's x, then straight
 * up or down to it (points that share an x stay a vertical run).  With `endX`, the last value is held to that x (the
 * value stands until a new sample says otherwise).
 */
export function staircase(xs: readonly number[], ys: readonly number[], endX?: number): { xs: number[]; ys: number[] } {
  const ox: number[] = [];
  const oy: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    if (i > 0 && xs[i] !== xs[i - 1] && ys[i] !== ys[i - 1]) {
      ox.push(xs[i]);
      oy.push(ys[i - 1]);
    }
    ox.push(xs[i]);
    oy.push(ys[i]);
  }
  if (endX !== undefined && ox.length && endX > ox[ox.length - 1]) {
    ox.push(endX);
    oy.push(oy[oy.length - 1]);
  }
  return { xs: ox, ys: oy };
}

/** Dash pattern of a dashed line `lw` px wide: dashes and gaps long enough to read at any width (butt caps). */
export const dashFor = (lw: number): [number, number] => [Math.max(7, lw * 4), Math.max(4, lw * 2.5)];
