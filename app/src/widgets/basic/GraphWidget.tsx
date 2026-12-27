// The Graph widget: lines over time with a legend of live values.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { toNumber } from '../../robot/history';
import { formatNumber, legendDecimals, unitsInLabel } from '../../lib/format';
import { SERIES_COLORS } from '../../lib/theme';
import { useRobot } from '../../robot/store';
import { MissingState, TopicState, Unbound, WidgetState, missingTitle, shortName, useTopicState } from './common';
import { GraphSettings } from './GraphSettings';
import { TimeChart, type ChartSeries } from './TimeChart';

/**
 * A Graph card's saved config.  Every field after windowSec is optional, so a layout saved before a field existed
 * draws exactly as it did.  Each line (ChartSeries) may be dashed, stepped, or on the right axis; graph presets
 * (graphPresets.ts) build these.
 */
export interface GraphCfg {
  series: ChartSeries[];
  windowSec: number;
  yMin?: number;
  yMax?: number;
  showLegend?: boolean;
  /** A solid line at zero; the left range widens to show it (error plots). */
  zeroLine?: boolean;
  /** Title of the right axis ("Applied volts"), for lines with axis 'right'. */
  rightLabel?: string;
}

/**
 * Legend chip: color dot, name, live value.  A compact chip shows the dot and the value; its name is still read out.
 * A chip never clips: when the name and the value do not fit on one line, the value wraps under the name (the chip
 * grows a line); only a name wider than the whole legend on its own is shortened, with the full name and the topic in
 * the tooltip.  After each new value it calls onRender, so the graph re-measures its legend in the same commit (a
 * longer value can wrap the legend, and the plot must shrink before the browser draws or measures it).
 */
function LegendValue({ s, i, compact, right, onRender }: { s: ChartSeries; i: number; compact: boolean; right: boolean; onRender(): void }) {
  const v = useThrottledTopic(s.topic);
  // Decimals by the line's units (the topic's units, else the units in its label): one width as the value changes.
  const metaUnits = useRobot((st) => st.topics[s.topic]?.meta?.units);
  const decimals = legendDecimals(typeof metaUnits === 'string' && metaUnits.trim() ? metaUnits : unitsInLabel(s.label));
  useLayoutEffect(onRender);
  const n = toNumber(v);
  // A line whose topic this robot does not publish (the full topic list arrived without it) says so: '!' and words.
  const missing = useTopicState(s.topic, v !== undefined) === 'missing';
  const name = s.label || shortName(s.topic) || s.topic;
  const color = s.color || `var(--series-${(i % 8) + 1}, currentColor)`;
  // A dashed line has a dashed swatch (the non-color cue), and a line on the right axis says so with an "R".
  const swatch = s.dashed ? { background: `linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px, ${color} 7px)` } : { background: color };
  // The tooltip always holds the full name (a label is not part of the topic) and the topic.
  const where = s.topic.includes(name) ? s.topic : `${name}: ${s.topic}`;
  // A chip with a line option (its dash or "R" takes a little room) always names the line first and says when it is on
  // the right axis.
  const optioned = !!s.dashed || right;
  const optionTip = `${name}: ${s.topic}${right ? ', right axis' : ''}`;
  const tip = missing ? `${missingTitle(s.topic, true, name)}\n${where}. Choose another topic in the settings.` : optioned ? optionTip : where;
  return (
    <span className={`bw-legend-chip ${missing ? 'missing' : ''}`} title={tip}>
      <span className="bw-legend-name">
        <span className={s.dashed ? 'bw-swatch dashed' : 'bw-swatch'} style={swatch} />
        <span className={compact ? 'sr-only' : 'truncate'} data-audit-allow-truncate={compact ? undefined : ''}>
          {name}
        </span>
        {right && (
          <span className="bw-legend-axis">
            <span aria-hidden>R</span>
            <span className="sr-only">right axis</span>
          </span>
        )}
      </span>
      {missing ? (
        <b className="bw-legend-missing">
          <span aria-hidden>!</span>
          <span className="sr-only">not published</span>
        </b>
      ) : (
        <b className="mono">{Number.isFinite(n) ? formatNumber(n, decimals).replace(/^-(0(\.0+)?)$/, '$1') : '–'}</b>
      )}
    </span>
  );
}

/** Height of a one-row legend (a 27 px chip beside the 28 px pause button), its usual two-row cap, the most a legend
 *  may take on a tall card (chips that wrap their value take two lines), and the smallest plot the legend may leave. */
const LEGEND_ROW_H = 28;
const LEGEND_MAX_H = 58;
const LEGEND_TALL_H = 104;
const MIN_PLOT_H = 40;

/**
 * Hides the chips that end past the legend's height cap (the box clips at its max-height), so a chip is shown whole
 * or not at all: chips fill rows in order, so every chip after the first hidden one is hidden too.  Those lines stay
 * on the plot and in its hover readout.  A hidden chip is transparent, not removed, so a screen reader still reads
 * every line's name and value.  Exported for tests.
 */
export function fitLegendChips(box: HTMLElement) {
  const chips = [...box.children] as HTMLElement[];
  for (const c of chips) c.style.opacity = '';
  const limit = box.clientHeight;
  let over = false;
  for (const c of chips) {
    if (!over && c.offsetTop + c.offsetHeight > limit + 0.5) over = true;
    if (over) c.style.opacity = '0';
  }
}

/**
 * The lines a graph draws: the series that have a topic.  A series whose topic is '' (an automatic line that found
 * nothing, or a line just added in the settings) draws nothing and has no legend row; the saved config keeps it.  A
 * line after a skipped one keeps the color of its own place in the list, so lines do not change color as others fill.
 */
function drawnSeries(series: readonly ChartSeries[]): ChartSeries[] {
  const out: ChartSeries[] = [];
  series.forEach((s, i) => {
    if (!s.topic) return;
    out.push(s.color || out.length === i ? s : { ...s, color: `var(--series-${(i % 8) + 1}, ${SERIES_COLORS[i % SERIES_COLORS.length]})` });
  });
  return out;
}

function Graph({ config, width, height, openSettings }: WidgetProps<GraphCfg>) {
  const [paused, setPaused] = useState(false);
  const legendRef = useRef<HTMLDivElement>(null);
  const [legendH, setLegendH] = useState(28);
  // Chart, legend, the compact rule, "No lines yet", and the waiting overlay all work on the lines that have a topic.
  const series = useMemo(() => drawnSeries(config.series ?? []), [config.series]);
  const topics = series.map((s) => s.topic);
  // A right axis shows only while a line stays on the left (TimeChart): only then does the legend mark its lines "R".
  const split = series.some((s) => s.axis === 'right') && series.some((s) => s.axis !== 'right');
  const anyValue = useRobot((st) => series.some((s) => !!s.topic && st.values[s.topic] !== undefined));
  const state = useTopicState(topics, anyValue);
  // Many robots publish their mechanism topics only once an OpMode runs: until then they "aren't published yet".
  // The plot always wins over the legend: with two or more lines a short card keeps the legend to one row of compact
  // chips (dot and value; lines whose chip does not fit stay on the plot and in its hover readout), and a card too
  // short for even that shows the plot alone.
  const compact = series.length > 1 && height - LEGEND_MAX_H - 6 < MIN_PLOT_H;
  // The chips' height cap: one row when compact; else two rows, or more on a tall card while the plot keeps MIN_PLOT_H.
  const legendCap = compact ? LEGEND_ROW_H - 1 : Math.max(LEGEND_MAX_H, Math.min(LEGEND_TALL_H, height - 6 - MIN_PLOT_H));
  // One row (one line, or compact chips) is LEGEND_ROW_H tall; two rows are measured (the legend is then shown, so the
  // measurement is current).  Predicting the one-row height keeps a hidden legend from staying hidden on a stale size.
  const expectedLegendH = compact || series.length < 2 ? LEGEND_ROW_H : Math.min(legendH, legendCap);
  const legend = !state && config.showLegend !== false && series.length > 0 && height - expectedLegendH - 6 >= MIN_PLOT_H;

  // The legend wraps to a second row when the chips do not fit: measure it so the plot takes exactly the rest (on a
  // resize, and in the commit of every new legend value).
  const measureLegend = useCallback(() => {
    const el = legendRef.current;
    if (!el) return;
    if (el.firstElementChild instanceof HTMLElement) fitLegendChips(el.firstElementChild);
    const h = el.offsetHeight;
    setLegendH((prev) => (prev === h ? prev : h));
  }, []);
  useLayoutEffect(() => {
    const el = legendRef.current;
    if (!el) return;
    measureLegend();
    const ro = new ResizeObserver(measureLegend);
    ro.observe(el);
    return () => ro.disconnect();
  }, [legend, measureLegend, legendCap]);

  if (series.length === 0 || state === 'unbound')
    return <Unbound title="No lines yet" hint="Drop a number topic here, or add lines in the settings." action={openSettings ? { label: 'Add lines', onClick: openSettings, icon: 'gear' } : null} />;
  if (state) {
    // No samples yet: a faint ghost of the plot with the state over it.
    return (
      <div className="bw-graph ws-host">
        <TimeChart
          series={series}
          width={Math.max(20, width)}
          height={height}
          windowSec={config.windowSec || 10}
          yMin={config.yMin}
          yMax={config.yMax}
          zeroLine={config.zeroLine}
          rightLabel={config.rightLabel}
          ghost
          ariaLabel="Empty graph"
        />
        {series.length === 1 ? (
          <TopicState kind={state} topic={series[0].topic} overlay />
        ) : state === 'missing' ? (
          <MissingState topic={series.map((s) => s.topic)} overlay action={openSettings ? { label: 'Choose topics', onClick: openSettings, icon: 'gear' } : null} />
        ) : (
          <WidgetState kind={state} overlay />
        )}
      </div>
    );
  }
  const chartH = height - (legend ? legendH + 6 : 0);
  return (
    <div className="bw-graph">
      {legend && (
        <div className={`bw-legend ${compact ? 'compact' : ''}`} ref={legendRef}>
          <div className="bw-legend-chips" style={{ maxHeight: legendCap }}>
            {series.map((s, i) => (
              <LegendValue key={`${s.topic}-${i}`} s={s} i={i} compact={compact} right={split && s.axis === 'right'} onRender={measureLegend} />
            ))}
          </div>
          {/* Freeze, not Pause: next to live robot data "Pause" reads like pausing the robot.  It only holds the
              plot (the robot keeps running), and Unfreeze goes back to the live plot.  The word says the state, so
              there is no aria-pressed. */}
          <button
            type="button"
            className={`btn ghost small bw-pause ${paused ? 'on' : ''}`}
            onClick={() => setPaused(!paused)}
            title={paused ? 'Unfreeze: the graph follows the robot again' : 'Freeze the graph to read it (the robot keeps running)'}
          >
            {paused ? 'Unfreeze' : 'Freeze'}
          </button>
        </div>
      )}
      {chartH >= 24 && (
        // Without the legend there is no Unfreeze button, so the plot cannot stay frozen.
        <TimeChart
          series={series}
          width={Math.max(20, width)}
          height={chartH}
          windowSec={config.windowSec || 10}
          yMin={config.yMin}
          yMax={config.yMax}
          zeroLine={config.zeroLine}
          rightLabel={config.rightLabel}
          paused={legend && paused}
        />
      )}
    </div>
  );
}

export const graph: WidgetDefinition<GraphCfg> = {
  type: 'graph',
  name: 'Graph',
  category: 'Graphs',
  description: 'Numbers over time. Drop more topics on it to add lines; hover to read values; Freeze to hold the plot.',
  icon: 'chart',
  bodyPadding: 10,
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 3, h: 3 },
  defaultConfig: (t?: TopicInfo) => ({ series: t ? [{ topic: t.name }] : [], windowSec: 10, showLegend: true }),
  fit: (t) => (t.type === 'double' ? 6 : t.kind === 'telemetry' ? 3 : t.type === 'boolean' ? 1 : 0),
  acceptTopic: (c, t) =>
    t.type === 'double' || t.type === 'boolean' || t.type === 'string'
      ? { ...c, series: [...(c.series ?? []).filter((s) => s.topic !== t.name), { topic: t.name }] }
      : null,
  topicsOf: (c) => (c.series ?? []).map((s) => s.topic),
  component: Graph,
  settings: GraphSettings,
};
