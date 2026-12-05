// uPlot chart of recorded topics over time.  Drag to zoom, double-click to reset.  Colors follow the theme.
// `zoomTo` (seconds) zooms the time axis from outside, such as a click in the viewer's Events list.  The zoom the user
// is looking at (from a drag or from zoomTo) is kept when the plot is rebuilt for another topic or theme; a
// double-click shows the whole recording again.
// `marks` draws the recording's marks and events (ticks with labels) and its match phase bands through the one marker
// renderer, `marksPlugin` in robot/events.ts.  New marks (a legend toggle, another selected event) only redraw the plot.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { marksPlugin, type MarkPlotData } from '../../robot/events';
import { cssVar, seriesColor } from '../../lib/theme';
import { useStyleVersion } from '../../lib/canvas';
import { formatNumber } from '../../lib/format';

/** An x range that covers the data (to within a millisecond) is no zoom. */
const FULL_EPS_S = 0.001;

export function RecordingPlot({
  times,
  columns,
  names,
  labels,
  zoomTo,
  marks,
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
      stroke: text,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: border, width: 1 },
      label,
      labelFont: '12px ' + (cssVar('--font-ui') || 'sans-serif'),
      font: tickFont,
      ...(fit ? { size: valueAxisSize } : {}),
    });
    const first = times.length ? times[0] : 0;
    const last = times.length ? times[times.length - 1] : 0;
    const opts: uPlot.Options = {
      width: Math.max(200, el.clientWidth),
      height: Math.max(120, el.clientHeight - 40),
      scales: { x: { time: false } },
      cursor: { drag: { x: true, y: false, setScale: true } },
      legend: { show: true, live: true },
      series: [
        { label: 'Time (s)', value: (_u, v) => (v == null ? '–' : v.toFixed(3)) },
        ...names.map((n, i) => ({
          label: shown[i] ?? n,
          stroke: seriesColor(i),
          width: 1.5,
          spanGaps: true,
          points: { show: false },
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
    const u = new uPlot(opts, [times, ...columns] as unknown as uPlot.AlignedData, el);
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
  }, [times, columns, names, legend, styleVersion]);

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
  return <div ref={hostRef} className="rec-plot" />;
}
