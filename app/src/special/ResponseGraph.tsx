// Live uPlot graph of setpoint vs measurement (+ band, error, output) over the last N seconds, from topic history.
// Draws in requestAnimationFrame at ~30 fps; no React re-render per frame.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { getSeries, latestTime } from '../robot/history';
import { robotNowMs } from '../robot/store';
import { cssVar, useTheme } from '../lib/theme';
import { heldAt, lowerIndex } from './stepResponse';
import { useElementSize } from './util';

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
  const theme = useTheme((s) => s.theme);
  const hasBand = p.bandFrac != null;
  const hasOut = !!p.outputTopic;
  const showErr = !!p.showError;

  // (re)create the plot when the theme or the series set changes
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const text = cssVar('--text-2');
    const grid = cssVar('--border');
    const font = `11px ${cssVar('--font-mono') || 'monospace'}`;
    const axis = (scale: string, side?: number): uPlot.Axis => ({
      scale,
      ...(side != null ? { side } : {}),
      stroke: text,
      font,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: grid, width: 1 },
      size: 46,
    });
    const series: uPlot.Series[] = [
      {},
      { label: p.setpointLabel ?? 'Setpoint', stroke: cssVar('--warn'), width: 2, paths: uPlot.paths.stepped!({ align: 1 }) },
      { label: p.measLabel ?? 'Measured', stroke: cssVar('--accent'), width: 2 },
    ];
    if (hasBand) {
      series.push({ label: 'Band −', stroke: cssVar('--go'), width: 1, dash: [4, 4] });
      series.push({ label: 'Band +', stroke: cssVar('--go'), width: 1, dash: [4, 4] });
    }
    if (showErr) series.push({ label: 'Error', stroke: cssVar('--stop'), width: 1, scale: 'err' });
    if (hasOut) series.push({ label: 'Output', stroke: cssVar('--info'), width: 1, scale: 'out' });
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
    };
    const data: uPlot.AlignedData = series.map(() => []) as unknown as uPlot.AlignedData;
    const u = new uPlot(opts, data, el);
    plotRef.current = u;
    return () => {
      u.destroy();
      plotRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, hasBand, hasOut, showErr]);

  useEffect(() => {
    const u = plotRef.current;
    const el = ref.current;
    if (u && el && size.width > 0 && size.height > 0) u.setSize({ width: Math.max(100, size.width), height: Math.max(60, size.height) });
  }, [size.width, size.height]);

  // data loop
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop);
      if (ts - last < 33) return;
      last = ts;
      const u = plotRef.current;
      if (!u) return;
      const q = propsRef.current;
      const sp = getSeries(q.setpointTopic);
      const ms = getSeries(q.measTopic);
      const out = q.outputTopic ? getSeries(q.outputTopic) : undefined;
      const now = robotNowMs() > 0 ? robotNowMs() / 1000 : latestTime();
      const t0 = now - q.windowSec;
      const base = ms && ms.t.length ? ms : sp;
      const xs: number[] = [];
      if (base && base.t.length) {
        const i0 = Math.max(0, lowerIndex(base.t, t0) - 1);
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
      u.setData(cols as unknown as uPlot.AlignedData);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [hasBand, hasOut, showErr]);

  const legend: { label: string; color: string; dash?: boolean }[] = [
    { label: p.setpointLabel ?? 'Setpoint', color: 'var(--warn)' },
    { label: p.measLabel ?? 'Measured', color: 'var(--accent)' },
  ];
  if (hasBand) legend.push({ label: `±${((p.bandFrac ?? 0) * 100).toFixed(0)}% band`, color: 'var(--go)', dash: true });
  if (showErr) legend.push({ label: 'Error (right axis)', color: 'var(--stop)' });
  if (hasOut && !showErr) legend.push({ label: 'Output (right axis)', color: 'var(--info)' });
  else if (hasOut) legend.push({ label: 'Output', color: 'var(--info)' });
  return (
    <div className="sp-col sp-fill" style={{ gap: 2 }}>
      <div
        ref={ref}
        className="sp-grow"
        role="img"
        aria-label={`Graph of ${p.setpointLabel ?? 'setpoint'} and ${p.measLabel ?? 'measurement'} over the last ${p.windowSec} seconds`}
        style={{ overflow: 'hidden' }}
      />
      <div className="row hint" style={{ gap: 12, justifyContent: 'center' }} aria-hidden>
        {legend.map((l) => (
          <span key={l.label} className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
            <span style={{ width: 14, height: 0, borderTop: `2px ${l.dash ? 'dashed' : 'solid'} ${l.color}` }} />
            {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}
