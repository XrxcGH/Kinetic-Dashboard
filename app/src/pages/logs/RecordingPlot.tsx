// uPlot chart of recorded topics over time.  Drag to zoom, double-click to reset.  Colors follow the theme.
// `zoomTo` (seconds) zooms the time axis from outside, such as a click in the viewer's Events list.  The zoom the user
// is looking at (from a drag or from zoomTo) is kept when the plot is rebuilt for another topic or theme; a
// double-click shows the whole recording again.
// `marks` draws the recording's marks and events (ticks with labels) and its match phase bands through the one marker
// renderer, `marksPlugin` in robot/events.ts.  New marks (a legend toggle, another selected event) only redraw the plot.
// `hold` draws topics the robot sends only when they change: level until the next value (holdLine.ts).
import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import { marksPlugin, type MarkPlotData } from '../../robot/markPlot';
import { axisSplits, axisValues } from '../../lib/plotAxis';
import { cssVar, seriesColor } from '../../lib/theme';
import { useStyleVersion } from '../../lib/canvas';
import { formatNumber } from '../../lib/format';
import { plural } from '../../lib/text';
import { heldAt, traceHeld, type HoldRule } from './holdLine';

/** An x range that covers the data (to within a millisecond) is no zoom. */
const FULL_EPS_S = 0.001;

/** No real reading is this large: some sensors send such a number when they see nothing. */
const TOO_LARGE = 1e30;

/** The columns without the numbers that would flatten every other value of the plot, how many those are, and whether nothing else is there. */
export function withoutTooLarge(columns: (number | null)[][]): { drawn: (number | null)[][]; left: number; none: boolean } {
  let left = 0;
  let others = false;
  for (const c of columns)
    for (const v of c) {
      if (v == null) continue;
      if (Math.abs(v) >= TOO_LARGE) left++;
      else others = true;
    }
  if (!left) return { drawn: columns, left, none: false };
  return { drawn: columns.map((c) => c.map((v) => (v != null && Math.abs(v) >= TOO_LARGE ? null : v))), left, none: !others };
}

/** uPlot's path of a held line.  A pixel column with many corners draws only its lowest, highest, and last one. */
function heldPath(rule: HoldRule): uPlot.Series.PathBuilder {
  return (u, si, i0, i1) => {
    const path = new Path2D();
    const yScale = u.series[si].scale ?? 'y';
    let x = NaN;
    let lo = 0;
    let hi = 0;
    let y = 0;
    const flush = () => {
      if (Number.isNaN(x) || lo === hi) return;
      path.lineTo(x, lo);
      path.lineTo(x, hi);
      path.lineTo(x, y);
    };
    traceHeld(u.data[0], u.data[si] as (number | null)[], i0, i1, rule, (t, v, start) => {
      const px = Math.round(u.valToPos(t, 'x', true));
      const py = Math.round(u.valToPos(v, yScale, true));
      if (start || px !== x) {
        flush();
        if (start) path.moveTo(px, py);
        else path.lineTo(px, py);
        x = px;
        lo = hi = y = py;
      } else {
        lo = Math.min(lo, py);
        hi = Math.max(hi, py);
        y = py;
      }
    });
    flush();
    return { stroke: path };
  };
}

export function RecordingPlot({
  times,
  columns,
  names,
  labels,
  zoomTo,
  marks,
  hold,
  breakAtNulls = false,
}: {
  times: number[];
  columns: (number | null)[][];
  names: string[];
  /** What the legend calls each series (default: its name). */
  labels?: string[];
  /** Zooms the time axis to [min, max] seconds; pass a new array to zoom again, even to the same range. */
  zoomTo?: readonly [number, number] | null;
  /** Marks and phase bands to draw, in seconds from the start of the recording (the plot's x axis). */
  marks?: MarkPlotData | null;
  /** How each column stands between its samples (null or left out: straight lines from sample to sample). */
  hold?: readonly (HoldRule | null)[];
  /** A null is missing data: the line stops there.  Default: it only means that another series has a sample there. */
  breakAtNulls?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  // The x range shown (null = all of it), kept across rebuilds.
  const viewRef = useRef<[number, number] | null>(null);
  // What the marks plugin draws: read on every redraw, so a change redraws without rebuilding the plot.
  const marksRef = useRef<MarkPlotData | null | undefined>(marks);
  marksRef.current = marks;
  // Bumps after the theme, team color, or corner radius is applied to <html>, so the rebuilt plot reads the new colors.
  const styleVersion = useStyleVersion();
  const { drawn, left, none } = useMemo(() => withoutTooLarge(columns), [columns]);
  const legend = (labels && labels.length === names.length ? labels : names).join('\u0000');

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !names.length) return;
    const keep = viewRef.current;
    const text = cssVar('--text-2') || '#b9afd2';
    const grid = cssVar('--grid-line') || 'rgba(127,127,127,0.1)';
    const border = cssVar('--border') || '#444';
    const shown = legend.split('\u0000');
    const tickFont = '11px ' + (cssVar('--font-mono') || 'monospace');
    // The value axis is as wide as its widest label (uPlot's fixed 50 px cut off labels such as "12.445" when a tall plot
    // or a narrow data range picks fine steps); 18 px = tick (10) + gap (5) + a little air.
    const measure = document.createElement('canvas').getContext('2d');
    if (measure) measure.font = tickFont;
    const valueAxisSize = (_u: uPlot, values: string[] | null): number => {
      if (!measure || !values || !values.length) return 50;
      return Math.max(50, Math.ceil(Math.max(...values.map((v) => measure.measureText(String(v)).width))) + 18);
    };
    const axis = (label?: string, fit = false): uPlot.Axis => ({
      splits: axisSplits,
      stroke: text,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: border, width: 1 },
      label,
      labelFont: '12px ' + (cssVar('--font-ui') || 'sans-serif'),
      font: tickFont,
      values: axisValues,
      ...(fit ? { size: valueAxisSize } : {}),
    });
    const first = times.length ? times[0] : 0;
    const lastSample = times.length ? times[times.length - 1] : 0;
    const last = Math.max(lastSample, ...(hold ?? []).map((r) => r?.until ?? 0));
    let from = first;
    const opts: uPlot.Options = {
      width: Math.max(200, el.clientWidth),
      height: Math.max(120, el.clientHeight - 40),
      scales: {
        x: {
          time: false,
          range: (_u, min, max) => {
            // all of the samples: also show the last values standing until the end
            // (uPlot pads the range of one sample alone on both sides)
            const all =
              times.length === 1 ? last > first && min < first && max > first : Math.abs(min - first) <= FULL_EPS_S && Math.abs(max - lastSample) <= FULL_EPS_S;
            from = all ? first : min;
            return all ? [first, last] : [min, max];
          },
        },
        y: {
          range: (u, min, max) => {
            // a level line that comes in from before the window counts too, or it would run outside the plot
            const held = (hold ?? []).flatMap((r, i) => {
              const v = r && u.series[i + 1].show !== false ? heldAt(times, drawn[i], from, r) : null;
              return v === null ? [] : [v];
            });
            const all = min == null ? held : [min, max, ...held];
            return all.length ? uPlot.rangeNum(Math.min(...all), Math.max(...all), 0.1, true) : [null, null];
          },
        },
      },
      cursor: { drag: { x: true, y: false, setScale: true } },
      legend: { show: true, live: true },
      series: [
        { label: 'Time (s)', value: (_u, v) => (v == null ? '–' : v.toFixed(3)) },
        ...names.map((n, i) => ({
          label: shown[i] ?? n,
          stroke: seriesColor(i),
          width: 1.5,
          spanGaps: !breakAtNulls,
          points: { show: false },
          ...(hold?.[i] ? { paths: heldPath(hold[i]!) } : {}),
          value: (_u: uPlot, v: number | null) => (v == null ? '–' : formatNumber(v)),
        })),
      ],
      axes: [axis('seconds'), axis(undefined, true)],
      plugins: [marksPlugin(() => marksRef.current)],
      hooks: {
        setScale: [
          (u, key) => {
            if (key !== 'x') return;
            const { min, max } = u.scales.x;
            if (min == null || max == null) return;
            viewRef.current = min > first + FULL_EPS_S || max < last - FULL_EPS_S ? [min, max] : null;
          },
        ],
      },
    };
    const u = new uPlot(opts, [times, ...drawn] as unknown as uPlot.AlignedData, el);
    plotRef.current = u;
    const fit = () => {
      const legendEl = u.root.querySelector('.u-legend') as HTMLElement | null;
      const lh = legendEl ? legendEl.offsetHeight + 6 : 40;
      u.setSize({ width: Math.max(200, el.clientWidth), height: Math.max(120, el.clientHeight - lh) });
    };
    fit();
    if (keep) u.setScale('x', { min: keep[0], max: keep[1] });
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (plotRef.current === u) plotRef.current = null;
      u.destroy();
    };
  }, [times, drawn, names, legend, hold, styleVersion]);

  useEffect(() => {
    plotRef.current?.redraw(false);
  }, [marks]);

  useEffect(() => {
    if (!zoomTo || !(zoomTo[1] > zoomTo[0])) return;
    const u = plotRef.current;
    if (u) u.setScale('x', { min: zoomTo[0], max: zoomTo[1] });
    // no plot yet (no topic picked): the plot opens at this range
    else viewRef.current = [zoomTo[0], zoomTo[1]];
  }, [zoomTo]);

  if (!names.length) return <div className="nodata">Pick one or more numeric topics on the left to plot them.</div>;
  if (!times.length) return <div className="nodata">The selected topics have no numeric samples in this recording.</div>;
  if (none)
    return <div className="nodata">No data to plot: every value is beyond ±1e+30. Some sensors send such a number when they see nothing.</div>;
  return (
    <>
      {left > 0 && (
        <p className="hint" role="note" style={{ margin: '0 0 4px' }}>
          Not drawn: {plural(left, 'value')} beyond ±1e+30. Some sensors send such a number when they see nothing.
        </p>
      )}
      <div ref={hostRef} className="rec-plot" />
    </>
  );
}
