// A time chart's hover cursor: a dashed line, a dot on every line it crosses, and a card with their values.
import { HOLD_GAP_S, endAfter } from '../../robot/history';
import { formatNumber, leafName } from '../../lib/format';
import { lowerBound } from '../../lib/num';
import type { VisibleLine } from './chartLines';
import { roundRectPath } from './chartOverlays';
import { resolveColor, type Palette } from './chartPalette';
import type { ChartSeries } from './TimeChart';

/** The plot under the cursor: its box (CSS px), its window (robot seconds), and its lines. */
export interface HoverPlot {
  left: number;
  top: number;
  w: number;
  h: number;
  t0: number;
  now: number;
  windowSecs: number;
  series: readonly ChartSeries[];
  /** One entry for each series (null while it has no samples). */
  visible: readonly (VisibleLine | null)[];
  /** The value scale of the line at an index. */
  yFor: (si: number) => (v: number) => number;
}

/** Draws the cursor at x = `hx` (CSS px, inside the plot) with its readout card. */
export function drawHover(ctx: CanvasRenderingContext2D, hx: number, plot: HoverPlot, pal: Palette) {
  const { left, top, w, h, t0, now, windowSecs, series, visible, yFor } = plot;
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
    if ((i >= vis.end || vis.data.t[i] > t) && (series[si].stepped || (!vis.data.laptop && gap > HOLD_GAP_S))) i -= 1;
    i = Math.min(vis.end - 1, Math.max(vis.hoverFrom, i));
    const lostAt = endAfter(vis.data, i);
    if (lostAt != null && t > lostAt) return;
    const color = resolveColor(series[si].color, si);
    const v = vis.data.v[i];
    rows.push({ label: series[si].label || leafName(series[si].topic), value: formatNumber(v), color });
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
