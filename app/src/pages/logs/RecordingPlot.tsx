// uPlot chart of recorded topics over time.  Drag to zoom, double-click to reset.  Colors follow the theme.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import { SERIES_COLORS, cssVar } from '../../lib/theme';
import { useStyleVersion } from '../../lib/canvas';
import { formatNumber } from '../../lib/format';

export function RecordingPlot({ times, columns, names }: { times: number[]; columns: (number | null)[][]; names: string[] }) {
  const hostRef = useRef<HTMLDivElement>(null);
  // Bumps after the theme, team color, or corner radius is applied to <html>, so the rebuilt plot reads the new colors.
  const styleVersion = useStyleVersion();

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !names.length) return;
    const text = cssVar('--text-2') || '#b9afd2';
    const grid = cssVar('--grid-line') || 'rgba(127,127,127,0.1)';
    const border = cssVar('--border') || '#444';
    const axis = (label?: string): uPlot.Axis => ({
      stroke: text,
      grid: { stroke: grid, width: 1 },
      ticks: { stroke: border, width: 1 },
      label,
      labelFont: '12px ' + (cssVar('--font-ui') || 'sans-serif'),
      font: '11px ' + (cssVar('--font-mono') || 'monospace'),
    });
    const opts: uPlot.Options = {
      width: Math.max(200, el.clientWidth),
      height: Math.max(120, el.clientHeight - 40),
      scales: { x: { time: false } },
      cursor: { drag: { x: true, y: false, setScale: true } },
      legend: { show: true, live: true },
      series: [
        { label: 'Time (s)', value: (_u, v) => (v == null ? '–' : v.toFixed(3)) },
        ...names.map((n, i) => ({
          label: n,
          stroke: SERIES_COLORS[i % SERIES_COLORS.length],
          width: 1.5,
          spanGaps: true,
          points: { show: false },
          value: (_u: uPlot, v: number | null) => (v == null ? '–' : formatNumber(v)),
        })),
      ],
      axes: [axis('seconds'), axis()],
    };
    const u = new uPlot(opts, [times, ...columns] as unknown as uPlot.AlignedData, el);
    const fit = () => {
      const legend = u.root.querySelector('.u-legend') as HTMLElement | null;
      const lh = legend ? legend.offsetHeight + 6 : 40;
      u.setSize({ width: Math.max(200, el.clientWidth), height: Math.max(120, el.clientHeight - lh) });
    };
    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
    };
  }, [times, columns, names, styleVersion]);

  if (!names.length) return <div className="nodata">Pick one or more numeric topics on the left to plot them.</div>;
  if (!times.length) return <div className="nodata">The selected topics have no numeric samples in this recording.</div>;
  return <div ref={hostRef} className="rec-plot" />;
}
