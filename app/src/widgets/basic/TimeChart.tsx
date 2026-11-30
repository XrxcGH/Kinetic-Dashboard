// Fast canvas time-series chart for live robot data.  Reads robot/history.ts every animation frame (outside React),
// redraws only when new samples arrived or the size/theme changed, and decimates to min/max per pixel column so
// thousands of samples stay smooth.  Used by the Graph, Sparkline, Battery, and other widgets.
import { useEffect, useRef } from 'react';
import { getSeries, latestTime } from '../../robot/history';
import { cssVar, SERIES_COLORS, useTheme } from '../../lib/theme';
import { formatNumber } from '../../components/format';

export interface ChartSeries {
  topic: string;
  color?: string;
  label?: string;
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
  /** Horizontal reference lines (e.g. an at-speed band). */
  bands?: { from: number; to: number; color: string }[];
  ariaLabel?: string;
}

/** Canvas cannot read CSS variables: resolve 'var(--x)' colors at draw time. */
function resolveColor(c: string | undefined, i: number): string {
  if (!c) return SERIES_COLORS[i % SERIES_COLORS.length];
  const m = /^var((--[w-]+))$/.exec(c.trim());
  return m ? cssVar(m[1]) || SERIES_COLORS[i % SERIES_COLORS.length] : c;
}

function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

/** Index of the first sample with t >= x (binary search). */
function lowerBound(t: number[], x: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function TimeChart({
  series, width, height, windowSec = 10, yMin, yMax, paused, axes = true, grid = true, lineWidth = 1.75, bands, ariaLabel,
}: TimeChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const theme = useTheme((s) => s.theme);
  const frozenAt = useRef<number | null>(null);
  const props = useRef({ series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused });
  props.current = { series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused };

  useEffect(() => {
    if (!paused) frozenAt.current = null;
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let lastKey = '';

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const p = props.current;
      let now = latestTime();
      if (p.paused) {
        if (frozenAt.current == null) frozenAt.current = now;
        now = frozenAt.current;
      }
      const lens = p.series.map((s) => getSeries(s.topic)?.t.length ?? 0).join(',');
      const key = `${now}|${lens}|${hoverX.current}|${theme}|${width}x${height}|${JSON.stringify([p.series, p.windowSec, p.yMin, p.yMax, p.bands])}`;
      if (key === lastKey) return;
      lastKey = key;

      const text = cssVar('--muted') || '#888';
      const gridColor = cssVar('--grid-line') || 'rgba(127,127,127,0.1)';
      const border = cssVar('--border') || '#444';
      const mono = cssVar('--font-mono') || 'monospace';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const t0 = now - p.windowSec;
      // Visible data and y range.
      let lo = Infinity;
      let hi = -Infinity;
      const visible = p.series.map((s) => {
        const data = getSeries(s.topic);
        if (!data || data.t.length === 0) return null;
        const start = Math.max(0, lowerBound(data.t, t0) - 1);
        const end = p.paused ? lowerBound(data.t, now + 1e-9) : data.t.length;
        for (let i = start; i < end; i++) {
          const v = data.v[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        return { data, start, end };
      });
      if (p.bands) for (const b of p.bands) {
        lo = Math.min(lo, b.from);
        hi = Math.max(hi, b.to);
      }
      if (!Number.isFinite(lo)) {
        lo = 0;
        hi = 1;
      }
      if (p.yMin != null) lo = p.yMin;
      if (p.yMax != null) hi = p.yMax;
      if (hi - lo < 1e-9) {
        hi += 1;
        lo -= 1;
      } else if (p.yMin == null || p.yMax == null) {
        const pad = (hi - lo) * 0.08;
        if (p.yMin == null) lo -= pad;
        if (p.yMax == null) hi += pad;
      }

      const left = p.axes ? Math.min(58, Math.max(36, width * 0.14)) : 2;
      const right = 6;
      const top = 6;
      const bottom = p.axes ? 18 : 2;
      const w = Math.max(1, width - left - right);
      const h = Math.max(1, height - top - bottom);
      const xOf = (t: number) => left + ((t - t0) / p.windowSec) * w;
      const yOf = (v: number) => top + (1 - (v - lo) / (hi - lo)) * h;

      // Bands.
      if (p.bands) for (const b of p.bands) {
        ctx.fillStyle = b.color;
        const y1 = yOf(b.to);
        const y2 = yOf(b.from);
        ctx.fillRect(left, Math.min(y1, y2), w, Math.abs(y2 - y1));
      }

      // Grid and labels.
      ctx.font = `11px ${mono}`;
      ctx.textBaseline = 'middle';
      if (p.grid || p.axes) {
        const step = niceStep(hi - lo, Math.max(2, Math.floor(h / 34)));
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
          const y = Math.round(yOf(v)) + 0.5;
          if (p.grid) {
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(left + w, y);
            ctx.stroke();
          }
          if (p.axes) {
            ctx.fillStyle = text;
            ctx.textAlign = 'right';
            ctx.fillText(formatNumber(Math.abs(v) < step / 1e6 ? 0 : v, step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0), left - 5, y);
          }
        }
        if (p.axes) {
          const tStep = niceStep(p.windowSec, Math.max(2, Math.floor(w / 70)));
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          for (let s = 0; s <= p.windowSec + 1e-9; s += tStep) {
            const x = left + w - (s / p.windowSec) * w;
            ctx.fillStyle = text;
            ctx.fillText(s === 0 ? 'now' : `-${formatNumber(s, tStep < 1 ? 1 : 0)}s`, x, top + h + 4);
            if (p.grid) {
              ctx.strokeStyle = gridColor;
              ctx.beginPath();
              ctx.moveTo(Math.round(x) + 0.5, top);
              ctx.lineTo(Math.round(x) + 0.5, top + h);
              ctx.stroke();
            }
          }
          ctx.strokeStyle = border;
          ctx.strokeRect(left + 0.5, top + 0.5, w - 1, h - 1);
        }
      }

      // Lines, decimated to min/max per pixel column.
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, w, h);
      ctx.clip();
      ctx.lineJoin = 'round';
      ctx.lineWidth = p.lineWidth;
      visible.forEach((vis, si) => {
        if (!vis) return;
        const { data, start, end } = vis;
        ctx.strokeStyle = resolveColor(p.series[si].color, si);
        ctx.beginPath();
        let col = -1;
        let cmin = 0;
        let cmax = 0;
        let first = true;
        const flush = (x: number) => {
          if (first) {
            ctx.moveTo(x, yOf(cmin));
            first = false;
          } else ctx.lineTo(x, yOf(cmin));
          if (cmax !== cmin) ctx.lineTo(x, yOf(cmax));
        };
        for (let i = start; i < end; i++) {
          const x = xOf(data.t[i]);
          const c = Math.floor(x);
          const v = data.v[i];
          if (c !== col) {
            if (col >= 0) flush(col);
            col = c;
            cmin = v;
            cmax = v;
          } else {
            if (v < cmin) cmin = v;
            if (v > cmax) cmax = v;
          }
        }
        if (col >= 0) flush(col);
        ctx.stroke();
      });
      ctx.restore();

      // Hover cursor with values.
      const hx = hoverX.current;
      if (p.axes && hx != null && hx >= left && hx <= left + w) {
        const t = t0 + ((hx - left) / w) * p.windowSec;
        ctx.strokeStyle = border;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx + 0.5, top);
        ctx.lineTo(hx + 0.5, top + h);
        ctx.stroke();
        ctx.setLineDash([]);
        const lines: { text: string; color: string }[] = [{ text: `${formatNumber(t - now, 2)} s`, color: text }];
        visible.forEach((vis, si) => {
          if (!vis) return;
          const i = Math.min(vis.data.t.length - 1, Math.max(0, lowerBound(vis.data.t, t)));
          lines.push({
            text: `${p.series[si].label || p.series[si].topic.split('/').pop()}: ${formatNumber(vis.data.v[i])}`,
            color: resolveColor(p.series[si].color, si),
          });
        });
        ctx.font = `12px ${mono}`;
        const bw = Math.max(...lines.map((l) => ctx.measureText(l.text).width)) + 14;
        const bh = lines.length * 16 + 8;
        const bx = hx + bw + 12 > left + w ? hx - bw - 8 : hx + 8;
        ctx.fillStyle = cssVar('--panel-2') || '#222';
        ctx.strokeStyle = border;
        ctx.fillRect(bx, top + 4, bw, bh);
        ctx.strokeRect(bx + 0.5, top + 4.5, bw - 1, bh - 1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((l, i) => {
          ctx.fillStyle = l.color;
          ctx.fillText(l.text, bx + 7, top + 9 + i * 16);
        });
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [width, height, theme]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel ?? `Graph of ${series.map((s) => s.label || s.topic).join(', ')} over the last ${windowSec} seconds`}
      style={{ width, height, display: 'block' }}
      onMouseMove={(e) => {
        const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
        hoverX.current = e.clientX - r.left;
      }}
      onMouseLeave={() => {
        hoverX.current = null;
      }}
    />
  );
}
