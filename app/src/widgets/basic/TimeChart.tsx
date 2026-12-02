// Fast canvas time-series chart for live robot data.  Reads robot/history.ts every animation frame (outside React),
// redraws new samples at most once per the "Default graph period" app setting (a widget's own update period wins),
// redraws right away when the size, theme, settings, or hover change, and decimates to min/max per pixel column so
// thousands of samples stay smooth.  Used by the Graph, Sparkline, Battery, and other widgets.
// Every color comes from the CSS tokens (read twice a second for all charts at once), so the chart follows the ink /
// paper theme and the team color.
import { useEffect, useRef } from 'react';
import { getSeries, latestTime } from '../../robot/history';
import { SERIES_COLORS, useTheme } from '../../lib/theme';
import { formatNumber, leafName } from '../../lib/format';
import { lowerBound } from '../../lib/num';
import { normalizeGraphPeriod, useDefaultGraphPeriod, useDefaultUpdatePeriod, useWidgetEnv } from '../../dashboard/widgetEnv';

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
  /** Horizontal reference bands (e.g. an at-speed band).  Colors may be 'var(--token)'. */
  bands?: { from: number; to: number; color: string }[];
  /** Soft fill under the first line (for sparklines and trends without axes). */
  fill?: boolean;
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

function niceStep(range: number, target: number): number {
  const raw = range / Math.max(target, 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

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

export function TimeChart({
  series, width, height, windowSec = 10, yMin, yMax, paused, axes = true, grid = true, lineWidth = 1.75, bands, fill, ghost, ariaLabel,
}: TimeChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const theme = useTheme((s) => s.theme);
  const frozenAt = useRef<number | null>(null);
  const period = useGraphPeriod();
  const props = useRef({ series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused, fill, ghost, period });
  props.current = { series, windowSec, yMin, yMax, axes, grid, lineWidth, bands, paused, fill, ghost, period };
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
      // Resize the backing store only when it really changes (assigning canvas.width clears it).
      const dpr = window.devicePixelRatio || 1;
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
      const view = `${hoverX.current}|${theme}|${pal.stamp}|${width}x${height}|${JSON.stringify([p.series, p.windowSec, p.yMin, p.yMax, p.bands, p.axes, p.grid, p.fill, p.lineWidth, p.ghost])}`;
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
      if (lo > hi) [lo, hi] = [hi, lo];
      if (hi - lo < 1e-9) {
        hi += 1;
        lo -= 1;
      } else if (p.yMin == null || p.yMax == null) {
        const pad = (hi - lo) * 0.08;
        if (p.yMin == null) lo -= pad;
        if (p.yMax == null) hi += pad;
      }

      // Axis labels need room: a short or narrow chart keeps only the plot.
      const showX = p.axes && !p.ghost && height >= 78;
      const right = 1;
      const top = p.axes ? 1 : 2;
      const bottom = showX ? 20 : p.axes ? 1 : 2;
      const h = Math.max(1, height - top - bottom);
      // The y labels (and so their step) depend only on the height and the range, so they are made first and the
      // left gutter is sized from the widest one: any value range ("-90.5", "-12345.25") fits inside the canvas.  When
      // the widest label would take over a third of the chart, the chart keeps only the plot instead of cutting it.
      const yStep = niceStep(hi - lo, Math.max(2, Math.floor(h / 36)));
      const decimals = yStep < 1 ? Math.min(3, Math.ceil(-Math.log10(yStep))) : 0;
      ctx.font = `11px ${pal.mono}`;
      const yLabels: { y: number; text: string }[] = [];
      let labelW = 0;
      if (p.axes && !p.ghost && width >= 150 && height >= 54) {
        for (let v = Math.ceil(lo / yStep) * yStep; v <= hi; v += yStep) {
          const y = top + (1 - (v - lo) / (hi - lo)) * h;
          if (y < top + 5 || y > top + h - 5) continue;
          const text = formatNumber(Math.abs(v) < yStep / 1e6 ? 0 : v, decimals);
          yLabels.push({ y, text });
          labelW = Math.max(labelW, ctx.measureText(text).width);
        }
      }
      const yGutter = Math.ceil(labelW) + Y_LABEL_GAP + Y_LABEL_EDGE;
      const showY = yLabels.length > 0 && yGutter <= width / 3;
      const left = showY ? Math.max(Math.min(60, Math.max(38, width * 0.13)), yGutter) : 1;
      const w = Math.max(1, width - left - right);
      const xOf = (t: number) => left + ((t - t0) / windowSecs) * w;
      const yOf = (v: number) => top + (1 - (v - lo) / (hi - lo)) * h;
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
      const tStep = niceStep(windowSecs, Math.max(2, Math.floor(w / 76)));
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

      // Lines, decimated to min/max per pixel column.
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = p.lineWidth;
      visible.forEach((vis, si) => {
        if (!vis) return;
        const { data, start, end } = vis;
        const color = resolveColor(p.series[si].color, si);
        const xs: number[] = [];
        const ys: number[] = [];
        let col = -1;
        let cmin = 0;
        let cmax = 0;
        const flush = (x: number) => {
          xs.push(x);
          ys.push(yOf(cmin));
          if (cmax !== cmin) {
            xs.push(x);
            ys.push(yOf(cmax));
          }
        };
        for (let i = start; i < end; i++) {
          const c = Math.floor(xOf(data.t[i]));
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
        if (xs.length === 0) return;
        if (p.fill && si === 0 && xs.length > 1) {
          ctx.beginPath();
          ctx.moveTo(xs[0], top + h);
          for (let i = 0; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
          ctx.lineTo(xs[xs.length - 1], top + h);
          ctx.closePath();
          ctx.globalAlpha = 0.16 * baseAlpha;
          ctx.fillStyle = color;
          ctx.fill();
          ctx.globalAlpha = baseAlpha;
        }
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(xs[0], ys[0]);
        for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
        // One sample alone would be invisible: draw a short dash so the value shows.
        if (xs.length === 1) ctx.lineTo(xs[0] + 0.01, ys[0]);
        ctx.stroke();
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
        if (showX) {
          ctx.textBaseline = 'top';
          for (let s = 0; s <= windowSecs + 1e-9; s += tStep) {
            const x = left + w - (s / windowSecs) * w;
            const label = s === 0 ? 'now' : `-${formatNumber(s, tStep < 1 ? 1 : 0)} s`;
            const half = ctx.measureText(label).width / 2;
            if (s !== 0 && x - half < 0) continue;
            ctx.textAlign = s === 0 ? 'right' : 'center';
            ctx.fillText(label, s === 0 ? left + w : x, top + h + 6);
          }
        }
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
          if (!vis || vis.end <= vis.start) return;
          const i = Math.min(vis.end - 1, Math.max(vis.start, lowerBound(vis.data.t, t)));
          const color = resolveColor(p.series[si].color, si);
          const v = vis.data.v[i];
          rows.push({ label: p.series[si].label || leafName(p.series[si].topic), value: formatNumber(v), color });
          // Marker where the cursor meets the line.
          const y = yOf(v);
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
      aria-label={ariaLabel ?? `Graph of ${series.map((s) => s.label || s.topic).join(', ')} over the last ${windowSec} seconds`}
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
