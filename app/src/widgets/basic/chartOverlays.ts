// A time chart's overlays: guides (dashed horizontal lines) and time marks (vertical ticks and shaded spans), with their
// labels.  A label that has no room is left out, never drawn over another (robot/markPlot.ts layoutMarkLabels).
import { MARK_BOX_H, MARK_FONT_PX, MARK_PAD_X, layoutMarkLabels } from '../../robot/markPlot';
import { resolveVar, type Palette } from './chartPalette';
import type { ChartGuide, ChartXMark } from './TimeChart';

/** Guide labels are left out of a plot shorter than this (px): the dashed line stays, the box would hide the data. */
export const GUIDE_LABEL_MIN_PLOT_H = 60;

/** A label box on the canvas (CSS px). */
interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: LabelRect, b: LabelRect, gap = 2) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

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
export interface DrawnLine {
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

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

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

export function drawXMarkShapes(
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

export function drawGuideLines(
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

/** Draws the mark labels and returns the boxes it drew (the guide labels keep clear of them). */
export function drawXMarkLabels(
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
export function drawGuideLabels(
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
