// Scatter plus fitted line for the characterization fits: drag a
// box on the plot, then Exclude (key E) or Include (key I) the points inside it, with on-screen buttons for both; the
// fit reruns on every change.  Points beyond 3 sigma of the first fit start excluded and ringed ("pre-marked"), and a
// residual view plots y minus the fit.  Same chart stack as the other graphs (uPlot, theme palette).  The keys work
// only while the plot has focus (no global key handler; Esc stays the page's STOP).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import uPlot from 'uplot';
import { fitLine, fitThroughOrigin, updateExclusion, type LineFit, type SelectBox } from './characterize/fit';
import { axisSplits, axisValues } from '../lib/plotAxis';
import { cssVar } from '../lib/theme';
import { plural } from '../lib/text';
import { palette, useElementSize, useStyleVersion } from '../lib/canvas';
import '../components/panelKit.css';
import './testControls.css';

/** 'line' = y = intercept + slope·x (kS and kV); 'origin' = y = slope·x. */
export type ScatterModel = 'line' | 'origin';
export type ScatterView = 'data' | 'residuals';

// ------------------------------------------------------------------------------------------------ pure helpers

/** The fit of y on x with the excluded points left out. */
export function fitScatter(x: ArrayLike<number>, y: ArrayLike<number>, exclude: ArrayLike<boolean> | undefined, model: ScatterModel): LineFit {
  const opts = exclude ? { exclude } : {};
  return model === 'origin' ? fitThroughOrigin(x, y, opts) : fitLine(x, y, opts);
}

/**
 * The starting exclusion: points beyond 3 sigma of a fit over every point (fit.ts outliers), one pass.  All false when
 * the fit is refused (too few points).
 */
export function premarkedExclusion(x: ArrayLike<number>, y: ArrayLike<number>, model: ScatterModel): boolean[] {
  const f = fitScatter(x, y, undefined, model);
  const out: boolean[] = new Array(x.length).fill(false);
  if (!f.ok) return out;
  for (let i = 0; i < x.length; i++) out[i] = !!f.outliers[i];
  return out;
}

/** What a key does while the plot has focus: E excludes and I includes the boxed points; nothing else is taken. */
export function scatterKeyAction(key: string): 'exclude' | 'include' | null {
  if (key === 'e' || key === 'E') return 'exclude';
  if (key === 'i' || key === 'I') return 'include';
  return null;
}

/** Plot columns, sorted by x (uPlot needs ascending x); points with a non-finite x or y are left out. */
export interface ScatterColumns {
  xs: number[];
  /** Points in the fit (filled dots). */
  used: (number | null)[];
  /** Points left out (hollow dots). */
  excluded: (number | null)[];
  /** Pre-marked or 3-sigma points (rings over the dots). */
  flagged: (number | null)[];
  /** The fitted line (data view) or the zero line (residual view). */
  line: (number | null)[];
  /** Original index of each plotted point. */
  index: number[];
}

/** The value each point plots at in a view: y, or y minus the fit. */
export function viewValues(x: ArrayLike<number>, y: ArrayLike<number>, fit: LineFit, view: ScatterView): number[] {
  const out: number[] = new Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = view === 'data' ? y[i] : fit.ok ? y[i] - predict(fit, x[i]) : NaN;
  return out;
}

function predict(fit: LineFit, x: number): number {
  return (Number.isFinite(fit.intercept) ? fit.intercept : 0) + fit.slope * x;
}

export function scatterColumns(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  exclude: ArrayLike<boolean>,
  flags: ArrayLike<boolean>,
  fit: LineFit,
  view: ScatterView,
): ScatterColumns {
  const v = viewValues(x, y, fit, view);
  const index: number[] = [];
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(v[i])) index.push(i);
  index.sort((a, b) => x[a] - x[b] || a - b);
  const cols: ScatterColumns = { xs: [], used: [], excluded: [], flagged: [], line: [], index };
  for (const i of index) {
    cols.xs.push(x[i]);
    cols.used.push(exclude[i] ? null : v[i]);
    cols.excluded.push(exclude[i] ? v[i] : null);
    cols.flagged.push(flags[i] ? v[i] : null);
    cols.line.push(view === 'residuals' ? 0 : fit.ok ? predict(fit, x[i]) : null);
  }
  return cols;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return n.toExponential(3);
  return Number(n.toPrecision(4)).toString();
}

/** One line under the plot: "Slope 0.0123, intercept 0.045, R² 0.993: 118 of 120 points." (or the fit's refusal). */
export function fitSummary(fit: LineFit, total: number, labels: { slope?: string; intercept?: string } = {}): string {
  if (!fit.ok) return fit.reason ?? 'Not enough points to fit.';
  const parts = [`${labels.slope ?? 'Slope'} ${fmt(fit.slope)}`];
  if (fit.params > 1) parts.push(`${labels.intercept ?? 'intercept'} ${fmt(fit.intercept)}`);
  parts.push(`R² ${Number.isFinite(fit.r2) ? fit.r2.toFixed(3) : 'n/a'}`);
  return `${parts.join(', ')}: ${fit.n} of ${plural(total, 'point')}.`;
}

// ------------------------------------------------------------------------------------------------ axis room

/**
 * Clear space (CSS px) between a value axis's widest tick label and its title.  uPlot sets the rotated title against
 * the inner edge of its band, so this is nearly all the room there is: more than one em (11 px), as the audit asks of
 * labels on a shared line.
 */
export const AXIS_TITLE_CLEAR = 16;
/** uPlot's default minimum spacing between x ticks (CSS px). */
const X_SPACE_MIN = 50;
const INCR_MANTISSAS = [1, 2, 2.5, 5];

/** Width (CSS px) a value axis needs: its widest tick label, the tick, the gap, and clear space before the title. */
export function valueAxisSize(labelWidth: number, tickSize: number, gap: number): number {
  return Math.ceil(Math.max(0, labelWidth) + tickSize + gap + AXIS_TITLE_CLEAR);
}

/** The finest uPlot-style tick step (1, 2, 2.5, or 5 times a power of ten) that keeps ticks `space` px apart. */
export function tickIncrement(range: number, dim: number, space: number): number {
  if (!(range > 0) || !(dim > 0) || !(space > 0)) return 1;
  const raw = (range * space) / dim;
  let e = Math.floor(Math.log10(raw));
  for (let k = 0; k < 3; k++, e++) {
    for (const m of INCR_MANTISSAS) {
      const inc = m * 10 ** e;
      if (inc >= raw * (1 - 1e-9)) return inc;
    }
  }
  return 10 ** e;
}

/** Decimals a tick step needs (0.25: 2; 500: 0), at most uPlot's 3. */
export function stepDecimals(step: number): number {
  for (let d = 0; d < 3; d++) {
    const s = step * 10 ** d;
    if (Math.abs(s - Math.round(s)) < 1e-6 * Math.max(1, Math.abs(s))) return d;
  }
  return 3;
}

/**
 * The widest tick labels an x scale can show at a step: both ends rounded out to the step, with the step's decimals
 * (uPlot's labels use the locale's grouping, "-10,000"), so the spacing never underestimates a label.
 */
export function endTickLabels(min: number, max: number, step: number, locale?: string): string[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(step > 0)) return [];
  const d = stepDecimals(step);
  const f = new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
  return [Math.floor(min / step) * step, Math.ceil(max / step) * step].map((v) => f.format(v === 0 ? 0 : v));
}

/** Minimum px between x ticks: the widest label plus two em of clear space (the audit asks one em), at least 50. */
export function xTickSpace(labelWidth: number, em: number): number {
  return Math.max(X_SPACE_MIN, Math.ceil(labelWidth + 2 * em));
}

// ------------------------------------------------------------------------------------------------ component

export interface ScatterFitProps {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** Axis names with units ("Velocity (in/s)", "Power"). */
  xLabel: string;
  yLabel: string;
  model?: ScatterModel;
  /** Start with the 3-sigma points excluded (default true). */
  premark?: boolean;
  /** Names of the fitted values in the summary ("kV", "kS"). */
  slopeLabel?: string;
  interceptLabel?: string;
  /** Called with the fit and the exclusion mask whenever either changes. */
  onFit?(fit: LineFit, exclude: boolean[]): void;
}

interface DataState {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  model: ScatterModel;
  premark: boolean;
  exclude: boolean[];
  flags: boolean[];
}

function freshData(x: ArrayLike<number>, y: ArrayLike<number>, model: ScatterModel, premark: boolean): DataState {
  const flags = premark ? premarkedExclusion(x, y, model) : new Array<boolean>(x.length).fill(false);
  return { x, y, model, premark, exclude: flags.slice(), flags };
}

export function ScatterFit(p: ScatterFitProps) {
  const model = p.model ?? 'line';
  const premark = p.premark ?? true;
  const [data, setData] = useState<DataState>(() => freshData(p.x, p.y, model, premark));
  // New points (or a new model): start over, during render so the old mask never meets the new data.
  let cur = data;
  if (data.x !== p.x || data.y !== p.y || data.model !== model || data.premark !== premark) {
    cur = freshData(p.x, p.y, model, premark);
    setData(cur);
  }
  const [view, setView] = useState<ScatterView>('data');
  const [box, setBox] = useState<SelectBox | null>(null);

  const fit = useMemo(() => fitScatter(cur.x, cur.y, cur.exclude, model), [cur.x, cur.y, cur.exclude, model]);
  const flags = useMemo(() => cur.flags.map((f, i) => f || !!fit.outliers[i]), [cur.flags, fit]);
  const cols = useMemo(() => scatterColumns(cur.x, cur.y, cur.exclude, flags, fit, view), [cur.x, cur.y, cur.exclude, flags, fit, view]);

  const onFitRef = useRef(p.onFit);
  onFitRef.current = p.onFit;
  useEffect(() => {
    onFitRef.current?.(fit, cur.exclude);
  }, [fit, cur.exclude]);

  const [ref, size] = useElementSize<HTMLDivElement>();
  const plotRef = useRef<uPlot | null>(null);
  const styleVersion = useStyleVersion();
  const viewRef = useRef(view);
  viewRef.current = view;

  // (re)create the plot when the theme or the view changes
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const P = palette();
    const FONT_PX = 11;
    const font = `${FONT_PX}px ${cssVar('--font-mono') || 'monospace'}`;
    const TICK = 6;
    const GAP = 4;
    // Tick labels measured in the axis font (CSS px), so five-digit and negative values ("-10,000" ticks/s) never crowd.
    const textWidth = (u: uPlot, texts: readonly string[]): number => {
      const ctx = u.ctx;
      ctx.save();
      ctx.font = font;
      let w = 0;
      for (const t of texts) if (t) w = Math.max(w, ctx.measureText(t).width);
      ctx.restore();
      return w;
    };
    // The y axis is as wide as its widest label plus the tick, the gap, and clear space before the title.  uPlot's
    // later layout passes may pick finer ticks ("2.5" after "5"), so a pass only ever widens the axis: it settles, and
    // the labels it finally draws always fit.
    const ySize: uPlot.Axis.Size = (u, values, axisIdx, cycleNum) => {
      const ax = u.axes[axisIdx] as uPlot.Axis & { _size?: number };
      const need = valueAxisSize(textWidth(u, (values ?? []).map((v) => (v == null ? '' : String(v)))), TICK, GAP);
      return cycleNum > 1 && ax._size ? Math.max(ax._size, need) : need;
    };
    // The x ticks sit at least the widest label plus two em apart, so neighbors never touch.
    const xSpace: Exclude<uPlot.Axis.Space, number> = (u, _axisIdx, min, max, dim) => {
      const step = tickIncrement(max - min, dim, 50);
      return xTickSpace(textWidth(u, [...endTickLabels(min, max, step), ...axisValues(u, axisSplits(u, 0, min, max, step), 0, 0, step)]), FONT_PX);
    };
    const axis = (scale: string, label: string): uPlot.Axis => ({
      scale,
      splits: axisSplits,
      values: axisValues,
      label,
      labelFont: font,
      labelSize: 18,
      stroke: P.text2,
      font,
      grid: { stroke: P.border, width: 1 },
      ticks: { stroke: P.border, width: 1, size: TICK },
      gap: GAP,
      ...(scale === 'x' ? { size: 40, space: xSpace } : { size: ySize }),
    });
    const noPath = () => null;
    const series: uPlot.Series[] = [
      {},
      { label: 'Used', stroke: P.accent, fill: P.accent, width: 1, paths: noPath, points: { show: true, size: 6, width: 1, stroke: P.accent, fill: P.accent } },
      { label: 'Excluded', stroke: P.muted, width: 1, paths: noPath, points: { show: true, size: 7, width: 1.5, stroke: P.muted, fill: P.bg2 } },
      { label: '3 sigma', stroke: P.warn, width: 1, paths: noPath, points: { show: true, size: 13, width: 1.5, stroke: P.warn, fill: 'transparent' } },
      { label: viewRef.current === 'residuals' ? 'Zero' : 'Fit', stroke: P.text, width: 2, spanGaps: true, points: { show: false } },
    ];
    const opts: uPlot.Options = {
      width: Math.max(120, el.clientWidth),
      height: Math.max(120, el.clientHeight),
      pxAlign: false,
      legend: { show: false },
      cursor: { drag: { x: true, y: true, setScale: false }, points: { show: false } },
      scales: { x: { time: false }, y: { auto: true } },
      series,
      axes: [axis('x', p.xLabel), axis('y', viewRef.current === 'residuals' ? `Residual: ${p.yLabel}` : p.yLabel)],
      hooks: {
        setSelect: [
          (u) => {
            const s = u.select;
            if (s.width < 3 || s.height < 3) {
              setBox(null);
              return;
            }
            setBox({
              x0: u.posToVal(s.left, 'x'),
              x1: u.posToVal(s.left + s.width, 'x'),
              y0: u.posToVal(s.top + s.height, 'y'),
              y1: u.posToVal(s.top, 'y'),
            });
          },
        ],
      },
    };
    const u = new uPlot(opts, [[], [], [], [], []] as unknown as uPlot.AlignedData, el);
    plotRef.current = u;
    setBox(null);
    return () => {
      u.destroy();
      plotRef.current = null;
    };
  }, [styleVersion, view, p.xLabel, p.yLabel]);

  useEffect(() => {
    const u = plotRef.current;
    const el = ref.current;
    if (u && el && size.width > 0 && size.height > 0) u.setSize({ width: Math.max(120, el.clientWidth), height: Math.max(120, el.clientHeight) });
  }, [size.width, size.height]);

  useEffect(() => {
    plotRef.current?.setData([cols.xs, cols.used, cols.excluded, cols.flagged, cols.line] as unknown as uPlot.AlignedData);
  }, [cols, styleVersion, view]);

  function applyBox(mode: 'exclude' | 'include') {
    if (!box) return;
    const yv = viewValues(cur.x, cur.y, fit, view);
    const next = updateExclusion(cur.exclude, cur.x, yv, box, mode);
    setData({ ...cur, exclude: next });
    plotRef.current?.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
    setBox(null);
  }

  function includeAll() {
    setData({ ...cur, exclude: new Array<boolean>(cur.x.length).fill(false) });
  }

  /** Back to the starting exclusion (the 3-sigma pre-marks only); the keyboard path that needs no box. */
  function resetToPremarks() {
    setData({ ...cur, exclude: cur.flags.slice() });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target !== e.currentTarget) return;
    const a = scatterKeyAction(e.key);
    if (!a || !box) return;
    e.preventDefault();
    applyBox(a);
  }

  const total = cols.index.length; // points without a value are not plotted or fitted
  const excludedCount = cur.exclude.reduce((n, v) => n + (v ? 1 : 0), 0);
  const premarked = cur.flags.reduce((n, v) => n + (v ? 1 : 0), 0);
  const atPremarks = cur.exclude.every((v, i) => v === cur.flags[i]);
  const summary = fitSummary(fit, total, { slope: p.slopeLabel, intercept: p.interceptLabel });

  return (
    <div className="sf">
      <div
        className="sf-plot sp-plot"
        tabIndex={0}
        role="group"
        aria-label={`${p.yLabel} against ${p.xLabel}. Drag a box over points, then press E to exclude or I to include them.`}
        aria-keyshortcuts="E I"
        onKeyDown={onKeyDown}
      >
        <div ref={ref} className="sf-canvas" role="img" aria-label={`Scatter plot with the fitted line. ${summary}`} />
      </div>
      <div className="sp-legend sf-legend" aria-hidden>
        <span className="item">
          <span className="swatch dot sf-c-used" />
          Used
        </span>
        <span className="item">
          <span className="sf-swatch-hollow" />
          Excluded
        </span>
        <span className="item">
          <span className="sf-swatch-ring" />
          Beyond 3 sigma
        </span>
        <span className="item">
          <span className="swatch sf-c-line" />
          {view === 'residuals' ? 'Zero' : 'Fit'}
        </span>
      </div>
      <div className="sf-tools">
        <button type="button" className="btn small" disabled={!box} onClick={() => applyBox('exclude')} aria-keyshortcuts="E">
          Exclude selected (E)
        </button>
        <button type="button" className="btn small" disabled={!box} onClick={() => applyBox('include')} aria-keyshortcuts="I">
          Include selected (I)
        </button>
        <button type="button" className="btn small ghost" disabled={excludedCount === 0} onClick={includeAll}>
          Include all
        </button>
        {premarked > 0 && (
          <button type="button" className="btn small ghost" disabled={atPremarks} onClick={resetToPremarks}>
            Exclude the 3-sigma points
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => setView(view === 'residuals' ? 'data' : 'residuals')}>
          {view === 'residuals' ? 'Show the data' : 'Show residuals'}
        </button>
      </div>
      <p className="sf-summary" role="status" aria-live="polite">
        {summary}
        {excludedCount > 0 ? ` ${excludedCount} excluded.` : ''}
      </p>
      {premarked > 0 && (
        <p className="sf-note">
          {premarked === 1 ? '1 point was' : `${premarked} points were`} beyond 3 sigma and start excluded. To include{' '}
          {premarked === 1 ? 'it' : 'them'} again, drag a box over {premarked === 1 ? 'it' : 'them'} and press I, or use
          Include all.
        </p>
      )}
    </div>
  );
}
