// Live uPlot graph of setpoint vs measurement (+ band, error, output) over the last N seconds, from topic history.
// Draws in requestAnimationFrame at most once per the "Default graph period" app setting (33 ms unless changed);
// no React re-render per frame.
// Live marks (robot/events.ts live mark sources: the practice clock's phases and cues, mechanism tuning's gain changes
// and tests) are drawn on it through the one marker renderer, `marksPlugin`: ticks with labels, and the match phase
// bands.  Live only: a replay shows its marks in the Logs viewer and its phases on the replay bar.
// The feedforward overlay (the `overlay` prop, for a speed graph such as
// the Flywheel tuner's): under the legend, the RMS error of the measured speed against the target over the window, and
// "Suggest kV and kA", which fits the feedforward from the window's speed and applied volts (tuning/ffOverlay.ts over the
// shared fitter) and shows the gains, their change from the gains in use, and the fit's notes as icon plus words.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import uPlot from 'uplot';
import { getSeries, latestTime } from '../robot/history';
import { robotNowMs, useRobot } from '../robot/store';
import { MARK_KINDS, MARK_KIND_LABELS, useLiveMarks, type TimedMark } from '../robot/events';
import {
  MARK_KIND_COLORS, marksPlugin, marksToPlotBands, marksToPlotMarks, type MarkPlotData,
} from '../robot/markPlot';
import { useInterval, useNow } from '../lib/hooks';
import { fixed, ticksFrom } from '../lib/num';
import { axisSplits, axisValues } from '../lib/plotAxis';
import { cssVar } from '../lib/theme';
import { knownAt, plotTimes } from './stepResponse';
import { suggestFeedforward, velocityError, type FeedforwardGains, type Suggestion, type VelocityError } from './ffOverlay';
import type { MechModel } from './characterize/mechanismFit';
import { Icon, type IconName } from '../components/icons';
import { AXIS_TITLE_MIN_H, AXIS_TITLE_ROOM, palette, uiFont, useStyleVersion } from '../lib/canvas';
import { plural } from '../lib/text';
import { useDefaultGraphPeriod } from '../dashboard/widgetEnv';
import { xTicks } from '../widgets/basic/chartScale';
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
  /** What the values are ("Speed"), for the value axis's title with the units. */
  valueName?: string;
  /** The feedforward overlay under the graph (a speed graph: the setpoint is the target speed). */
  overlay?: FeedforwardOverlayProps;
}

export interface FeedforwardOverlayProps {
  /** The applied volts topic ('' when the robot sends none: "Suggest kV and kA" then says so). */
  voltsTopic: string;
  model: MechModel;
  /** Reads the feedforward gains in use now, for the change in the suggestion (called when the user asks, so a gain
   *  sent since the graph last rendered is counted). */
  current?: () => Partial<FeedforwardGains>;
}

/** The graph's right edge (robot seconds).  It stops with the robot's data, so no value is drawn past a lost link. */
function graphNow(): number {
  const { source, status, notResponding } = useRobot.getState();
  const heard = source === 'replay' || (status === 'connected' && !notResponding);
  return heard && robotNowMs() > 0 ? robotNowMs() / 1000 : latestTime();
}


export function ResponseGraph(p: ResponseGraphProps) {
  const ref = useRef<HTMLDivElement>(null);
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
      splits: axisSplits,
      values: axisValues,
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
    const time = (u: uPlot) => xTicks(propsRef.current.windowSec, u.width);
    const axes: uPlot.Axis[] = [
      {
        ...axis('x'),
        splits: (u) => {
          const { step } = time(u);
          return ticksFrom(0, propsRef.current.windowSec + 1e-9 * step, step).map((s) => 0 - s).reverse();
        },
        values: (u, vals) => vals.map((v) => time(u).label(Math.abs(v))),
      },
      axis('y'),
    ];
    if (showErr) axes.push({ ...axis('err', 1), grid: { show: false } });
    else if (hasOut) axes.push({ ...axis('out', 1), grid: { show: false } });
    const opts: uPlot.Options = {
      width: Math.max(100, el.clientWidth),
      height: Math.max(60, el.clientHeight),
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
      // the value axis's title gets a line over the plot, except on a graph too low to give it one
      padding: [(u) => (u.height >= AXIS_TITLE_MIN_H ? AXIS_TITLE_ROOM : 8), null, null, null],
      hooks: {
        draw: [
          (u) => {
            const { units, valueName = 'Value' } = propsRef.current;
            if (!units || u.height < AXIS_TITLE_MIN_H) return;
            const k = u.ctx.canvas.width / u.width; // the canvas is in device pixels
            u.ctx.save();
            u.ctx.font = uiFont(11 * k, 500);
            u.ctx.fillStyle = text;
            u.ctx.textAlign = 'left';
            u.ctx.textBaseline = 'top';
            u.ctx.fillText(`${valueName} (${units})`, 4 * k, 4 * k);
            u.ctx.restore();
          },
        ],
      },
      plugins: [marksPlugin(() => marksRef.current)],
    };
    const data: uPlot.AlignedData = series.map(() => []) as unknown as uPlot.AlignedData;
    const u = new uPlot(opts, data, el);
    plotRef.current = u;
    // Box changes from outside this component (the window, the card, the page) arrive here, before the next paint.
    const ro = new ResizeObserver(() => fitPlot(u, el));
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
      plotRef.current = null;
    };
  }, [styleVersion, hasBand, hasOut, showErr]);

  // Box changes from this graph's own rows (the RMS line re-wraps when it fills in or its numbers change, mark kinds
  // join the legend) and from the tuner around it happen in a React commit: follow them in that same commit.  The
  // ResizeObserver alone ran a frame later, so anything that measured in between (the UI audit) saw the plot at the
  // old height sticking out of the shrunken box.
  useLayoutEffect(() => {
    const u = plotRef.current;
    const el = ref.current;
    if (u && el) fitPlot(u, el);
  });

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
      const now = graphNow();
      const tail = (s: typeof sp) => (s && s.t.length ? `${s.t.length}:${s.t[s.t.length - 1]}` : '0');
      const marks = liveRef.current;
      const key = `${now}|${q.setpointTopic}|${q.measTopic}|${q.outputTopic ?? ''}|${tail(sp)}|${tail(ms)}|${tail(out)}|${q.windowSec}|${q.bandFrac}|${q.bandFloor}|${marks.length}:${marks.length ? marks[marks.length - 1].lt : 0}`;
      if (u === lastPlot && key === lastKey) return;
      lastPlot = u;
      lastKey = key;
      const t0 = now - q.windowSec;
      const base = ms && ms.t.length ? ms : sp;
      const xs = base && base.t.length ? plotTimes(base, t0, now) : [];
      const nn = (x: number) => (Number.isFinite(x) ? x : null);
      const cols: (number | null)[][] = [[], [], []];
      const extra = (hasBand ? 2 : 0) + (showErr ? 1 : 0) + (hasOut ? 1 : 0);
      for (let k = 0; k < extra; k++) cols.push([]);
      for (const t of xs) {
        const s = knownAt(sp, t);
        const m = knownAt(ms, t);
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
        if (hasOut) cols[c++].push(nn(knownAt(out, t)));
      }
      // marks on the x axis: seconds before now (local and robot clocks advance together)
      if (marks.length) {
        const localNow = performance.now() - (robotNowMs() > 0 ? robotNowMs() - now * 1000 : 0);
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

  const ff = useFeedforwardOverlay(p.overlay, p.setpointTopic, p.measTopic, p.windowSec, p.units, replaying);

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
      {/* at least the plot's own 60 px floor plus its inset, so rows under the graph (legend, RMS) never squeeze it into overflowing */}
      <div className="sp-plot sp-grow" style={{ minHeight: 100 }}>
        {ff.card}
        <div
          ref={ref}
          role="img"
          aria-label={`Graph of ${p.setpointLabel ?? 'setpoint'} and ${p.measLabel ?? 'measurement'} over the last ${plural(p.windowSec, 'second')}`}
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
      {ff.row}
    </div>
  );
}

/** Sizes the plot to its box.  uPlot sizes in layout px: clientWidth/Height, not the measured box
 *  (getBoundingClientRect is in screen px, which the UI scale's CSS zoom in a browser makes larger, and the plot would
 *  then overflow its box). */
function fitPlot(u: uPlot, el: HTMLElement) {
  const w = Math.max(100, el.clientWidth);
  const h = Math.max(60, el.clientHeight);
  if (w !== u.width || h !== u.height) u.setSize({ width: w, height: h });
}

/** The window the graph shows now, in robot seconds. */
function visibleWindow(windowSec: number): { from: number; to: number } {
  const now = graphNow();
  return { from: now - windowSec, to: now };
}

/** Three significant digits ("0.00452", "0.21", "12.3"). */
export function sig3(x: number): string {
  return Number.isFinite(x) ? String(Number(x.toPrecision(3))) : '—';
}

/** "+12%" or "−8%" for a fractional change; '' when none. */
export function changeText(f: number | undefined): string {
  if (f == null || !Number.isFinite(f)) return '';
  const pct = Math.round(f * 100);
  return pct === 0 ? 'same as now' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)}% from now`;
}

/** The RMS line: "RMS error 23.4 ticks/s over the last 10 s, 5.1 fast on average". */
export function rmsText(e: VelocityError, windowSec: number, units?: string): string {
  if (!e.n) return `No samples to compare in the last ${windowSec} s.`;
  const u = units ? ` ${units}` : '';
  const d = (x: number) => (Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2);
  const mean = Math.abs(e.mean) < e.rms * 0.05 ? 'no bias' : `${fixed(e.mean, d(e.mean)).replace('-', '')}${u} ${e.mean > 0 ? 'fast' : 'slow'} on average`;
  return `RMS error ${fixed(e.rms, d(e.rms))}${u} over the last ${windowSec} s, ${mean}`;
}

const VERDICT_ICONS: Record<string, IconName> = { check: 'check', alert: 'alert', stopSign: 'stopSign', info: 'info' };
const VERDICT_TEXT_CLASS: Record<string, string> = { ok: '', warn: 'sp-warn', fail: 'sp-warn err', info: '' };

/**
 * The overlay (none without `overlay`): `row` goes under the legend, the RMS speed error over the window (refreshed
 * twice a second) and "Suggest kV and kA"; `card` is the suggestion, drawn over the plot's corner until dismissed, so the
 * graph keeps its size. Icon plus words for every state; the result is announced (role status).
 */
function useFeedforwardOverlay(
  overlay: FeedforwardOverlayProps | undefined,
  setpointTopic: string,
  measTopic: string,
  windowSec: number,
  units: string | undefined,
  replaying: boolean,
): { row: ReactNode; card: ReactNode } {
  const [err, setErr] = useState<VelocityError | null>(null);
  const [result, setResult] = useState<Suggestion | null>(null);
  // a plain reason when there is nothing to fit (no applied volts in the window)
  const [noFit, setNoFit] = useState('');
  const resultId = useId();
  const on = !!overlay;
  const voltsTopic = overlay?.voltsTopic ?? '';
  const model = overlay?.model ?? 'simple';
  useInterval(() => setErr(velocityError(getSeries(setpointTopic), getSeries(measTopic), visibleWindow(windowSec))), on ? 500 : null);
  // another mechanism: an old suggestion no longer matches the graph
  useEffect(() => {
    setResult(null);
    setNoFit('');
  }, [setpointTopic, measTopic, voltsTopic, model]);
  if (!overlay) return { row: null, card: null };
  const u = units?.trim() || undefined;
  const speedU = u ?? 'units/s';
  const accelU = /\/s$/.test(speedU) ? `${speedU}²` : `${speedU}/s`;
  const suggest = () => {
    const velocity = getSeries(measTopic);
    const volts = voltsTopic ? getSeries(voltsTopic) : undefined;
    const win = visibleWindow(windowSec);
    if (!velocity || !volts || !volts.t.some((t) => t >= win.from && t <= win.to)) {
      setResult(null);
      setNoFit(`No applied volts in the last ${windowSec} s, so there is nothing to fit. Run the mechanism, then try again.`);
      return;
    }
    setNoFit('');
    setResult(suggestFeedforward({ velocity, volts, window: win, model, current: overlay.current?.(), units: u }));
  };
  const dismiss = () => {
    setResult(null);
    setNoFit('');
  };
  const g = result?.gains;
  const row = (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
      <span className="hint mono" style={{ minWidth: 0 }} title="Root mean square of the measured minus the target speed over the window the graph shows">
        {err ? rmsText(err, windowSec, u) : `RMS error over the last ${windowSec} s`}
      </span>
      {voltsTopic ? (
        <button
          type="button"
          className="btn small ghost"
          onClick={suggest}
          disabled={!err?.n}
          aria-controls={resultId}
          title={replaying ? 'Fit kS, kV, and kA from the speed and applied volts of the replayed window' : 'Fit kS, kV, and kA from the speed and applied volts the graph shows now'}
        >
          <Icon name="chart" size={14} /> Suggest kV and kA
        </button>
      ) : (
        <span className="hint" title="The robot sends no applied volts for this mechanism (role appliedVolts), so the fit has nothing to work from">
          Applied volts are needed to suggest kV and kA.
        </span>
      )}
    </div>
  );
  const card = (
    <div
      id={resultId}
      role="status"
      aria-live="polite"
      style={{ position: 'absolute', top: 8, right: 8, zIndex: 2, maxWidth: 'min(330px, calc(100% - 16px))', maxHeight: 'calc(100% - 16px)', overflow: 'auto' }}
    >
      {!result && noFit && (
        <div className="sp-subcard" style={{ gap: 4, background: 'var(--panel)' }}>
          <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="label">No suggestion</span>
            <button type="button" className="btn small ghost" onClick={dismiss} title="Hide this message">
              <Icon name="x" size={13} /> Dismiss
            </button>
          </div>
          <div className="sp-warn">
            <Icon name="alert" size={14} />
            <span>{noFit}</span>
          </div>
        </div>
      )}
      {result && (
        <div className="sp-subcard" style={{ gap: 4, background: 'var(--panel)' }}>
          <div className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="label">{result.ok ? 'Suggested feedforward' : g ? 'Suggested, with problems' : 'No suggestion'}</span>
            <button type="button" className="btn small ghost" onClick={dismiss} title="Hide the suggestion">
              <Icon name="x" size={13} /> Dismiss
            </button>
          </div>
          {g ? (
            <ul className="sp-col mono" style={{ gap: 2, listStyle: 'none', margin: 0, padding: 0, fontSize: 13 }}>
              <li>
                kS {sig3(g.kS)} V{result.change.kS != null ? ` (${changeText(result.change.kS)})` : ''}
              </li>
              <li>
                kV {sig3(g.kV)} V per {speedU}
                {result.change.kV != null ? ` (${changeText(result.change.kV)})` : ''}
              </li>
              <li>
                kA {sig3(g.kA)} V per {accelU}
                {result.change.kA != null ? ` (${changeText(result.change.kA)})` : ''}
                {result.kAUnreliable ? ', not reliable' : ''}
              </li>
            </ul>
          ) : (
            <div className="sp-warn">
              <Icon name="alert" size={14} />
              <span>{result.reason}</span>
            </div>
          )}
          {result.verdicts
            .filter((v) => v.level !== 'ok')
            .slice(0, 3)
            .map((v) => (
              <div key={v.id} className={VERDICT_TEXT_CLASS[v.level] || 'sp-note'}>
                <Icon name={VERDICT_ICONS[v.icon] ?? 'info'} size={14} />
                <span>{v.text}</span>
              </div>
            ))}
          {g && (
            <div className="sp-note">
              <Icon name="info" size={14} />
              <span>From this window only: try it, then check the graph. Steady speeds fit kV; speed changes fit kA.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
  return { row, card };
}

const NO_MARKS: readonly TimedMark[] = [];
