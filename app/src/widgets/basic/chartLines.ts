// A time chart's lines: which samples of a series are in the window, and the line drawn through them.
// The robot sends a value only when it changes, so every robot line holds its last value up to now, and is level until a
// change that comes more than HOLD_GAP_S after the sample before it.  It ends where the link was lost.
// Each line enters at the plot's left edge at its value there (windowStart), so nothing is drawn left of the plot under
// the y labels.
import { HOLD_GAP_S, endAfter, getSeries, type Series } from '../../robot/history';
import { lowerBound } from '../../lib/num';
import type { DrawnLine } from './chartOverlays';
import { dashFor, staircase, windowStart } from './chartScale';
import type { ChartSeries } from './TimeChart';

/** The part of a series the window shows: samples `start` up to `end`, and the line's value at the window's left edge. */
export interface VisibleLine {
  data: Series;
  start: number;
  end: number;
  edge: number | null;
  /** The hover readout reads from this sample on: the one before the window, when there is one. */
  hoverFrom: number;
}

/** The part of line `s` in the window from `t0` to `now` (robot seconds), or null while it has no samples. */
export function visibleLine(s: ChartSeries, t0: number, now: number, paused: boolean | undefined): VisibleLine | null {
  const data = getSeries(s.topic);
  if (!data || data.t.length === 0) return null;
  const end = paused ? lowerBound(data.t, now + 1e-9) : data.t.length;
  const ws = windowStart(data.t, data.v, t0, end);
  const start = ws.first;
  // A held value enters the window as it is (not as a value between it and the next sample), also when no sample
  // is inside the window yet (a setpoint sent once, long ago).
  const before = start > 0 && (start >= end || data.t[start] !== t0) ? start - 1 : -1;
  const held = before >= 0 && (s.stepped || (!data.laptop && (start >= end || data.t[start] - data.t[before] > HOLD_GAP_S)));
  const heldTo = held ? endAfter(data, before) : null;
  const edge = held ? (heldTo != null && heldTo <= t0 ? null : data.v[before]) : ws.edge;
  return { data, start, end, edge, hoverFrom: Math.max(0, lowerBound(data.t, t0) - 1) };
}

/** Where and how one line is drawn: the plot's box (CSS px), its scales, and its window (robot seconds). */
export interface LineStyle {
  color: string;
  lineWidth: number;
  /** Soft fill under the line, down to the bottom of the plot. */
  fill: boolean;
  /** The chart's own opacity (a ghost is faint). */
  baseAlpha: number;
  xOf: (t: number) => number;
  yAt: (v: number) => number;
  left: number;
  bottom: number;
  t0: number;
  now: number;
}

/** Draws one line, decimated to min and max per pixel column, and adds its runs as drawn to `drawn`. */
export function drawLine(ctx: CanvasRenderingContext2D, s: ChartSeries, vis: VisibleLine, o: LineStyle, drawn: DrawnLine[]) {
  const { data, start, end, edge } = vis;
  const { color, lineWidth, xOf, yAt, left, bottom, t0, now } = o;
  let xs: number[] = [];
  let ys: number[] = [];
  let col = -1;
  let cmin = 0;
  let cmax = 0;
  // Each column's first and last value: a level that is held runs from the last one.
  let cfirst = 0;
  let clast = 0;
  // A lost link splits the line: each run is drawn on its own.
  const runs: { xs: number[]; ys: number[] }[] = [];
  // A line that started before the window enters at the plot's left edge, at its value there.
  if (edge != null) {
    col = Math.floor(xOf(t0));
    cmin = edge;
    cmax = edge;
    cfirst = edge;
    clast = edge;
  }
  const flush = s.stepped
    ? (x: number) => {
        for (const v of [cfirst, cmin, cmax, clast]) {
          const y = yAt(v);
          if (ys.length && xs[xs.length - 1] === x && ys[ys.length - 1] === y) continue;
          xs.push(x);
          ys.push(y);
        }
      }
    : (x: number) => {
        xs.push(x);
        ys.push(yAt(cmin));
        if (cmax !== cmin) {
          xs.push(x);
          ys.push(yAt(cmax));
        }
      };
  const holdTo = (x: number) => {
    const y = yAt(clast);
    if (ys[ys.length - 1] !== y) {
      xs.push(xs[xs.length - 1]);
      ys.push(y);
    }
    xs.push(x);
    ys.push(y);
  };
  /** Ends the run after sample `last`, whose value is held to `t` when it is older. */
  const endRun = (last: number, t: number) => {
    if (col >= 0) flush(col);
    col = -1;
    if (!xs.length) return;
    if (s.stepped) ({ xs, ys } = staircase(xs, ys, xOf(t)));
    else if (!data.laptop && data.t[last] < t) holdTo(xOf(t));
    runs.push({ xs, ys });
    xs = [];
    ys = [];
  };
  // Every sample from start on lies inside the window; a stepped line's points are still kept to the plot's
  // first column, so the line never runs through the y labels left of the plot.
  const minCol = s.stepped ? Math.floor(left) : -Infinity;
  for (let i = start; i < end; i++) {
    const c = Math.max(minCol, Math.floor(xOf(data.t[i])));
    const v = data.v[i];
    if (col >= 0 && !data.laptop && data.t[i] - data.t[i - 1] > HOLD_GAP_S) {
      const lostAt = endAfter(data, i - 1);
      if (lostAt != null) endRun(i - 1, lostAt);
      else if (c !== col && !s.stepped) {
        flush(col);
        holdTo(c);
        col = -1;
      }
    }
    if (c !== col) {
      if (col >= 0) flush(col);
      col = c;
      cmin = v;
      cmax = v;
      cfirst = v;
    } else {
      if (v < cmin) cmin = v;
      if (v > cmax) cmax = v;
    }
    clast = v;
  }
  // The last value stands until the next one.
  if (end > 0) endRun(end - 1, Math.min(now, endAfter(data, end - 1) ?? now));
  if (!runs.length) return;
  if (o.fill && runs.some((r) => r.xs.length > 1)) {
    ctx.beginPath();
    for (const r of runs) {
      ctx.moveTo(r.xs[0], bottom);
      for (let i = 0; i < r.xs.length; i++) ctx.lineTo(r.xs[i], r.ys[i]);
      ctx.lineTo(r.xs[r.xs.length - 1], bottom);
      ctx.closePath();
    }
    ctx.globalAlpha = 0.16 * o.baseAlpha;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = o.baseAlpha;
  }
  ctx.strokeStyle = color;
  // A dashed line keeps the color and at least the width of a solid one (the same contrast), with butt caps so
  // its gaps stay open.
  if (s.dashed) {
    ctx.lineWidth = Math.max(lineWidth, 2);
    ctx.setLineDash(dashFor(ctx.lineWidth));
    ctx.lineCap = 'butt';
  }
  ctx.beginPath();
  for (const r of runs) {
    ctx.moveTo(r.xs[0], r.ys[0]);
    for (let i = 1; i < r.xs.length; i++) ctx.lineTo(r.xs[i], r.ys[i]);
    // One sample alone would be invisible: draw a short dash so the value shows.
    if (r.xs.length === 1) ctx.lineTo(r.xs[0] + 0.01, r.ys[0]);
    drawn.push({ ...r, lw: s.dashed ? Math.max(lineWidth, 2) : lineWidth });
  }
  ctx.stroke();
  if (s.dashed) {
    ctx.setLineDash([]);
    ctx.lineCap = 'round';
    ctx.lineWidth = lineWidth;
  }
}
