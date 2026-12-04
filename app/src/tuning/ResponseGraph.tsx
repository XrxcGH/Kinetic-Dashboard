// Live uPlot graph of setpoint vs measurement (+ band, error, output) over the last N seconds, from topic history.
// Draws in requestAnimationFrame at most once per the "Default graph period" app setting (33 ms unless changed);
// no React re-render per frame.
// Live marks (robot/events.ts live mark sources: the practice clock's phases and cues, mechanism tuning's gain changes
// and tests) are drawn on it through the one marker renderer, `marksPlugin`: ticks with labels, and the match phase
// bands.  Live only: a replay shows its marks in the Logs viewer and its phases on the replay bar.
import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import { getSeries, latestTime } from '../robot/history';
import { robotNowMs, useRobot } from '../robot/store';
import {
  MARK_KINDS,
  MARK_KIND_COLORS,
  MARK_KIND_LABELS,
  marksPlugin,
  marksToPlotBands,
  marksToPlotMarks,
  useLiveMarks,
  type MarkPlotData,
  type TimedMark,
} from '../robot/events';
import { useNow } from '../lib/hooks';
import { cssVar } from '../lib/theme';
import { heldAt } from './stepResponse';
import { lowerBound } from '../lib/num';
import { palette, useElementSize, useStyleVersion } from '../lib/canvas';
import { useDefaultGraphPeriod } from '../dashboard/widgetEnv';
import '../components/panelKit.css';

export interface ResponseGraphProps {
  setpointTopic: string;
  measTopic: string;
  outputTopic?: string;
  windowSec: number;
  /** Draw the ±band around the setpoint (flywheel "at speed" window). */
  bandFrac?: number;
  bandFloor?: number;
  showError?: boolean;
  setpointLabel?: string;
  measLabel?: string;
  units?: string;
}

const MAX_POINTS = 1500;

export function ResponseGraph(p: ResponseGraphProps) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const plotRef = useRef<uPlot | null>(null);
  const propsRef = useRef(p);
  propsRef.current = p;
  const period = useDefaultGraphPeriod();
  const periodRef = useRef(period);
  periodRef.current = period;
  // Changes after the theme, team color, or corner radius is applied to <html> (not before, as the theme store would).
  const styleVersion = useStyleVersion();
  const hasBand = p.bandFrac != null;
  const hasOut = !!p.outputTopic;
  const showErr = !!p.showError;
  // Live marks, unless a recording is replayed (its clock is not the live one).
  const replaying = useRobot((s) => s.source === 'replay');
  const allLive = useLiveMarks();
  const live = replaying ? NO_MARKS : allLive;
  const liveRef = useRef(live);
  liveRef.current = live;
  // What the marks plugin draws, rebuilt by the data loop on the plot's x axis (seconds before now).
  const marksRef = useRef<MarkPlotData | null>(null);

  // (re)create the plot when the theme, team color, or the series set changes
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const P = palette();
    const text = P.text2;
    const grid = P.border;
    const font = `11px ${cssVar('--font-mono') || 'monospace'}`;
    // A value axis is as wide as its longest label ("-22.5", "1250") plus the tick and the gap, so no label is cut at
    // the canvas edge whatever the range; the time axis below keeps a fixed height.
    const valueAxisSize: uPlot.Axis.Size = (self, values, axisIdx, cycleNum) => {
      const ax = self.axes[axisIdx] as uPlot.Axis & { _size?: number };
      if (cycleNum > 1 && ax._size) return ax._size;
      const longest = (values ?? []).reduce((a, v) => (v != null && String(v).length > a.length ? String(v) : a), '');
      const ctx = self.ctx;
      ctx.save();
      ctx.font = font;
      const w = longest ? ctx.measureText(longest).width : 0;
      ctx.restore();
      return Math.ceil(w + (ax.ticks?.size ?? 10) + (ax.gap ?? 5) + 4);
    };
    const axis = (scale: string, side?: number): uPlot.Axis => ({
      scale,
      ...(side != null ? { side } : {}),
      stroke: text,
      font,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: grid, width: 1, size: 8 },
      gap: 5,
      size: scale === 'x' ? 34 : valueAxisSize,
    });
    const series: uPlot.Series[] = [
      {},
      { label: p.setpointLabel ?? 'Setpoint', stroke: P.warn, width: 2, paths: uPlot.paths.stepped!({ align: 1 }) },
      { label: p.measLabel ?? 'Measured', stroke: P.accent, width: 2.5 },
    ];
    if (hasBand) {
      series.push({ label: 'Band −', stroke: P.go, width: 1.25, dash: [5, 4] });
      series.push({ label: 'Band +', stroke: P.go, width: 1.25, dash: [5, 4] });
    }
    if (showErr) series.push({ label: 'Error', stroke: P.stop, width: 1.25, scale: 'err' });
    if (hasOut) series.push({ label: 'Output', stroke: P.alt, width: 1.25, scale: 'out' });
    const axes: uPlot.Axis[] = [{ ...axis('x'), values: (_u, vals) => vals.map((v) => `${v.toFixed(0)}s`) }, axis('y')];
    if (showErr) axes.push({ ...axis('err', 1), grid: { show: false } });
    else if (hasOut) axes.push({ ...axis('out', 1), grid: { show: false } });
    const opts: uPlot.Options = {
      width: Math.max(100, el.clientWidth),
      height: Math.max(80, el.clientHeight),
      pxAlign: false,
      cursor: { drag: { x: false, y: false } },
      legend: { show: false },
      scales: {
        x: { time: false, range: () => [-propsRef.current.windowSec, 0] },
        y: { auto: true },
        err: { auto: true },
        out: { auto: true },
      },
      series,
      axes,
      plugins: [marksPlugin(() => marksRef.current)],
    };
    const data: uPlot.AlignedData = series.map(() => []) as unknown as uPlot.AlignedData;
    const u = new uPlot(opts, data, el);
    plotRef.current = u;
    return () => {
      u.destroy();
      plotRef.current = null;
    };
  }, [styleVersion, hasBand, hasOut, showErr]);

  // uPlot sizes in layout px: clientWidth/Height, not the measured box (getBoundingClientRect is in screen px, which
  // the UI scale's CSS zoom in a browser makes larger, and the plot would then overflow its box).
  useEffect(() => {
    const u = plotRef.current;
    const el = ref.current;
    if (u && el && size.width > 0 && size.height > 0) u.setSize({ width: Math.max(100, el.clientWidth), height: Math.max(60, el.clientHeight) });
  }, [size.width, size.height]);

  // data loop: rebuilds the columns only when something changed (new samples, the clock moved, or the options), so an
  // idle, paused, or disconnected tuner does not redraw 30 times a second.  A recreated plot always gets its data.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let lastKey = '';
    let lastPlot: uPlot | null = null;
    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop);
      const u = plotRef.current;
      if (!u) return;
      // A new plot (theme or series change) gets its data right away; new samples wait for the period (rAF jitter
      // of a few ms must not skip a whole frame).
      if (u === lastPlot && ts - last < periodRef.current - 4) return;
      last = ts;
      const q = propsRef.current;
      const sp = getSeries(q.setpointTopic);
      const ms = getSeries(q.measTopic);
      const out = q.outputTopic ? getSeries(q.outputTopic) : undefined;
      const now = robotNowMs() > 0 ? robotNowMs() / 1000 : latestTime();
      const tail = (s: typeof sp) => (s && s.t.length ? `${s.t.length}:${s.t[s.t.length - 1]}` : '0');
      const marks = liveRef.current;
      const key = `${now}|${q.setpointTopic}|${q.measTopic}|${q.outputTopic ?? ''}|${tail(sp)}|${tail(ms)}|${tail(out)}|${q.windowSec}|${q.bandFrac}|${q.bandFloor}|${marks.length}:${marks.length ? marks[marks.length - 1].lt : 0}`;
      if (u === lastPlot && key === lastKey) return;
      lastPlot = u;
      lastKey = key;
      const t0 = now - q.windowSec;
      const base = ms && ms.t.length ? ms : sp;
      const xs: number[] = [];
      if (base && base.t.length) {
        const i0 = Math.max(0, lowerBound(base.t, t0) - 1);
        const n = base.t.length - i0;
        const stride = Math.max(1, Math.ceil(n / MAX_POINTS));
        for (let i = i0; i < base.t.length; i += stride) xs.push(base.t[i]);
        xs.push(Math.max(now, base.t[base.t.length - 1]));
      }
      const nn = (x: number) => (Number.isFinite(x) ? x : null);
      const cols: (number | null)[][] = [[], [], []];
      const extra = (hasBand ? 2 : 0) + (showErr ? 1 : 0) + (hasOut ? 1 : 0);
      for (let k = 0; k < extra; k++) cols.push([]);
      for (const t of xs) {
        const s = heldAt(sp, t);
        const m = heldAt(ms, t);
        cols[0].push(t - now);
        cols[1].push(nn(s));
        cols[2].push(nn(m));
        let c = 3;
        if (hasBand) {
          const b = Math.max(Math.abs(s) * (q.bandFrac ?? 0), q.bandFloor ?? 0);
          cols[c++].push(nn(s - b));
          cols[c++].push(nn(s + b));
        }
        if (showErr) cols[c++].push(nn(m - s));
        if (hasOut) cols[c++].push(nn(heldAt(out, t)));
      }
      // marks on the x axis: seconds before now (local and robot clocks advance together)
      if (marks.length) {
        const localNow = performance.now();
        const toX = (m: TimedMark) => (m.lt - localNow) / 1000;
        marksRef.current = { marks: marksToPlotMarks(marks, toX), bands: marksToPlotBands(marks, toX, 0) };
      } else marksRef.current = null;
      u.setData(cols as unknown as uPlot.AlignedData);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [hasBand, hasOut, showErr]);

  // the kinds of the live marks inside the window, for the legend (checked once a second while there are any)
  const nowTick = useNow(1000, live.length > 0);
  const markKinds = useMemo(() => {
    if (!live.length) return [];
    const since = performance.now() - p.windowSec * 1000;
    const kinds = new Set(live.filter((m) => m.lt >= since).map((m) => m.kind));
    return MARK_KINDS.filter((k) => kinds.has(k));
    // nowTick: the window moves with the clock
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, p.windowSec, nowTick]);

  const P = palette();
  const legend: { label: string; color: string; dash?: boolean; thin?: boolean }[] = [
    { label: p.setpointLabel ?? 'Setpoint', color: P.warn },
    { label: p.measLabel ?? 'Measured', color: P.accent },
  ];
  if (hasBand) legend.push({ label: `±${((p.bandFrac ?? 0) * 100).toFixed(0)}% band`, color: P.go, dash: true });
  if (showErr) legend.push({ label: 'Error (right axis)', color: P.stop, thin: true });
  if (hasOut && !showErr) legend.push({ label: 'Output (right axis)', color: P.alt, thin: true });
  else if (hasOut) legend.push({ label: 'Output', color: P.alt, thin: true });
  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-plot sp-grow">
        <div
          ref={ref}
          role="img"
          aria-label={`Graph of ${p.setpointLabel ?? 'setpoint'} and ${p.measLabel ?? 'measurement'} over the last ${p.windowSec} seconds`}
          style={{ position: 'absolute', inset: '8px 8px 2px 2px', overflow: 'hidden' }}
        />
      </div>
      <div className="sp-legend" aria-hidden>
        {legend.map((l) => (
          <span key={l.label} className="item">
            <span className={`swatch ${l.dash ? 'dash' : ''} ${l.thin ? 'thin' : ''}`} style={{ color: l.color }} />
            {l.label}
          </span>
        ))}
        {markKinds.map((k) => (
          <span key={`mark-${k}`} className="item">
            <span className="swatch" style={{ color: MARK_KIND_COLORS[k], width: 0, height: 12, borderTop: 0, borderLeft: '2px dashed currentColor', borderRadius: 0 }} />
            {MARK_KIND_LABELS[k]}
          </span>
        ))}
      </div>
    </div>
  );
}

const NO_MARKS: readonly TimedMark[] = [];
