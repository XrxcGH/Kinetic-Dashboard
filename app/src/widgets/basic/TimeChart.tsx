// Fast canvas time-series chart for live robot data.  Reads robot/history.ts every animation frame (outside React),
// redraws new samples at most once per the "Default graph period" app setting (a widget's own update period wins),
// redraws right away when the size, theme, settings, or hover change, and decimates to min/max per pixel column so
// thousands of samples stay smooth.  Used by the Graph, Sparkline, Battery, and other widgets.
// Every color comes from the CSS tokens (read twice a second for all charts at once), so the chart follows the ink /
// paper theme and the team color.
// The parts of a frame: chartScale.ts (ticks and ranges), chartLines.ts (the lines), chartOverlays.ts (guides and time
// marks), chartHover.ts (the cursor and its card), and chartPalette.ts (colors).
import { useEffect, useRef } from 'react';
import { getSeries, latestTime } from '../../robot/history';
import { ticksFrom } from '../../lib/num';
import { useTheme } from '../../lib/theme';
import { plural } from '../../lib/text';
import { normalizeGraphPeriod, useDefaultGraphPeriod, useDefaultUpdatePeriod, useWidgetEnv } from '../../dashboard/widgetEnv';
import { drawHover } from './chartHover';
import { drawLine, visibleLine } from './chartLines';
import { drawGuideLabels, drawGuideLines, drawXMarkLabels, drawXMarkShapes, roundRectPath, type DrawnLine } from './chartOverlays';
import { getPalette, resolveColor, resolveVar } from './chartPalette';
import { fitRange, niceStep, wholeRange, xTicks, yScaleLabels } from './chartScale';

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
  /** The scale starts and ends at a label, for a chart so low that only one would fit between its ends. */
  labelEnds?: boolean;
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

/** Space between a y label and the plot, and the least space left of the widest y label (CSS px). */
const Y_LABEL_GAP = 7;
const Y_LABEL_EDGE = 3;

/**
 * The right axis title column (CSS px): 11 px text turned up the edge, its middle RIGHT_TITLE_MID in from the edge, and
 * at least one em (12 px) clear of the axis labels, so the labels never read as part of the title.
 */
const RIGHT_TITLE_W = 24;
const RIGHT_TITLE_MID = 6;

/** The chart's default aria-label; with a right axis it says which lines are on it. */
export function chartAriaLabel(series: readonly ChartSeries[], windowSec: number, rightLabel?: string): string {
  const name = (s: ChartSeries) => s.label || s.topic;
  const right = series.filter((s) => s.axis === 'right');
  if (!right.length || right.length === series.length) return `Graph of ${series.map(name).join(', ')} over the last ${plural(windowSec, 'second')}`;
  const title = rightLabel?.trim() ? ` (${rightLabel.trim()})` : '';
  return `Graph of ${series.filter((s) => s.axis !== 'right').map(name).join(', ')}, with ${right.map(name).join(', ')} on the right axis${title}, over the last ${plural(windowSec, 'second')}`;
}

export function TimeChart({
  series, width, height, windowSec = 10, yMin, yMax, labelEnds, paused, axes = true, grid = true, lineWidth = 1.75, bands, fill, guides, xMarks, zeroLine, rightLabel, ghost, ariaLabel,
}: TimeChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverX = useRef<number | null>(null);
  const theme = useTheme((s) => s.theme);
  const frozenAt = useRef<number | null>(null);
  const period = useGraphPeriod();
  const props = useRef({ series, windowSec, yMin, yMax, labelEnds, axes, grid, lineWidth, bands, paused, fill, guides, xMarks, zeroLine, rightLabel, ghost, period });
  props.current = { series, windowSec, yMin, yMax, labelEnds, axes, grid, lineWidth, bands, paused, fill, guides, xMarks, zeroLine, rightLabel, ghost, period };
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
      const view = `${hoverX.current}|${theme}|${pal.stamp}|${width}x${height}|${JSON.stringify([p.series, p.windowSec, p.yMin, p.yMax, p.labelEnds, p.bands, p.axes, p.grid, p.fill, p.lineWidth, p.ghost, p.guides, p.xMarks, p.zeroLine, p.rightLabel])}`;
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
        const line = visibleLine(s, t0, now, p.paused);
        if (!line) return null;
        const { data, start, end, edge } = line;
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
        return line;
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
      if (p.labelEnds) [lo, hi] = wholeRange(lo, hi, h);
      // The y labels (and so their step) depend only on the height and the range, so they are made first and the
      // left gutter is sized from the widest one: any value range ("-90.5", "-12345.25") fits inside the canvas.  When
      // the widest label would take over a third of the chart, the chart keeps only the plot instead of cutting it.
      ctx.font = `11px ${pal.mono}`;
      const labeled = p.axes && !p.ghost && width >= 150 && height >= 54;
      const yScale = labeled ? yScaleLabels(ctx, lo, hi, top, h, p.labelEnds) : { step: niceStep(hi - lo, Math.max(2, Math.floor(h / 36))), labels: [], width: 0 };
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
        for (const v of ticksFrom(Math.ceil(lo / yStep) * yStep, hi, yStep)) {
          const y = Math.round(yOf(v)) + 0.5;
          ctx.moveTo(left, y);
          ctx.lineTo(left + w, y);
        }
        if (p.axes) {
          for (const s of ticksFrom(tStep, windowSecs - 1e-9, tStep)) {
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
        const s = p.series[si];
        const color = resolveColor(s.color, si);
        drawLine(ctx, s, vis, { color, lineWidth: p.lineWidth, fill: !!p.fill && si === 0, baseAlpha, xOf, yAt: yFor(si), left, bottom: top + h, t0, now }, drawn);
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
          for (const s of ticksFrom(0, windowSecs + 1e-9, tStep)) {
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
        drawHover(ctx, hx, { left, top, w, h, t0, now, windowSecs, series: p.series, visible, yFor }, pal);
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
