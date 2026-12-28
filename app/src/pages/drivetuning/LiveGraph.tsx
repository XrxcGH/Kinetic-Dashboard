// A small time graph for drive test samples: speeds on the left axis, power
// on a second axis at the right and the battery voltage on a third (outer right), drawn with the same chart stack and
// palette as the other graphs (uPlot).  The legend is text with a line sample beside each name (solid, dashed, or
// dotted), so no series is told apart by color alone.
import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import { axisSplits, axisValues } from '../../lib/plotAxis';
import { cssVar, seriesColor } from '../../lib/theme';
import { palette, useElementSize, useStyleVersion } from '../../lib/canvas';

export interface GraphSeries {
  label: string;
  data: (number | null)[];
  /** left: the main values; right: power (0 to 1); volts: the battery, on the outer right axis. */
  axis: 'left' | 'right' | 'volts';
  /** Dashed line (power, or a "before" trace); volts are dotted. */
  dash?: boolean;
  /** Series color index (theme series palette). */
  color: number;
}

export function LiveGraph({ x, series, leftLabel, rightLabel, label, height = 200 }: { x: number[]; series: GraphSeries[]; leftLabel: string; rightLabel?: string; label: string; height?: number }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const plotRef = useRef<uPlot | null>(null);
  const styleVersion = useStyleVersion();
  const shape = series.map((s) => `${s.label}|${s.axis}|${s.dash ? 1 : 0}|${s.color}`).join(',');
  const hasRight = series.some((s) => s.axis === 'right');
  const hasVolts = series.some((s) => s.axis === 'volts');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const P = palette();
    const font = `11px ${cssVar('--font-mono') || 'monospace'}`;
    // 52 px, and more where a label needs it ("-0.0005"): the tick (5), the gap (4), and a little air beside it.
    const valueSize = (u: uPlot, labels: string[] | null): number => {
      u.ctx.save();
      u.ctx.font = font;
      const widest = Math.max(0, ...(labels ?? []).map((t) => u.ctx.measureText(t).width));
      u.ctx.restore();
      return Math.max(52, Math.ceil(widest) + 13);
    };
    const axis = (scale: string, text: string, side?: number): uPlot.Axis => ({
      scale,
      splits: axisSplits,
      label: text,
      labelFont: font,
      labelSize: 18,
      stroke: P.text2,
      font,
      grid: { show: scale === 'x' || scale === 'v', stroke: P.border, width: 1 },
      ticks: { stroke: P.border, width: 1, size: 5 },
      gap: 4,
      size: scale === 'x' ? 36 : scale === 'b' ? 58 : valueSize,
      // Volts read in tenths (the battery scale spans at least 1 V, so its ticks never repeat).
      ...(scale === 'b' ? { values: (_u: uPlot, ticks: number[]) => ticks.map((v) => v.toFixed(1)) } : scale === 'x' ? {} : { values: axisValues }),
      ...(side !== undefined ? { side } : {}),
    });
    const opts: uPlot.Options = {
      width: Math.max(160, el.clientWidth),
      height,
      pxAlign: false,
      legend: { show: false },
      cursor: { drag: { x: false, y: false }, points: { show: false } },
      scales: {
        x: { time: false },
        v: { auto: true },
        p: { auto: true },
        b: { auto: true, range: (_u, min, max) => [Math.floor(min * 2) / 2 - 0.5, Math.ceil(max * 2) / 2 + 0.5] },
      },
      series: [
        {},
        ...series.map((s) => ({
          label: s.label,
          scale: s.axis === 'right' ? 'p' : s.axis === 'volts' ? 'b' : 'v',
          stroke: seriesColor(s.color),
          width: 1.75,
          dash: s.axis === 'volts' ? [2, 3] : s.dash ? [6, 4] : undefined,
          spanGaps: true,
          points: { show: false },
        })),
      ],
      axes: [axis('x', 'Time (s)'), axis('v', leftLabel), ...(hasRight ? [axis('p', rightLabel ?? '', 1)] : []), ...(hasVolts ? [axis('b', 'Battery (V)', 1)] : [])],
    };
    const u = new uPlot(opts, [[], ...series.map(() => [])] as unknown as uPlot.AlignedData, el);
    plotRef.current = u;
    return () => {
      u.destroy();
      plotRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleVersion, shape, leftLabel, rightLabel, height]);

  useEffect(() => {
    const u = plotRef.current;
    const el = ref.current;
    if (u && el && size.width > 0) u.setSize({ width: Math.max(160, el.clientWidth), height });
  }, [size.width, height]);

  const data = useMemo(() => [x, ...series.map((s) => s.data)] as unknown as uPlot.AlignedData, [x, series]);
  useEffect(() => {
    plotRef.current?.setData(data);
  }, [data, styleVersion, shape]);

  return (
    <figure className="dt-graph" aria-label={label}>
      <div ref={ref} className="dt-graph-plot" style={{ height }} />
      <figcaption className="dt-graph-legend">
        {series.map((s) => (
          <span key={s.label} className="dt-legend-item">
            <svg width="22" height="8" aria-hidden className="dt-legend-line">
              <line x1="1" y1="4" x2="21" y2="4" stroke={seriesColor(s.color)} strokeWidth="2" strokeDasharray={s.axis === 'volts' ? '2 3' : s.dash ? '5 3' : undefined} />
            </svg>
            {s.label}
            {s.axis === 'right' && rightLabel ? ' (right axis)' : s.axis === 'volts' ? ' (outer right axis)' : ''}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** The graph series of a drive test's samples: speeds (left) and the mean motor power (right). */
export function sampleSeries(columns: readonly string[] | null, rows: readonly (readonly number[])[]): { x: number[]; series: GraphSeries[] } {
  if (!columns || !rows.length) return { x: [], series: [] };
  const col = (name: string) => {
    const i = columns.indexOf(name);
    return i < 0 ? null : rows.map((r) => (Number.isFinite(r[i]) ? r[i] : null));
  };
  const x = (col('t') ?? rows.map((_, i) => i)) as number[];
  const series: GraphSeries[] = [];
  const add = (name: string, label: string, color: number) => {
    const c = col(name);
    if (c && c.some((v) => v != null && Math.abs(v) > 1e-9)) series.push({ label, data: c, axis: 'left', color });
  };
  if (columns.includes('ea')) {
    add('ea', 'Along-path error (in)', 0);
    add('ec', 'Off-path error (in)', 1);
  } else {
    add('vx', 'Forward speed (in/s)', 0);
    add('vy', 'Left speed (in/s)', 1);
    add('w', 'Turn rate (rad/s)', 2);
  }
  const ps = columns.map((c, i) => (/^p\d+$/.test(c) ? i : -1)).filter((i) => i >= 0);
  if (ps.length) {
    series.push({
      label: 'Mean power',
      data: rows.map((r) => {
        const v = ps.map((i) => Math.abs(r[i])).filter(Number.isFinite);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
      }),
      axis: 'right',
      dash: true,
      color: 3,
    });
  }
  const vb = col('vbatt');
  if (vb && vb.some((v) => v != null && v > 0)) series.push({ label: 'Battery (V)', data: vb, axis: 'volts', color: 4 });
  return { x, series };
}

/** The last `seconds` of a time graph's data (the live view's window); the whole graph when it is shorter. */
export function lastSeconds(data: { x: number[]; series: GraphSeries[] }, seconds: number): { x: number[]; series: GraphSeries[] } {
  const n = data.x.length;
  if (!n || !(seconds > 0) || data.x[n - 1] - data.x[0] <= seconds) return data;
  const from = data.x[n - 1] - seconds;
  let i = 0;
  while (i < n && data.x[i] < from) i++;
  return { x: data.x.slice(i), series: data.series.map((s) => ({ ...s, data: s.data.slice(i) })) };
}
