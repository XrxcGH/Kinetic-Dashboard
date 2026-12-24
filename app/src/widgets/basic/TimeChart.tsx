// Fast canvas time-series chart for live robot data.  Reads robot/history.ts every animation frame (outside React),
// redraws new samples at most once per the "Default graph period" app setting (a widget's own update period wins),
// redraws right away when the size, theme, settings, or hover change, and decimates to min/max per pixel column so
// thousands of samples stay smooth.  Used by the Graph, Sparkline, Battery, and other widgets.
// Every color comes from the CSS tokens (read twice a second for all charts at once), so the chart follows the ink /
// paper theme and the team color.
// Optional overlays: `guides` (dashed horizontal reference lines with labels) and `xMarks`
// (vertical ticks and shaded time spans in robot seconds, with labels).  Their labels go through the one collision-aware
// label layout (robot/events.ts layoutMarkLabels): a label that has no room is left out, never drawn over another.
// Without them the chart draws exactly as it always has.
// Line options (MECHANISM-TOOLS §4.6.1): a series may be `dashed` (the non-color cue for a setpoint), `stepped`
// (each value held until the next sample, a staircase), and on the `right` axis (its own scale, labels, and the
// `rightLabel` title); `zeroLine` draws a solid line at zero and widens the range to show it.  All optional: a chart
// that uses none of them draws exactly as before.
// The robot sends a value only when it changes, so every robot line holds its last value up to now, and is level until a
// change that comes more than HOLD_GAP_S after the sample before it.  It ends where the link was lost.
// Each line enters at the plot's left edge at its value there (windowStart), so nothing is drawn left of the plot under
// the y labels; guide labels keep off the lines as drawn where one end of the guide is clear.
import { useEffect, useRef } from 'react';
import { HOLD_GAP_S, endAfter, getSeries, latestTime } from '../../robot/history';
import { MARK_BOX_H, MARK_FONT_PX, MARK_PAD_X, layoutMarkLabels } from '../../robot/events';
import { SERIES_COLORS, useTheme } from '../../lib/theme';
import { formatNumber, leafName } from '../../lib/format';
import { lowerBound } from '../../lib/num';
import { plural } from '../../lib/text';
import { normalizeGraphPeriod, useDefaultGraphPeriod, useDefaultUpdatePeriod, useWidgetEnv } from '../../dashboard/widgetEnv';

export interface ChartSeries {
  topic: string;
  color?: string;
  label?: string;
  /** Draw the line dashed (the non-color cue for a setpoint): the same color and at least the same width as a solid line. */
  dashed?: boolean;
  /** Hold each value until the next sample (a staircase), for setpoints and other values that jump. */
  stepped?: boolean;
  /**
   * The y axis the line is drawn against (default 'left').  A right axis has its own scale and labels; it shows when at
   * least one line stays on the left (with every line on the right, they share the one axis on the left).
   */
  axis?: 'left' | 'right';
}

/** A dashed horizontal reference line, such as "50 ms" on a latency plot or the 9 V brownout line. */
export interface ChartGuide {
  value: number;
  /** Text at the right end of the line, in sentence case ("9 V: brownout sign"). */
  label?: string;
  /** Line color; may be 'var(--token)'.  Default: the strong border color. */
  color?: string;
  /** Widen the y range to show this line (default false: drawn only while it is inside the range). */
  expand?: boolean;
  /** Labels with a higher priority are placed first when they compete for room (default 0). */
  priority?: number;
}

/** A vertical mark on the time axis: a tick at `t`, or, with `to`, a shaded span from `t` to `to`. */
export interface ChartXMark {
  /** Robot seconds (the chart's time axis, robot/history.ts). */
  t: number;
  /** End of a shaded span in robot seconds; null = still open (it runs to the right edge).  Absent = a tick. */
  to?: number | null;
  /** Short text at the top of the plot ("Link lost").  A mark never relies on its color alone: give spans a label. */
  label?: string;
  /** Color of the tick or span; may be 'var(--token)'.  Default: --warn for ticks, --stop for spans. */
  color?: string;
  /** Labels with a higher priority are placed first when they compete for room (default 0). */
  priority?: number;
}

export interface TimeChartProps {
  series: ChartSeries[];
  width: number;
  height: number;
  windowSec?: number;
  yMin?: number;
  yMax?: number;
  paused?: boolean;
  axes?: boolean;
  grid?: boolean;
  lineWidth?: number;
  /** Horizontal reference bands (e.g. an at-speed band).  Colors may be 'var(--token)'. */
  bands?: { from: number; to: number; color: string }[];
  /** Soft fill under the first line (for sparklines and trends without axes). */
  fill?: boolean;
  /** Dashed horizontal reference lines with labels (labels only on charts with axes). */
  guides?: ChartGuide[];
  /** Vertical ticks and shaded spans on the time axis, in robot seconds (labels only on charts with axes). */
  xMarks?: ChartXMark[];
  /** A solid line at zero on the left axis; the range widens to show it (error plots). */
  zeroLine?: boolean;
  /** Title of the right axis ("Applied volts"), drawn up the right edge when the right axis shows. */
  rightLabel?: string;
  /**
   * Draw only a faint ghost of the plot (well, grid, and frame; no labels, no hover) for a WidgetState overlay while
   * there is nothing to plot yet.
   */
  ghost?: boolean;
  ariaLabel?: string;
}

/**
 * Redraw period (ms) for new samples: the widget's own update period when it has one, otherwise the "Default graph
 * period" app setting.  Charts outside the dashboard (special pages) use the app setting.
 */
function useGraphPeriod(): number {
  const graphDefault = useDefaultGraphPeriod();
  const env = useWidgetEnv();
  const widgetDefault = useDefaultUpdatePeriod();
  // A widget without its own period gets the default widget period from its frame: only a different value is its own.
  if (env.id && env.updatePeriodMs !== widgetDefault) return normalizeGraphPeriod(env.updatePeriodMs);
  return graphDefault;
}

// ---- shared palette: one style read for every chart on screen

/** Resolved 'var(--x)' colors, shared by every chart; emptied whenever the palette is read again. */
const varCache = new Map<string, string>();

/** Canvas cannot read CSS variables: resolve 'var(--x)' colors (cached until the next palette read). */
function resolveVar(c: string): string {
  let hit = varCache.get(c);
  if (hit !== undefined) return hit;
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/.exec(c.trim());
  hit = m ? rootStyle().getPropertyValue(m[1]).trim() || (m[2] ?? '').trim() : c;
  varCache.set(c, hit);
  return hit;
}

/** One computed style of <html> per palette read (getComputedStyle returns a live object; reads are what cost). */
let rootStyleObj: CSSStyleDeclaration | null = null;
function rootStyle(): CSSStyleDeclaration {
  return (rootStyleObj ??= getComputedStyle(document.documentElement));
}

function resolveColor(c: string | undefined, i: number): string {
  return (c && resolveVar(c)) || SERIES_COLORS[i % SERIES_COLORS.length];
}

/** Space between a y label and the plot, and the least space left of the widest y label (CSS px). */
const Y_LABEL_GAP = 7;
const Y_LABEL_EDGE = 3;

/**
 * Where one line starts inside a window that begins at `t0` (robot seconds), for samples `t`/`v` up to index `end`:
 * `first` is the first sample at or after t0, and `edge` the line's value at t0 (linear between the last sample
 * before the window and `first`) when there is a sample before the window.  The line is drawn from the plot's left
 * edge at that value, never from the sample itself: that one lies left of the plot, under the y labels, where the
 * canvas clips it (and where a line used to leave a gap at the left edge when its column was left of the canvas).
 */
export function windowStart(t: number[], v: ArrayLike<number>, t0: number, end: number): { first: number; edge: number | null } {
  const first = lowerBound(t, t0);
  if (first >= end) return { first: end, edge: null };
  if (first === 0 || t[first] === t0) return { first, edge: null };
  const a = first - 1;
  return { first, edge: v[a] + ((v[first] - v[a]) * (t0 - t[a])) / (t[first] - t[a]) };
}

/** true when the segment (x0, y0)-(x1, y1) passes through the box (Liang-Barsky). */
function segmentHitsBox(x0: number, y0: number, x1: number, y1: number, b: LabelRect): boolean {
  let lo = 0;
  let hi = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - b.x, b.x + b.w - x0, y0 - b.y, b.y + b.h - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) lo = Math.max(lo, r);
      else hi = Math.min(hi, r);
      if (lo > hi) return false;
    }
  }
  return true;
}

/** One line as drawn inside the plot (the points after decimation), and its width. */
interface DrawnLine {
  xs: number[];
  ys: number[];
  lw: number;
}

/** true when a drawn line runs through the box (widened by half the line's width). */
function lineCrosses(lines: readonly DrawnLine[], box: LabelRect): boolean {
  for (const l of lines) {
    const pad = l.lw / 2;
    const b = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
    for (let i = 1; i < l.xs.length; i++) {
      const xa = l.xs[i - 1];
      const xb = l.xs[i];
      if ((xa < b.x && xb < b.x) || (xa > b.x + b.w && xb > b.x + b.w)) continue;
      if (segmentHitsBox(xa, l.ys[i - 1], xb, l.ys[i], b)) return true;
    }
    if (l.xs.length === 1 && segmentHitsBox(l.xs[0], l.ys[0], l.xs[0], l.ys[0], b)) return true;
  }
  return false;
}

function niceStep(range: number, target: number): number {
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

/** Guide labels are left out of a plot shorter than this (px): the dashed line stays, the box would hide the data. */
export const GUIDE_LABEL_MIN_PLOT_H = 60;

/**
 * The y range [lo, hi] for data from lo to hi (Infinity / -Infinity when there is none): a fixed minimum or maximum
 * wins, an empty range opens to +-1, and an automatic end gets 8 % of padding.
 */
function fitRange(lo: number, hi: number, yMin: number | undefined, yMax: number | undefined): [number, number] {
  if (!Number.isFinite(lo)) {
    lo = 0;
    hi = 1;
  }
  if (yMin != null) lo = yMin;
  if (yMax != null) hi = yMax;
  if (lo > hi) [lo, hi] = [hi, lo];
  if (hi - lo < 1e-9) {
    hi += 1;
    lo -= 1;
  } else if (yMin == null || yMax == null) {
    const pad = (hi - lo) * 0.08;
    if (yMin == null) lo -= pad;
    if (yMax == null) hi += pad;
  }
  return [lo, hi];
}

/** The y labels of a scale from lo to hi on a plot `h` px tall from `top`, and the width of the widest (CSS px). */
function yScaleLabels(ctx: CanvasRenderingContext2D, lo: number, hi: number, top: number, h: number): { step: number; labels: { y: number; text: string }[]; width: number } {
  const step = niceStep(hi - lo, Math.max(2, Math.floor(h / 36)));
  const decimals = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0;
  const labels: { y: number; text: string }[] = [];
  let width = 0;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const y = top + (1 - (v - lo) / (hi - lo)) * h;
    if (y < top + 5 || y > top + h - 5) continue;
    const text = formatNumber(Math.abs(v) < step / 1e6 ? 0 : v, decimals);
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

/**
 * The right axis title column (CSS px): 11 px text turned up the edge, its middle RIGHT_TITLE_MID in from the edge, and
 * at least one em (12 px) clear of the axis labels, so the labels never read as part of the title.
 */
const RIGHT_TITLE_W = 24;
const RIGHT_TITLE_MID = 6;

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

interface Palette {
  stamp: string;
  text: string;
  textStrong: string;
  grid: string;
  border: string;
  borderStrong: string;
  plot: string;
  card: string;
  mono: string;
  shadow: string;
  radius: number;
}

function readPalette(): Palette {
  rootStyleObj = getComputedStyle(document.documentElement);
  varCache.clear();
  const cs = rootStyleObj;
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const text = v('--muted') || 'gray';
  const plot = v('--bg-2') || 'transparent';
  const card = v('--panel-2') || plot;
  const radiusText = v('--radius-sm');
  const radius = radiusText ? parseFloat(radiusText) : 8;
  const border = v('--border');
  return {
    stamp: [text, plot, card, v('--accent'), radiusText].join('|'),
    text,
    textStrong: v('--text') || text,
    grid: v('--grid-line-strong') || border || text,
    border: border || text,
    borderStrong: v('--border-strong') || text,
    plot,
    card,
    mono: v('--font-mono') || 'monospace',
    shadow: v('--overlay') || 'transparent',
    radius: Number.isFinite(radius) ? radius : 8,
  };
}

/** How long a palette read stays fresh (ms).  Team color and corner radius can change without a theme switch. */
const PALETTE_TTL = 500;
let sharedPalette: Palette | null = null;
let paletteAt = -Infinity;

/** The palette shared by every chart: read again when older than PALETTE_TTL, or right away with `force`. */
function getPalette(now: number, force = false): Palette {
  if (force || !sharedPalette || now - paletteAt >= PALETTE_TTL) {
    sharedPalette = readPalette();
    paletteAt = now;
  }
  return sharedPalette;
}

// ---- overlays (guides and xMarks)

/** The pixel range [x1, x2] a mark covers inside the plot, or null when it is outside the visible window. */
function markRange(m: ChartXMark, xOf: (t: number) => number, left: number, w: number, now: number): [number, number] | null {
  if (!Number.isFinite(m.t)) return null;
  if (m.to === undefined) {
    const x = xOf(m.t);
    return x < left - 0.5 || x > left + w + 0.5 ? null : [x, x];
  }
  const end = m.to == null || !Number.isFinite(m.to) ? now : m.to;
  const x1 = Math.max(left, xOf(Math.min(m.t, end)));
  const x2 = Math.min(left + w, xOf(Math.max(m.t, end)));
  if (x2 < left || x1 > left + w) return null;
  // a span shorter than 2 px still shows
  return x2 - x1 < 2 ? [Math.max(left, x2 - 2), Math.max(left, x2 - 2) + 2] : [x1, x2];
}

function drawXMarkShapes(
  ctx: CanvasRenderingContext2D, marks: readonly ChartXMark[], xOf: (t: number) => number, left: number, w: number, top: number, h: number, now: number,
) {
  for (const m of marks) {
    const r = markRange(m, xOf, left, w, now);
    if (!r) continue;
    const span = m.to !== undefined;
    ctx.strokeStyle = ctx.fillStyle = resolveVar(m.color ?? (span ? 'var(--stop)' : 'var(--warn)'));
    if (span) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * 0.18;
      ctx.fillRect(r[0], top, r[1] - r[0], h);
      ctx.globalAlpha = a;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(r[0]) + 0.5, top);
      ctx.lineTo(Math.round(r[0]) + 0.5, top + h);
      if (m.to != null) {
        ctx.moveTo(Math.round(r[1]) - 0.5, top);
        ctx.lineTo(Math.round(r[1]) - 0.5, top + h);
      }
      ctx.stroke();
    } else {
      ctx.lineWidth = 1.5;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round(r[0]) + 0.5, top);
      ctx.lineTo(Math.round(r[0]) + 0.5, top + h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

function drawGuideLines(
  ctx: CanvasRenderingContext2D, guides: readonly ChartGuide[], yOf: (v: number) => number, left: number, w: number, top: number, h: number, pal: Palette,
) {
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  for (const g of guides) {
    if (!Number.isFinite(g.value)) continue;
    const y = yOf(g.value);
    if (y < top || y > top + h) continue;
    ctx.strokeStyle = g.color ? resolveVar(g.color) : pal.borderStrong;
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y) + 0.5);
    ctx.lineTo(left + w, Math.round(y) + 0.5);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** One label box: the card color behind the text, a border in the mark's color, and the text in the strong ink. */
function labelBox(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bw: number, border: string, pal: Palette) {
  // The canvas's own roundRect where there is one: the UI audit then sees the box as the label's opaque background.
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, bw - 1, MARK_BOX_H - 1, 4);
  } else roundRectPath(ctx, x + 0.5, y + 0.5, bw - 1, MARK_BOX_H - 1, 4);
  ctx.fillStyle = pal.card;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = pal.textStrong;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + MARK_PAD_X, y + MARK_BOX_H / 2 + 0.5);
}

/** A label box on the canvas (CSS px). */
interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: LabelRect, b: LabelRect, gap = 2) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Draws the mark labels and returns the boxes it drew (the guide labels keep clear of them). */
function drawXMarkLabels(
  ctx: CanvasRenderingContext2D, marks: readonly ChartXMark[], xOf: (t: number) => number, left: number, w: number, top: number, h: number, now: number, pal: Palette,
): LabelRect[] {
  const drawn: LabelRect[] = [];
  ctx.font = `${MARK_FONT_PX}px ${pal.mono}`;
  const items: { m: ChartXMark; text: string; x: number; width: number }[] = [];
  for (const m of marks) {
    if (!m.label) continue;
    const r = markRange(m, xOf, left, w, now);
    if (!r) continue;
    const width = Math.ceil(ctx.measureText(m.label).width) + MARK_PAD_X * 2;
    // a span's label starts at the span's left edge; a tick's is centered on it
    const x = m.to !== undefined ? r[0] + 3 + width / 2 : r[0];
    items.push({ m, text: m.label, x, width });
  }
  if (!items.length) return drawn;
  const rows = h >= 4 * MARK_BOX_H ? 2 : h >= 2 * MARK_BOX_H ? 1 : 0;
  if (!rows) return drawn;
  const placed = layoutMarkLabels(
    items.map((it) => ({ x: it.x, width: it.width, priority: it.m.priority })),
    { left: left + 3, right: left + w - 3, rows, gap: 4 },
  );
  items.forEach((it, i) => {
    const pl = placed[i];
    if (!pl.shown) return;
    const span = it.m.to !== undefined;
    const y = top + 3 + pl.row * (MARK_BOX_H + 2);
    labelBox(ctx, it.text, pl.left, y, it.width, resolveVar(it.m.color ?? (span ? 'var(--stop)' : 'var(--warn)')), pal);
    drawn.push({ x: pl.left, y, w: it.width, h: MARK_BOX_H });
  });
  return drawn;
}

/**
 * Draws the guide labels: at the right end of each line, or at the left end when a mark label is in the way, or not at
 * all (never over a mark label: the event matters more than the yardstick).  An end that the data lines really cross
 * (as drawn inside the plot) is never used: when both ends are crossed the label is left out, because the box would
 * hide the data under it.  A plot shorter than GUIDE_LABEL_MIN_PLOT_H shows no guide labels; the dashed lines stay.
 */
function drawGuideLabels(
  ctx: CanvasRenderingContext2D, guides: readonly ChartGuide[], yOf: (v: number) => number, left: number, w: number, top: number, h: number, pal: Palette,
  blocked: readonly LabelRect[], lines: readonly DrawnLine[],
) {
  ctx.font = `${MARK_FONT_PX}px ${pal.mono}`;
  const items: { g: ChartGuide; y: number; width: number }[] = [];
  for (const g of guides) {
    if (!g.label || !Number.isFinite(g.value)) continue;
    const y = yOf(g.value);
    if (y < top || y > top + h) continue;
    items.push({ g, y, width: Math.ceil(ctx.measureText(g.label).width) + MARK_PAD_X * 2 });
  }
  if (!items.length || h < GUIDE_LABEL_MIN_PLOT_H) return;
  // The same layout on the vertical axis: each label is a MARK_BOX_H tall box centered on its line, kept inside the plot.
  const placed = layoutMarkLabels(
    items.map((it) => ({ x: it.y, width: MARK_BOX_H, priority: it.g.priority })),
    { left: top + 2, right: top + h - 2, rows: 1, gap: 2 },
  );
  items.forEach((it, i) => {
    const pl = placed[i];
    if (!pl.shown || it.width > w - 8) return;
    const free = [left + w - 4 - it.width, left + 4].filter((x) => !blocked.some((b) => overlaps(b, { x, y: pl.left, w: it.width, h: MARK_BOX_H })));
    const at = free.find((x) => !lineCrosses(lines, { x, y: pl.left, w: it.width, h: MARK_BOX_H }));
    if (at === undefined) return;
    labelBox(ctx, it.g.label!, at, pl.left, it.width, it.g.color ? resolveVar(it.g.color) : pal.borderStrong, pal);
  });
}

/** The chart's default aria-label; with a right axis it says which lines are on it. */
export function chartAriaLabel(series: readonly ChartSeries[], windowSec: number, rightLabel?: string): string {
  const name = (s: ChartSeries) => s.label || s.topic;
  const right = series.filter((s) => s.axis === 'right');
  if (!right.length || right.length === series.length) return `Graph of ${series.map(name).join(', ')} over the last ${plural(windowSec, 'second')}`;
  const title = rightLabel?.trim() ? ` (${rightLabel.trim()})` : '';
  return `Graph of ${series.filter((s) => s.axis !== 'right').map(name).join(', ')}, with ${right.map(name).join(', ')} on the right axis${title}, over the last ${plural(windowSec, 'second')}`;
}

export function TimeChart({
  series, width, height, windowSec = 10, yMin, yMax, paused, axes = true, grid = true, lineWidth = 1.75, bands, fill, guides, xMarks, zeroLine, rightLabel, ghost, ariaLabel,
}: TimeChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const theme = useTheme((s) => s.theme);
  const frozenAt = useRef<number | null>(null);
  const period = useGraphPeriod();
  const props = useRef({ series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused, fill, guides, xMarks, zeroLine, rightLabel, ghost, period });
  props.current = { series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused, fill, guides, xMarks, zeroLine, rightLabel, ghost, period };
  // The size lives in a ref so a card glide (width / height change every frame) does not restart the draw loop.
  const size = useRef({ width, height });
  size.current = { width, height };

  useEffect(() => {
    if (!paused) frozenAt.current = null;
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let lastView = '';
    let lastData = '';
    let lastDrawAt = -Infinity;
    // A theme switch re-runs this effect: read the tokens again now.
    let pal = getPalette(performance.now(), true);

    const draw = (ts: number) => {
      raf = requestAnimationFrame(draw);
      const p = props.current;
      const { width, height } = size.current;
      // Resize the backing store only when it really changes (assigning canvas.width clears it).  It has a pixel for every
      // screen pixel: the device pixel ratio times the Dashboard's Fit to window scale (as lib/canvas fitScaleOf, read
      // here, not imported, so this file keeps its few imports), read every frame, since a new scale is no resize.
      const fit = Number((canvas.closest?.('[data-fit-scale]') as HTMLElement | null | undefined)?.dataset.fitScale);
      const dpr = (window.devicePixelRatio || 1) * (Number.isFinite(fit) && fit > 0 ? fit : 1);
      const backW = Math.max(1, Math.round(width * dpr));
      const backH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== backW || canvas.height !== backH) {
        canvas.width = backW;
        canvas.height = backH;
        lastView = '';
      }
      // The palette can change without a theme switch (team color, corner radius): it is read again twice a second.
      pal = getPalette(ts);
      let now = latestTime();
      if (p.paused) {
        if (frozenAt.current == null) frozenAt.current = now;
        now = frozenAt.current;
      }
      // What the chart looks like (redrawn right away) and which samples it shows (redrawn at most once per period).
      const view = `${hoverX.current}|${theme}|${pal.stamp}|${width}x${height}|${JSON.stringify([p.series, p.windowSec, p.yMin, p.yMax, p.bands, p.axes, p.grid, p.fill, p.lineWidth, p.ghost, p.guides, p.xMarks, p.zeroLine, p.rightLabel])}`;
      const data = `${now}|${p.series.map((s) => getSeries(s.topic)?.t.length ?? 0).join(',')}`;
      if (view === lastView) {
        if (data === lastData) return;
        // rAF times jitter by a millisecond or two: a 33 ms period must not skip to every third 60 Hz frame.
        if (ts - lastDrawAt < p.period - 4) return;
      }
      lastView = view;
      lastData = data;
      lastDrawAt = ts;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      // A ghost is the same drawing, faint, without labels or hover.
      const baseAlpha = p.ghost ? 0.5 : 1;
      ctx.globalAlpha = baseAlpha;

      const windowSecs = p.windowSec > 0 ? p.windowSec : 10;
      const t0 = now - windowSecs;
      // Visible data and y range: the samples inside the window, plus each line's value at the window's left edge
      // (windowStart), not the sample before the window itself.  Lines on the right axis get their own range (only
      // while a line stays on the left).
      const split = p.series.some((s) => s.axis === 'right') && p.series.some((s) => s.axis !== 'right');
      const rightOf = (si: number) => split && p.series[si].axis === 'right';
      let lo = Infinity;
      let hi = -Infinity;
      let loR = Infinity;
      let hiR = -Infinity;
      const visible = p.series.map((s, si) => {
        const data = getSeries(s.topic);
        if (!data || data.t.length === 0) return null;
        const end = p.paused ? lowerBound(data.t, now + 1e-9) : data.t.length;
        const ws = windowStart(data.t, data.v, t0, end);
        const start = ws.first;
        // A held value enters the window as it is (not as a value between it and the next sample), also when no sample
        // is inside the window yet (a setpoint sent once, long ago).
        const before = start > 0 && (start >= end || data.t[start] !== t0) ? start - 1 : -1;
        const held = before >= 0 && (s.stepped || (!data.laptop && (start >= end || data.t[start] - data.t[before] > HOLD_GAP_S)));
        const heldTo = held ? endAfter(data, before) : null;
        const edge = held ? (heldTo != null && heldTo <= t0 ? null : data.v[before]) : ws.edge;
        // The hover readout reads from the sample before the window, as it always has.
        const hoverFrom = Math.max(0, lowerBound(data.t, t0) - 1);
        const onRight = rightOf(si);
        if (edge != null) {
          if (onRight) {
            if (edge < loR) loR = edge;
            if (edge > hiR) hiR = edge;
          } else {
            if (edge < lo) lo = edge;
            if (edge > hi) hi = edge;
          }
        }
        if (onRight) {
          for (let i = start; i < end; i++) {
            const v = data.v[i];
            if (v < loR) loR = v;
            if (v > hiR) hiR = v;
          }
        } else {
          for (let i = start; i < end; i++) {
            const v = data.v[i];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
        return { data, start, end, edge, hoverFrom };
      });
      if (p.bands) for (const b of p.bands) {
        lo = Math.min(lo, b.from);
        hi = Math.max(hi, b.to);
      }
      if (p.guides) for (const g of p.guides) {
        if (!g.expand || !Number.isFinite(g.value)) continue;
        lo = Math.min(lo, g.value);
        hi = Math.max(hi, g.value);
      }
      if (p.zeroLine) {
        lo = Math.min(lo, 0);
        hi = Math.max(hi, 0);
      }
      [lo, hi] = fitRange(lo, hi, p.yMin, p.yMax);
      [loR, hiR] = fitRange(loR, hiR, undefined, undefined);

      // Axis labels need room: a short or narrow chart keeps only the plot.
      const showX = p.axes && !p.ghost && height >= 78;
      const top = p.axes ? 1 : 2;
      const bottom = showX ? 20 : p.axes ? 1 : 2;
      const h = Math.max(1, height - top - bottom);
      // The y labels (and so their step) depend only on the height and the range, so they are made first and the
      // left gutter is sized from the widest one: any value range ("-90.5", "-12345.25") fits inside the canvas.  When
      // the widest label would take over a third of the chart, the chart keeps only the plot instead of cutting it.
      ctx.font = `11px ${pal.mono}`;
      const labeled = p.axes && !p.ghost && width >= 150 && height >= 54;
      const yScale = labeled ? yScaleLabels(ctx, lo, hi, top, h) : { step: niceStep(hi - lo, Math.max(2, Math.floor(h / 36))), labels: [], width: 0 };
      const yStep = yScale.step;
      const yLabels = yScale.labels;
      const yGutter = Math.ceil(yScale.width) + Y_LABEL_GAP + Y_LABEL_EDGE;
      const showY = yLabels.length > 0 && yGutter <= width / 3;
      const left = showY ? Math.max(Math.min(60, Math.max(38, width * 0.13)), yGutter) : 1;
      // The right axis: its labels (and the title up the edge, cut to the plot's height) in a gutter of their own, shown
      // only while both gutters together leave the plot at least half the chart.
      const rScale = split && labeled ? yScaleLabels(ctx, loR, hiR, top, h) : null;
      let rTitle = '';
      if (rScale && p.rightLabel?.trim()) {
        const room = h - 8;
        rTitle = p.rightLabel.trim();
        if (ctx.measureText(rTitle).width > room) {
          while (rTitle.length > 1 && ctx.measureText(`${rTitle}…`).width > room) rTitle = rTitle.slice(0, -1);
          rTitle = rTitle.length > 1 && room >= 24 ? `${rTitle}…` : '';
        }
      }
      const rGutter = rScale ? Math.ceil(rScale.width) + Y_LABEL_GAP + Y_LABEL_EDGE + (rTitle ? RIGHT_TITLE_W : 0) : 0;
      const showR = !!rScale && rScale.labels.length > 0 && rGutter <= width / 3 && (showY ? left : 0) + rGutter <= width / 2;
      const right = showR ? rGutter : 1;
      const w = Math.max(1, width - left - right);
      const xOf = (t: number) => left + ((t - t0) / windowSecs) * w;
      const yOf = (v: number) => top + (1 - (v - lo) / (hi - lo)) * h;
      const yOfR = (v: number) => top + (1 - (v - loR) / (hiR - loR)) * h;
      const yFor = (si: number) => (rightOf(si) ? yOfR : yOf);
      const radius = p.axes ? Math.min(pal.radius, 10) : 0;

      // Plot area: a rounded well (charts with axes only).
      if (p.axes) {
        roundRectPath(ctx, left, top, w, h, radius);
        ctx.fillStyle = pal.plot;
        ctx.fill();
      }

      // Everything inside the plot is clipped to its rounded shape.
      ctx.save();
      roundRectPath(ctx, left, top, w, h, radius);
      ctx.clip();

      // Bands.
      if (p.bands) for (const b of p.bands) {
        ctx.fillStyle = resolveVar(b.color);
        const y1 = yOf(b.to);
        const y2 = yOf(b.from);
        ctx.fillRect(left, Math.min(y1, y2), w, Math.abs(y2 - y1));
      }

      // Grid lines.
      const xAxis = xTicks(windowSecs, w);
      const tStep = xAxis.step;
      if (p.grid) {
        ctx.strokeStyle = pal.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let v = Math.ceil(lo / yStep) * yStep; v <= hi; v += yStep) {
          const y = Math.round(yOf(v)) + 0.5;
          ctx.moveTo(left, y);
          ctx.lineTo(left + w, y);
        }
        if (p.axes) {
          for (let s = tStep; s < windowSecs - 1e-9; s += tStep) {
            const x = Math.round(left + w - (s / windowSecs) * w) + 0.5;
            ctx.moveTo(x, top);
            ctx.lineTo(x, top + h);
          }
        }
        ctx.stroke();
      }

      // Overlays under the lines: shaded spans, ticks, and dashed guides.
      if (p.xMarks?.length) drawXMarkShapes(ctx, p.xMarks, xOf, left, w, top, h, now);
      if (p.guides?.length) drawGuideLines(ctx, p.guides, yOf, left, w, top, h, pal);
      // The zero line: solid, in the muted text color (4.5:1 on the plot in both themes; the border colors are
      // fainter than the 3:1 a line that carries meaning needs), under the lines.
      if (p.zeroLine) {
        const y = Math.round(yOf(0)) + 0.5;
        if (y >= top && y <= top + h) {
          ctx.strokeStyle = pal.text;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(left, y);
          ctx.lineTo(left + w, y);
          ctx.stroke();
        }
      }

      // Lines, decimated to min/max per pixel column.
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = p.lineWidth;
      // The lines as drawn inside the plot, for the guide labels (they keep off the data where they can).
      const drawn: DrawnLine[] = [];
      visible.forEach((vis, si) => {
        if (!vis) return;
        const { data, start, end, edge } = vis;
        const s = p.series[si];
        const color = resolveColor(s.color, si);
        const yAt = yFor(si);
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
        if (p.fill && si === 0 && runs.some((r) => r.xs.length > 1)) {
          ctx.beginPath();
          for (const r of runs) {
            ctx.moveTo(r.xs[0], top + h);
            for (let i = 0; i < r.xs.length; i++) ctx.lineTo(r.xs[i], r.ys[i]);
            ctx.lineTo(r.xs[r.xs.length - 1], top + h);
            ctx.closePath();
          }
          ctx.globalAlpha = 0.16 * baseAlpha;
          ctx.fillStyle = color;
          ctx.fill();
          ctx.globalAlpha = baseAlpha;
        }
        ctx.strokeStyle = color;
        // A dashed line keeps the color and at least the width of a solid one (the same contrast), with butt caps so
        // its gaps stay open.
        if (s.dashed) {
          ctx.lineWidth = Math.max(p.lineWidth, 2);
          ctx.setLineDash(dashFor(ctx.lineWidth));
          ctx.lineCap = 'butt';
        }
        ctx.beginPath();
        for (const r of runs) {
          ctx.moveTo(r.xs[0], r.ys[0]);
          for (let i = 1; i < r.xs.length; i++) ctx.lineTo(r.xs[i], r.ys[i]);
          // One sample alone would be invisible: draw a short dash so the value shows.
          if (r.xs.length === 1) ctx.lineTo(r.xs[0] + 0.01, r.ys[0]);
          drawn.push({ ...r, lw: s.dashed ? Math.max(p.lineWidth, 2) : p.lineWidth });
        }
        ctx.stroke();
        if (s.dashed) {
          ctx.setLineDash([]);
          ctx.lineCap = 'round';
          ctx.lineWidth = p.lineWidth;
        }
      });
      ctx.restore();

      // Frame and axis labels.  (No text while there is no data: the widget shows a WidgetState over a ghost instead.)
      ctx.font = `11px ${pal.mono}`;
      if (p.axes) {
        roundRectPath(ctx, left + 0.5, top + 0.5, w - 1, h - 1, Math.max(0, radius - 0.5));
        ctx.strokeStyle = pal.border;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = pal.text;
        if (showY) {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          for (const l of yLabels) ctx.fillText(l.text, left - Y_LABEL_GAP, l.y);
        }
        if (showR && rScale) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          for (const l of rScale.labels) ctx.fillText(l.text, left + w + Y_LABEL_GAP, l.y);
          if (rTitle) {
            ctx.save();
            ctx.translate(width - Y_LABEL_EDGE - RIGHT_TITLE_MID, top + h / 2);
            ctx.rotate(-Math.PI / 2);
            ctx.textAlign = 'center';
            ctx.fillText(rTitle, 0, 0);
            ctx.restore();
          }
        }
        if (showX) {
          ctx.textBaseline = 'top';
          for (let s = 0; s <= windowSecs + 1e-9; s += tStep) {
            const x = left + w - (s / windowSecs) * w;
            const label = xAxis.label(s);
            const half = ctx.measureText(label).width / 2;
            if (s !== 0 && x - half < 0) continue;
            ctx.textAlign = s === 0 ? 'right' : 'center';
            ctx.fillText(label, s === 0 ? left + w : x, top + h + 6);
          }
        }
      }

      // Overlay labels (charts with axes only), placed by the one collision-aware label layout.
      if (p.axes && !p.ghost) {
        const markBoxes = p.xMarks?.length ? drawXMarkLabels(ctx, p.xMarks, xOf, left, w, top, h, now, pal) : [];
        if (p.guides?.length) drawGuideLabels(ctx, p.guides, yOf, left, w, top, h, pal, markBoxes, drawn);
      }

      // Hover cursor with a rounded readout card.
      const hx = hoverX.current;
      if (p.axes && !p.ghost && hx != null && hx >= left && hx <= left + w && h > 40) {
        const t = t0 + ((hx - left) / w) * windowSecs;
        ctx.strokeStyle = pal.borderStrong;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, top + 1);
        ctx.lineTo(Math.round(hx) + 0.5, top + h - 1);
        ctx.stroke();
        ctx.setLineDash([]);
        const rows: { label: string; value: string; color: string }[] = [];
        visible.forEach((vis, si) => {
          if (!vis || vis.end <= vis.hoverFrom) return;
          let i = lowerBound(vis.data.t, t);
          // A held value stands until the next sample: the cursor reads the level drawn there, and nothing after the
          // link was lost.
          const gap = i > 0 && i < vis.end ? vis.data.t[i] - vis.data.t[i - 1] : Infinity;
          if ((i >= vis.end || vis.data.t[i] > t) && (p.series[si].stepped || (!vis.data.laptop && gap > HOLD_GAP_S))) i -= 1;
          i = Math.min(vis.end - 1, Math.max(vis.hoverFrom, i));
          const lostAt = endAfter(vis.data, i);
          if (lostAt != null && t > lostAt) return;
          const color = resolveColor(p.series[si].color, si);
          const v = vis.data.v[i];
          rows.push({ label: p.series[si].label || leafName(p.series[si].topic), value: formatNumber(v), color });
          // Marker where the cursor meets the line.
          const y = yFor(si)(v);
          if (y >= top && y <= top + h) {
            ctx.beginPath();
            ctx.arc(hx, y, 3.5, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = pal.plot;
            ctx.stroke();
          }
        });
        const head = `${formatNumber(t - now, 2)} s`;
        ctx.font = `600 12px ${pal.mono}`;
        const valueW = Math.max(0, ...rows.map((r) => ctx.measureText(r.value).width));
        ctx.font = `12px ${pal.mono}`;
        const maxLabel = Math.max(40, Math.min(180, w * 0.5 - valueW - 40));
        const clip = (s: string) => {
          if (ctx.measureText(s).width <= maxLabel) return s;
          let out = s;
          while (out.length > 1 && ctx.measureText(`${out}…`).width > maxLabel) out = out.slice(0, -1);
          return `${out}…`;
        };
        const labels = rows.map((r) => clip(r.label));
        const labelW = Math.max(0, ...labels.map((l) => ctx.measureText(l).width));
        const padX = 10;
        const rowH = 18;
        const bw = Math.max(ctx.measureText(head).width, rows.length ? 14 + labelW + 12 + valueW : 0) + padX * 2;
        const bh = 8 + 16 + rows.length * rowH + 6;
        let bx = hx + 12;
        if (bx + bw > left + w - 4) bx = hx - 12 - bw;
        bx = Math.max(left + 4, Math.min(bx, left + w - 4 - bw));
        const by = Math.max(top + 4, Math.min(top + 8, top + h - bh - 4));
        ctx.save();
        ctx.shadowColor = pal.shadow;
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 3;
        roundRectPath(ctx, bx, by, bw, bh, Math.min(pal.radius, 8));
        ctx.fillStyle = pal.card;
        ctx.fill();
        ctx.restore();
        roundRectPath(ctx, bx + 0.5, by + 0.5, bw - 1, bh - 1, Math.max(0, Math.min(pal.radius, 8) - 0.5));
        ctx.strokeStyle = pal.borderStrong;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pal.text;
        ctx.fillText(head, bx + padX, by + 8 + 8);
        rows.forEach((r, i) => {
          const y = by + 8 + 16 + i * rowH + rowH / 2;
          ctx.beginPath();
          ctx.arc(bx + padX + 4, y, 4, 0, Math.PI * 2);
          ctx.fillStyle = r.color;
          ctx.fill();
          ctx.font = `12px ${pal.mono}`;
          ctx.fillStyle = pal.text;
          ctx.textAlign = 'left';
          ctx.fillText(labels[i], bx + padX + 14, y);
          ctx.font = `600 12px ${pal.mono}`;
          ctx.fillStyle = pal.textStrong;
          ctx.textAlign = 'right';
          ctx.fillText(r.value, bx + bw - padX, y);
        });
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      className="bw-chart"
      role="img"
      aria-label={ariaLabel ?? chartAriaLabel(series, windowSec, rightLabel)}
      style={{ width, height, display: 'block' }}
      onMouseMove={(e) => {
        const el = e.currentTarget;
        const r = el.getBoundingClientRect();
        // The UI scale setting zooms the page: convert screen px to the canvas's own CSS px.
        hoverX.current = r.width > 0 ? ((e.clientX - r.left) * width) / r.width : e.clientX - r.left;
      }}
      onMouseLeave={() => {
        hoverX.current = null;
      }}
    />
  );
}
