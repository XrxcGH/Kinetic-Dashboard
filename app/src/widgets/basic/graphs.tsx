// Graph, radial gauge, gyro dial, number bar, voltage view, battery, and encoder widgets.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { roleMetaOf, type TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { getSeries, latestTime, toNumber } from '../../robot/history';
import { formatNumber, legendDecimals, unitsInLabel } from '../../lib/format';
import { wrapDeg } from '../../lib/num';
import { SERIES_COLORS } from '../../lib/theme';
import { useRobot } from '../../robot/store';
import {
  BATTERY_LOW,
  BATTERY_TEXT,
  BATTERY_WARN,
  batteryLevel,
  batteryStatus,
  batteryTopic,
  isDefaultBatteryLimits,
  oldBatteryStatus,
  sharedBatteryLevel,
  useBatteryAtRest,
  useOldSince,
  useOpRunning,
  type BatteryLevel,
  type BatteryStatus,
} from '../../robot/selectors';
import {
  Check,
  Field,
  FieldGrid,
  MissingState,
  NumberInput,
  SCALE_H,
  SCALE_H_TICKS,
  STATUS_GLYPH,
  Seg,
  ThresholdFields,
  TickScale,
  TopicPicker,
  TopicState,
  Unbound,
  WidgetState,
  clamp,
  droppable,
  missingTitle,
  scaleWidth,
  shortName,
  tickLabel,
  useTopicState,
  type ThresholdCfg,
} from './common';
import { TimeChart, type ChartSeries } from './TimeChart';
import {
  centeredTextBox,
  gaugeBands,
  gaugeLabels,
  gaugeLabelsAt,
  gaugeStatus,
  gaugeValueSize,
  hasLimits,
  niceTickMarks,
  TICK_FONT,
  TICK_LEN,
  type GaugeLimits,
  type LabelBox,
} from './ticks';
import { niceScale, niceScaleWidth } from './niceScale';
import './battery.css';
import { needleReach, needleUnder, outsideEndLabels } from './dialLayout';

/** The topic holds something that is not a number (a string or an array). */
function NotANumber({ topic }: { topic: string }) {
  return <WidgetState kind="error" title="Not a number" hint={`${topic} does not hold a number. Choose a number topic in the settings.`} />;
}

// ------------------------------------------------------------------------------------------------ graph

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

function GraphSettings({ config, setConfig }: WidgetSettingsProps<GraphCfg>) {
  const series = config.series ?? [];
  const patchLine = (i: number, patch: Partial<ChartSeries>) => setConfig({ series: series.map((x, j) => (j === i ? withLineOptions(x, patch) : x)) });
  const anyRight = series.some((s) => s.axis === 'right');
  const split = anyRight && series.some((s) => s.axis !== 'right');
  return (
    <>
      <Field label="Lines" group hint="You can also drop a topic on the graph to add a line.">
        <div className="bw-settings-rows">
          {series.map((s, i) => (
            <div key={i} className="bw-settings-row bw-graph-line">
              <div className="bw-graph-line-main">
                <input
                  type="color"
                  className="input bw-color-input"
                  value={s.color || SERIES_COLORS[i % SERIES_COLORS.length]}
                  aria-label={`Color of line ${i + 1}`}
                  title="Line color"
                  onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })}
                />
                <div className="bw-grow">
                  <TopicPicker value={s.topic} ariaLabel={`Topic of line ${i + 1}`} onChange={(topic) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, topic } : x)) })} />
                </div>
                <input
                  className="input bw-row-label"
                  placeholder="Label"
                  aria-label={`Label of line ${i + 1}`}
                  value={s.label ?? ''}
                  onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                />
                <button type="button" className="btn ghost small icon" aria-label={`Remove line ${i + 1}`} title="Remove line" onClick={() => setConfig({ series: series.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
              <div className="bw-line-options">
                <Seg
                  label={`Axis of line ${i + 1}`}
                  value={s.axis === 'right' ? 'right' : 'left'}
                  options={[
                    { value: 'left', label: 'Left axis' },
                    { value: 'right', label: 'Right axis' },
                  ]}
                  onChange={(axis) => patchLine(i, { axis })}
                />
                <Check checked={!!s.dashed} onChange={(dashed) => patchLine(i, { dashed })}>
                  Dashed<span className="sr-only">, line {i + 1}</span>
                </Check>
                <Check checked={!!s.stepped} onChange={(stepped) => patchLine(i, { stepped })}>
                  Stepped<span className="sr-only">, line {i + 1}</span>
                </Check>
              </div>
            </div>
          ))}
          {series.length === 0 && <span className="hint">No lines yet.</span>}
          <div>
            <button type="button" className="btn small" onClick={() => setConfig({ series: [...series, { topic: '' }] })}>
              + Add a line
            </button>
          </div>
        </div>
      </Field>
      <FieldGrid>
        <Field label="Seconds shown">
          <NumberInput value={config.windowSec} onChange={(windowSec) => setConfig({ windowSec: windowSec ?? 10 })} />
        </Field>
        <Field label="Y minimum" hint={split ? 'Left axis. Empty = automatic.' : 'Empty = automatic.'}>
          <NumberInput value={config.yMin} onChange={(yMin) => setConfig({ yMin })} placeholder="Automatic" />
        </Field>
        <Field label="Y maximum" hint={split ? 'Left axis. Empty = automatic.' : 'Empty = automatic.'}>
          <NumberInput value={config.yMax} onChange={(yMax) => setConfig({ yMax })} placeholder="Automatic" />
        </Field>
      </FieldGrid>
      {anyRight && (
        <Field label="Right axis label" hint="Shown up the right edge. The right axis shows while at least one line stays on the left.">
          <input
            className="input"
            value={config.rightLabel ?? ''}
            placeholder="For example: Applied volts"
            onChange={(e) => setConfig({ rightLabel: e.target.value || undefined })}
          />
        </Field>
      )}
      <Check checked={!!config.zeroLine} onChange={(zeroLine) => setConfig({ zeroLine: zeroLine || undefined })}>
        Show a line at zero (the range widens to include it)
      </Check>
      <Check checked={config.showLegend !== false} onChange={(showLegend) => setConfig({ showLegend })}>
        Show the legend with live values
      </Check>
    </>
  );
}

/**
 * A line with these options changed.  An option set back to its default is removed, not saved as false or 'left', so a
 * line whose options were tried and undone saves exactly as before.
 */
export function withLineOptions(s: ChartSeries, patch: Partial<ChartSeries>): ChartSeries {
  const out: ChartSeries = { ...s, ...patch };
  if (!out.dashed) delete out.dashed;
  if (!out.stepped) delete out.stepped;
  if (out.axis !== 'right') delete out.axis;
  return out;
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

// ------------------------------------------------------------------------------------------------ radial gauge

/**
 * A role bind saved in a card's config (DEFAULT-TABS §2.1): which config key is found automatically, and how.  The full
 * type is RoleBind in dashboard/roleBind.ts; widgets only carry it, so a loose shape is enough here.
 */
interface SavedRoleBind {
  key: string;
  bind: string;
  [k: string]: unknown;
}

/** Topic, range, units, and decimals: what the gauge and the number bar share (RangeSettings). */
interface RangeCfg {
  topic: string;
  min: number;
  max: number;
  units?: string;
  precision?: number;
  /** Role binds (empty keys are found automatically by the dashboard). */
  roles?: SavedRoleBind[];
}

interface GaugeCfg extends RangeCfg, ThresholdCfg {
  /** 'even' (absent): five labels at 0, 25, 50, 75, and 100 %.  'nice': labels at 1-2-5 steps (4, 6, 8, 10, 12). */
  scale?: 'even' | 'nice';
  /** A topic whose value is marked with a notch outside the dial (a setpoint). */
  targetTopic?: string;
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

const GAUGE_START = Math.PI * 0.8;
const GAUGE_SWEEP = Math.PI * 1.4;

/** Options of a GaugeDial beyond its range: the scale, the amber and red limits, and the target notch. */
export interface GaugeDialOptions extends GaugeLimits {
  /** 'even' (absent): 21 ticks and five labels at 0, 25, 50, 75, and 100 %.  'nice': majors at 1-2-5 steps. */
  scale?: 'even' | 'nice';
  /** The target notch: a number draws it; null keeps its room while the target is not known yet; undefined: none. */
  target?: number | null;
}

export interface GaugeDialProps {
  /** The value (undefined or not finite: no data, an idle needle and "–"). */
  value: number | undefined;
  min: number;
  max: number;
  units?: string;
  precision?: number;
  options?: GaugeDialOptions;
  width: number;
  height: number;
  /** What the dial shows, for its aria-label ("VelocityTps"). */
  name?: string;
  /** Ease the needle: only when updates are at least 50 ms apart (see the motion rules). */
  smooth?: boolean;
  /**
   * Take keyboard focus (DEFAULT-TABS §11): Tab stops on the dial, which shows the widget body's focus ring and is read
   * out by its aria-label (the value, units, and range).  Off where a host already focuses a wrapper around the dial
   * (a Mechanisms card), so Tab does not stop twice.
   */
  focusable?: boolean;
}

/** Ticks closer than this (px along the tick circle) are too dense: a nice scale then drops its minor ticks. */
const MIN_TICK_GAP = 4;

/**
 * The radial dial itself, with no topic of its own: the gauge widget, the Mechanisms card, and the Robot speed card
 * draw their values with it.  The dial spans 252 degrees with the gap at the bottom, where the value sits.
 */
export function GaugeDial({ value, min, max, units, precision, options = {}, width, height, name = '', smooth = true, focusable = false }: GaugeDialProps) {
  const n = value ?? NaN;
  const has = Number.isFinite(n);
  const frac = has ? clamp((n - min) / (max - min || 1), 0, 1) : 0;
  // A target notch sits outside the arc: the dial gives up that room (and only then, so a dial without one is drawn
  // exactly as before).
  const withTarget = options.target !== undefined;
  const r0 = Math.max(10, Math.min(width / 2.2, height / 1.92));
  const notch = withTarget ? clamp(r0 * 0.09, 5, 9) : 0;
  const reserve = withTarget ? notch + 3 : 0;
  const r = withTarget ? Math.max(10, Math.min((width - 2 * reserve) / 2.2, (height - reserve) / 1.92)) : r0;
  const sw = Math.max(5, r * 0.17);
  const cx = width / 2;
  const cy = reserve + (height - reserve - r * 1.92) / 2 + r * 1.09;
  const a = GAUGE_START + GAUGE_SWEEP * frac;
  const inner = r - sw / 2 - 3;
  const showTicks = r >= 30;
  const showLabels = r >= 46;
  const tickLen = Math.max(4, r * 0.08);
  const labelFont = clamp(r * 0.13, 11, 15);
  // Amber and red: the value carries the number bar's glyph ('!' or '✕') as well as the color, and the label says
  // "low" or "too low" (never color alone).
  const limited = hasLimits(options);
  const status = has ? gaugeStatus(n, options) : ({ level: 'ok', words: '' } as const);
  const numText = has ? formatNumber(n, precision) : '–';
  const glyph = status.level === 'ok' ? '' : `${STATUS_GLYPH[status.level]} `;
  const text = glyph + numText;
  const unitsFont = clamp(r * 0.14, 11, 18);
  const showUnits = !!units && r >= 34;
  const valueY0 = cy + r * (showUnits ? 0.5 : 0.58);
  // Even: five labels around the dial, or three, or the two ends.  Nice: the majors, or every other one, or the two
  // ends.  Whichever set keeps every neighbor apart (long numbers such as -1000 or 2800 on a small dial would otherwise
  // run into each other).  The value number sits between the end labels and shrinks to stay there; on a dial too
  // small for that the end labels move outside the arc (below), or give way where the card has no room there either.
  const nice = options.scale === 'nice';
  const marks = nice ? niceTickMarks(min, max) : null;
  const majors = marks ? marks.filter((m) => m.kind === 'major').map((m) => m.v) : [];
  const labelGeo = { cx, cy, lr: inner - tickLen - labelFont * 0.95, start: GAUGE_START, sweep: GAUGE_SWEEP, font: labelFont };
  const labelsFor = (avoid: LabelBox[] = []) => (nice ? gaugeLabelsAt(majors, min, max, labelGeo, avoid) : gaugeLabels(min, max, labelGeo, avoid));
  const ring = showLabels ? labelsFor() : null;
  // The number's size and the labels that give way to it are worked out for the widest value of the range (not the
  // value shown now), so the number does not change size and the end labels do not come and go as the value moves
  // ("42" to "42.125", or to "! 42" past a limit).
  const span = max - min;
  const chars = [min, max, min + span / 7, max - span / 7].reduce((m, v) => Math.max(m, formatNumber(v, precision).length + (limited ? 2 : 0)), text.length);
  const valueMax = clamp(Math.min(r * 0.36, (r * 1.25) / Math.max(1, chars * 0.6)), 12, 64);
  const valueFont = ring ? gaugeValueSize(ring, cx, valueY0, chars, valueMax, Math.max(12, valueMax * 0.5)) : valueMax;
  // The units sit under the number's line box (its descent, about 0.25 em of the mono face, then the units' ascent,
  // about 1 em of the UI face), so a large number never runs into them; a small one keeps the 1.25-line step.  Where
  // that would push the units past the bottom of a short dial, the pair moves up a little (never onto the hub).
  const unitsStep = Math.max(unitsFont * 1.25, valueFont * 0.26 + unitsFont + 1);
  const lift = showUnits ? clamp(valueY0 + unitsStep + unitsFont * 0.25 + 1 - height, 0, r * 0.12) : 0;
  const valueY = valueY0 - lift;
  const unitsY = valueY + unitsStep;
  // On a dial too short for the units even after that lift (a Mechanisms card at 66 px), the units line is left out
  // rather than cut at the bottom; the dial's label still says them.
  const unitsDrawn = showUnits && unitsY + unitsFont * 0.25 + 1 <= height;
  const valueBoxes = [centeredTextBox(cx, valueY, chars, valueFont), ...(showUnits ? [centeredTextBox(cx, unitsY, units!.length, unitsFont)] : [])];
  const inside = ring ? labelsFor(valueBoxes) : null;
  // Where the number leaves no room for the end labels inside the dial (a small dial: the Speed card, a Mechanisms
  // card), they move outside the arc, beside its round caps, when the card has the room there.  The range then stays
  // on the dial and the number keeps its size.
  const dialLabels = (() => {
    if (!inside) return null;
    const last = inside.placed.length - 1;
    if (last < 1 || (inside.shown.includes(0) && inside.shown.includes(last))) return inside;
    const kept = inside.shown.filter((i) => i !== 0 && i !== last);
    const ends = outsideEndLabels(
      inside.placed[0].text,
      inside.placed[last].text,
      // A target notch at either end of the range sits just outside the cap, so a dial with one keeps that room too
      // (its corners reach 1.17 notch lengths out), whatever the target is now: the labels do not come and go.
      { cx, cy, r, sw, start: GAUGE_START, end: GAUGE_START + GAUGE_SWEEP, width, height, font: labelFont, clear: withTarget ? notch * 1.2 : 0 },
      [...valueBoxes, ...kept.map((i) => inside.placed[i].box)],
    );
    if (!ends) return inside;
    const placed = [...inside.placed];
    placed[0] = ends[0];
    placed[last] = ends[1];
    return { placed, shown: [0, ...kept, last] };
  })();
  // The needle ends before the scale's labels, so it never crosses one.  Where that would leave a stub (wide labels on
  // a small dial) it keeps its length and passes under them.
  const needleFull = inner - (showTicks ? tickLen * 0.4 : 0);
  const labelReach = dialLabels ? needleReach(cx, cy, dialLabels.shown.map((i) => dialLabels.placed[i].box)) : Infinity;
  const needleLen = labelReach >= r * 0.4 ? Math.min(needleFull, labelReach) : needleFull;
  const needleR = needleUnder(cx, cy, a, needleLen, centeredTextBox(cx, valueY, text.length, valueFont), r * 0.15);
  // A nice scale keeps its minor ticks only while they stay apart.
  const shownMarks = (() => {
    if (!marks) return null;
    let gap = Infinity;
    for (let k = 1; k < marks.length; k++) if (marks[k].kind === 'minor' || marks[k - 1].kind === 'minor') gap = Math.min(gap, Math.abs(marks[k].f - marks[k - 1].f) * inner * GAUGE_SWEEP);
    return gap >= MIN_TICK_GAP ? marks : marks.filter((m) => m.kind !== 'minor');
  })();
  const bands = gaugeBands(min, max, options);
  const stripe = Math.max(2, sw * 0.3);
  const target = options.target;
  const tf = target != null && Number.isFinite(target) ? clamp((target - min) / (max - min || 1), 0, 1) : null;
  const angleOf = (f: number) => GAUGE_START + GAUGE_SWEEP * f;
  // A tick at angle `ta` (radians).  The even scale passes its angles exactly as before nice scales existed.
  const tick = (ta: number, major: boolean, key: string | number) => {
    const len = major ? tickLen : tickLen * 0.5;
    return (
      <line
        key={key}
        className={major ? 'bw-dial-tick major' : 'bw-dial-tick'}
        x1={cx + inner * Math.cos(ta)}
        y1={cy + inner * Math.sin(ta)}
        x2={cx + (inner - len) * Math.cos(ta)}
        y2={cy + (inner - len) * Math.sin(ta)}
      />
    );
  };
  const notchPath = (() => {
    if (tf == null) return null;
    const ta = angleOf(tf);
    const r1 = r + sw / 2;
    const r2 = r1 + notch;
    const hw = notch * 0.6;
    const [c, s] = [Math.cos(ta), Math.sin(ta)];
    return `M ${cx + r1 * c} ${cy + r1 * s} L ${cx + r2 * c - hw * s} ${cy + r2 * s + hw * c} L ${cx + r2 * c + hw * s} ${cy + r2 * s - hw * c} Z`;
  })();
  const valueWords = has ? `${numText}${units ? ` ${units}` : ''}${status.words ? `, ${status.words}` : ''}` : 'no data';
  const targetWords = tf != null ? `, target ${formatNumber(target as number, precision)}` : '';
  return (
    <svg
      className="bw-dial"
      width={width}
      height={height}
      role="img"
      tabIndex={focusable ? 0 : undefined}
      aria-label={`${name ? `${name}: ` : ''}${valueWords}${targetWords}, range ${tickLabel(min)} to ${tickLabel(max)}`}
    >
      <path className="bw-dial-track" d={arcPath(cx, cy, r, GAUGE_START, GAUGE_START + GAUGE_SWEEP)} strokeWidth={sw} />
      {bands.map((b, i) => (
        <path key={`band${i}`} d={arcPath(cx, cy, r, angleOf(b.f0), angleOf(b.f1))} strokeWidth={sw} style={{ fill: 'none', stroke: b.level === 'err' ? 'var(--stop-soft)' : 'var(--warn-soft)' }} />
      ))}
      {has && frac > 0.002 && <path className="bw-dial-value" d={arcPath(cx, cy, r, GAUGE_START, a)} strokeWidth={sw} />}
      {/* A solid stripe on the inner edge of each band keeps it visible (3:1) under the value arc too. */}
      {bands.map((b, i) => (
        <path
          key={`edge${i}`}
          d={arcPath(cx, cy, r - sw / 2 + stripe / 2, angleOf(b.f0), angleOf(b.f1))}
          strokeWidth={stripe}
          style={{ fill: 'none', stroke: b.level === 'err' ? 'var(--stop)' : 'var(--warn)' }}
        />
      ))}
      {showTicks && !shownMarks && Array.from({ length: 21 }, (_, i) => tick(GAUGE_START + (GAUGE_SWEEP * i) / 20, i % 5 === 0, i))}
      {showTicks && shownMarks && shownMarks.map((m, i) => tick(angleOf(m.f), m.kind === 'major', i))}
      {notchPath && <path className="bw-dial-target" d={notchPath} />}
      <g className={`bw-needle ${smooth ? 'smooth' : ''} ${has ? '' : 'idle'}`} style={{ transform: `rotate(${(a * 180) / Math.PI}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
        <line x1={cx + r * 0.12} y1={cy} x2={cx + needleR} y2={cy} strokeWidth={Math.max(2.5, r * 0.05)} />
      </g>
      <circle className="bw-dial-hub" cx={cx} cy={cy} r={Math.max(3.5, r * 0.085)} />
      {/* The scale's labels, the number, and the units have a halo in the card color (basic.css .bw-dial-halo), so a
          needle that reaches them passes under them and never runs through the digits. */}
      {dialLabels &&
        dialLabels.shown.map((i) => {
          const l = dialLabels.placed[i];
          return (
            <text key={i} className="bw-dial-label bw-dial-halo mono" x={l.x} y={l.y} fontSize={labelFont} strokeWidth={Math.max(3, labelFont * 0.3)} textAnchor="middle" dominantBaseline="central">
              {l.text}
            </text>
          );
        })}
      <text className="bw-dial-number bw-dial-halo mono" x={cx} y={valueY} textAnchor="middle" fontSize={valueFont} strokeWidth={Math.max(3, valueFont * 0.24)}>
        {glyph && <tspan style={{ fill: status.level === 'err' ? 'var(--stop)' : 'var(--warn)' }}>{glyph}</tspan>}
        {numText}
      </text>
      {unitsDrawn && (
        <text className="bw-dial-units bw-dial-halo" x={cx} y={unitsY} textAnchor="middle" fontSize={unitsFont} strokeWidth={Math.max(3, unitsFont * 0.3)}>
          {units}
        </text>
      )}
    </svg>
  );
}

function Gauge({ config, width, height, updatePeriodMs }: WidgetProps<GaugeCfg>) {
  const raw = useThrottledTopic(config.topic);
  const rawTarget = useThrottledTopic(config.targetTopic || undefined);
  const st = useTopicState(config.topic, raw !== undefined);
  if (st) return <TopicState kind={st} topic={config.topic} />;
  const n = toNumber(raw);
  const t = toNumber(rawTarget);
  return (
    <GaugeDial
      value={Number.isFinite(n) ? n : undefined}
      min={config.min ?? 0}
      max={config.max ?? 100}
      units={config.units}
      precision={config.precision}
      options={{
        scale: config.scale,
        warnBelow: config.warnBelow,
        errBelow: config.errBelow,
        warnAbove: config.warnAbove,
        errAbove: config.errAbove,
        target: config.targetTopic ? (Number.isFinite(t) ? t : null) : undefined,
      }}
      width={width}
      height={height}
      name={shortName(config.topic)}
      smooth={(updatePeriodMs ?? 50) >= 50}
      focusable
    />
  );
}

/** Topic, range, units, and decimals.  Takes the settings props of any config that extends RangeCfg (the bar's too). */
function RangeSettings({ config, setConfig }: { config: RangeCfg; setConfig(patch: Partial<RangeCfg>): void }) {
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <FieldGrid>
        <Field label="Minimum">
          <NumberInput value={config.min} onChange={(min) => setConfig({ min: min ?? 0 })} />
        </Field>
        <Field label="Maximum">
          <NumberInput value={config.max} onChange={(max) => setConfig({ max: max ?? 100 })} />
        </Field>
        <Field label="Units">
          <input className="input" value={config.units ?? ''} placeholder="Such as ticks/s" onChange={(e) => setConfig({ units: e.target.value })} />
        </Field>
        <Field label="Decimal places">
          <NumberInput value={config.precision} onChange={(precision) => setConfig({ precision })} placeholder="Automatic" />
        </Field>
      </FieldGrid>
    </>
  );
}

/** The Scale setting of a gauge or a bar: labels on even splits of the range, or on round 1-2-5 steps. */
function ScaleField({ nice, onChange }: { nice: boolean; onChange: (scale: 'even' | 'nice') => void }) {
  return (
    <Field label="Scale" group hint="Nice numbers put the labels on round steps (for example 4, 6, 8, 10, and 12).">
      <Seg
        label="Scale"
        value={nice ? 'nice' : 'even'}
        options={[
          { value: 'even', label: 'Even' },
          { value: 'nice', label: 'Nice numbers' },
        ]}
        onChange={onChange}
      />
    </Field>
  );
}

/** The gauge's settings: the range, the scale, the amber and red limits, and the target topic. */
function GaugeSettings({ config, setConfig }: WidgetSettingsProps<GaugeCfg>) {
  return (
    <>
      <RangeSettings config={config} setConfig={setConfig} />
      <ScaleField nice={config.scale === 'nice'} onChange={(scale) => setConfig({ scale })} />
      <ThresholdFields config={config} setConfig={setConfig} above />
      <Field label="Target topic" hint="Optional. A notch outside the dial marks this value, for example a setpoint.">
        <TopicPicker value={config.targetTopic ?? ''} types={['double']} onChange={(targetTopic) => setConfig({ targetTopic })} />
      </Field>
    </>
  );
}

export const gauge: WidgetDefinition<GaugeCfg> = droppable<GaugeCfg>({
  type: 'gauge',
  name: 'Radial gauge',
  category: 'Values',
  description: 'A dial with a needle, for speeds and other values with a known range.',
  icon: 'gauge',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({
    topic: t?.name ?? '',
    min: (t?.meta?.min as number) ?? 0,
    max: (t?.meta?.max as number) ?? (/tps|velocity/i.test(t?.name ?? '') ? 2800 : 100),
    units: (t?.meta?.units as string) ?? '',
  }),
  fit: (t) => (t.type === 'double' ? 2 : 0),
  topicsOf: (c) => [c.topic, c.targetTopic ?? ''].filter((n) => !!n),
  component: Gauge,
  settings: GaugeSettings,
});

// ------------------------------------------------------------------------------------------------ gyro / heading

interface GyroCfg {
  topic: string;
  units: 'deg' | 'rad';
  ccwPositive: boolean;
  /** Pose topics carry [x, y, heading]: take element 2. */
  fromPose?: boolean;
}

function Gyro({ config, width, height, updatePeriodMs }: WidgetProps<GyroCfg>) {
  const raw = useThrottledTopic(config.topic);
  // Rotation that never jumps the long way round when the heading wraps (359 -> 0).
  const turn = useRef<number | null>(null);
  const st = useTopicState(config.topic, raw !== undefined);
  if (st === 'unbound') return <Unbound what="a heading topic" />;
  if (st) return <TopicState kind={st} topic={config.topic} />;
  const n = Array.isArray(raw) ? Number(raw[2]) : toNumber(raw);
  if (!Number.isFinite(n)) return <WidgetState kind="error" title="Not a heading" hint={`Choose a number topic or a pose topic [x, y, heading] in the settings.`} />;
  const sent = config.units === 'rad' || Array.isArray(raw) ? (n * 180) / Math.PI : n;
  // In the range of the dial's labels, as on the Field card.
  const deg = config.ccwPositive ? wrapDeg(sent) : ((sent % 360) + 360) % 360;
  // Screen angle: 0 deg points up; counter-clockwise positive turns the pointer left.
  const target = config.ccwPositive ? -deg : deg;
  let rot = target;
  if (turn.current != null) rot = turn.current + ((((target - turn.current) % 360) + 540) % 360) - 180;
  turn.current = rot;

  const R = Math.min(width, height) / 2;
  const sw = Math.max(4, R * 0.1);
  const r = Math.max(6, R - sw / 2 - 1);
  const cx = width / 2;
  const cy = height / 2;
  const inner = r - sw / 2 - 2;
  const showTicks = r >= 26;
  const showLabels = r >= 44;
  const labelFont = clamp(r * 0.15, 11, 16);
  const text = `${formatNumber(deg, 1)}°`;
  const valueFont = clamp(Math.min(r * 0.3, (r * 0.86) / Math.max(1, text.length * 0.6)), 12, 48);
  const labels = [
    { a: 0, t: '0' },
    { a: 90, t: '90' },
    { a: 180, t: '180' },
    { a: 270, t: config.ccwPositive ? '-90' : '270' },
  ];
  const smooth = (updatePeriodMs ?? 50) >= 50;
  const arc = (14 * Math.PI) / 180;
  const tip = inner;
  const base = Math.max(r * 0.5, inner - Math.max(10, r * 0.34));
  const half = Math.max(4, r * 0.1);
  return (
    <svg className="bw-dial" width={width} height={height} role="img" tabIndex={0} aria-label={`Heading ${formatNumber(deg, 1)} degrees`}>
      <circle className="bw-dial-face" cx={cx} cy={cy} r={r} strokeWidth={sw} />
      {showTicks &&
        Array.from({ length: 36 }, (_, i) => {
          const ta = (i * 10 * Math.PI) / 180 - Math.PI / 2;
          const major = i % 9 === 0;
          const len = major ? r * 0.12 : i % 3 === 0 ? r * 0.08 : r * 0.045;
          return (
            <line
              key={i}
              className={major ? 'bw-dial-tick major' : 'bw-dial-tick'}
              x1={cx + inner * Math.cos(ta)}
              y1={cy + inner * Math.sin(ta)}
              x2={cx + (inner - len) * Math.cos(ta)}
              y2={cy + (inner - len) * Math.sin(ta)}
            />
          );
        })}
      {showLabels &&
        labels.map((l) => {
          const la = ((config.ccwPositive ? -l.a : l.a) * Math.PI) / 180 - Math.PI / 2;
          const lr = inner - r * 0.12 - labelFont * 0.85;
          return (
            <text key={l.a} className="bw-dial-label mono" x={cx + lr * Math.cos(la)} y={cy + lr * Math.sin(la)} fontSize={labelFont} textAnchor="middle" dominantBaseline="central">
              {l.t}
            </text>
          );
        })}
      <g className={`bw-needle ${smooth ? 'smooth' : ''}`} style={{ transform: `rotate(${rot}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
        <path className="bw-dial-value" d={arcPath(cx, cy, r, -Math.PI / 2 - arc, -Math.PI / 2 + arc)} strokeWidth={sw} />
        <path className="bw-dial-pointer" d={`M ${cx} ${cy - tip} L ${cx + half} ${cy - base} L ${cx - half} ${cy - base} Z`} />
      </g>
      <text className="bw-dial-number mono" x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontSize={valueFont}>
        {text}
      </text>
    </svg>
  );
}

export const gyro: WidgetDefinition<GyroCfg> = droppable<GyroCfg>({
  type: 'gyro',
  name: 'Gyro (heading dial)',
  category: 'Robot',
  description: 'A compass dial for the robot heading (IMU or odometry). Works with degrees, radians, or a pose topic.',
  icon: 'compass',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: t?.kind === 'pose' || /rad/i.test(t?.name ?? '') ? 'rad' : 'deg', ccwPositive: true, fromPose: t?.kind === 'pose' }),
  fit: (t) => (roleMetaOf(t).role === 'heading' ? 8 : t.kind === 'pose' ? 3 : /heading|yaw|gyro|imu/i.test(t.name) ? 7 : 0),
  component: Gyro,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Topic" hint="A heading number, or a pose topic [x, y, heading].">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <Field label="Units" group>
        <Seg
          label="Heading units"
          value={config.units === 'rad' ? 'rad' : 'deg'}
          options={[
            { value: 'deg', label: 'Degrees' },
            { value: 'rad', label: 'Radians' },
          ]}
          onChange={(units) => setConfig({ units })}
        />
      </Field>
      <Check checked={config.ccwPositive} onChange={(ccwPositive) => setConfig({ ccwPositive })}>
        Counterclockwise is positive (FTC IMU, Pedro Pathing)
      </Check>
    </>
  ),
});

// ------------------------------------------------------------------------------------------------ number bar and voltage

interface BarCfg extends RangeCfg {
  vertical?: boolean;
  inverted?: boolean;
  warnBelow?: number;
  errBelow?: number;
  /**
   * The scale's labels: 'even' splits the range in four (0, 25, 50, 75, 100), 'nice' puts them on round 1-2-5 steps
   * (4, 6, 8, 10, 12 for 4-13 V).  Absent: the widget's own default (nice for the voltage view, even for a number bar).
   */
  scale?: 'even' | 'nice';
}

/**
 * A tick scale on round numbers (niceScale.ts): the majors of a 1-2-5 step wherever they fall, minors between them,
 * and a short tick at an end that is not on a step.  The same look and props as TickScale.
 */
function NiceTickScale({
  min,
  max,
  length,
  vertical = false,
  reverse = false,
  labels = true,
  inset = 0,
}: {
  min: number;
  max: number;
  length: number;
  vertical?: boolean;
  reverse?: boolean;
  labels?: boolean;
  inset?: number;
}) {
  const s = niceScale(min, max, { length, vertical, reverse, inset }, labels);
  if (!s.ticks.length) return null;
  if (vertical) {
    return (
      <svg className="bw-ticks" width={niceScaleWidth(min, max, labels)} height={length} aria-hidden focusable="false">
        {s.ticks.map((t, i) => (
          <line key={i} className={t.major ? 'major' : 'minor'} x1={0} x2={t.major ? TICK_LEN : TICK_LEN * 0.55} y1={t.p} y2={t.p} />
        ))}
        {s.shown.map((i) => (
          <text key={i} className="mono" x={s.labels[i].x} y={s.labels[i].y} fontSize={TICK_FONT} dominantBaseline="central">
            {s.labels[i].text}
          </text>
        ))}
      </svg>
    );
  }
  return (
    <svg className="bw-ticks" width={length} height={s.shown.length ? SCALE_H : SCALE_H_TICKS} aria-hidden focusable="false">
      {s.ticks.map((t, i) => (
        <line key={i} className={t.major ? 'major' : 'minor'} x1={t.p} x2={t.p} y1={0} y2={t.major ? TICK_LEN : TICK_LEN * 0.55} />
      ))}
      {s.shown.map((i) => (
        <text key={i} className="mono" x={s.labels[i].x} y={s.labels[i].y} fontSize={TICK_FONT} textAnchor={s.labels[i].anchor}>
          {s.labels[i].text}
        </text>
      ))}
    </svg>
  );
}

/** The number bar's scale: on round numbers or even quarters (BarCfg.scale, else the widget's default). */
const barNice = (config: BarCfg, niceDefault: boolean) => (config.scale ? config.scale === 'nice' : niceDefault);

/** The value on top, a rounded bar, and a labeled tick scale underneath (or beside it when vertical). */
function NumberBar(props: WidgetProps<BarCfg>) {
  return <BarView {...props} niceDefault={false} />;
}

/**
 * The bar's range when the card does not set one, for the Battery card and the voltage view: from below the 12 V Low
 * limit to above a fresh pack (audit L39), so Good, Getting low, and Low read clearly apart.
 */
export const BATTERY_MIN_V = 11;
export const BATTERY_MAX_V = 13.5;

/**
 * A saved range of exactly 4 to 13 V was the default before 1.9.13 (stored in every voltage view and default tab), not
 * a team's choice, so it reads as unset: BATTERY_MIN_V to BATTERY_MAX_V.  Exported for tests.
 */
export function withBatteryRange<C extends { min?: number; max?: number }>(c: C): C {
  return c.min === 4 && c.max === 13 ? { ...c, min: BATTERY_MIN_V, max: BATTERY_MAX_V } : c;
}

/** Settings: changing one end of an old 4 to 13 V range keeps the other end as shown (the new default). */
function rangeSetter<C extends { min?: number; max?: number }>(c: C, set: (patch: Partial<C>) => void): (patch: Partial<C>) => void {
  return (patch) => set(withBatteryRange(c) !== c && ('min' in patch || 'max' in patch) ? { min: BATTERY_MIN_V, max: BATTERY_MAX_V, ...patch } : patch);
}

/** The voltage view: a number bar whose scale is on round volts by default (BATTERY_MIN_V to BATTERY_MAX_V). */
function VoltageBar(props: WidgetProps<BarCfg>) {
  const { topic, warnBelow = -Infinity, errBelow = -Infinity } = props.config;
  const topics = useRobot((s) => s.topics);
  const autoTopic = useMemo(() => batteryTopic(topics), [topics]);
  const running = useOpRunning();
  const atRest = useBatteryAtRest();
  const old = useOldSince([topic]) != null;
  const ownLevel = useRef<BatteryLevel | null>(null);
  // The robot's battery with the app's limits says what the status bar and the Battery card say (also Under load); a
  // bar with its own limits or another topic keeps its own last level, and its limits also count while an OpMode runs.
  const statusOf = (n: number): BatteryStatus => {
    const limits = { warnBelow, errBelow };
    if (topic === autoTopic && isDefaultBatteryLimits(limits)) return batteryStatus(n, running, sharedBatteryLevel(n, atRest));
    return (ownLevel.current = batteryLevel(n, ownLevel.current, limits));
  };
  return <BarView {...props} config={withBatteryRange(props.config)} niceDefault statusOf={(n) => (old ? oldBatteryStatus(statusOf(n)) : statusOf(n))} />;
}

function BarView({ config, width, height, updatePeriodMs, niceDefault, statusOf }: WidgetProps<BarCfg> & { niceDefault: boolean; statusOf?: (n: number) => BatteryStatus }) {
  const raw = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, raw !== undefined);
  if (st) return <TopicState kind={st} topic={config.topic} />;
  const n = toNumber(raw);
  if (!Number.isFinite(n)) return <NotANumber topic={config.topic} />;
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const posOf = (v: number) => {
    const f = clamp((v - min) / (max - min || 1), 0, 1);
    return config.inverted ? 1 - f : f;
  };
  const frac = posOf(n);
  // The fill is cut to the value with a clip path (it stays inside its track, rounded at its moving end like the track);
  // it eases only when updates are at least 50 ms apart (see the motion rules).
  const fillCls = `bw-bar-fill ${(updatePeriodMs ?? 50) >= 50 ? 'smooth' : ''}`;
  const battery = statusOf ? BATTERY_TEXT[statusOf(n)] : null;
  const status = battery ? battery.tone : config.errBelow != null && n < config.errBelow ? 'err' : config.warnBelow != null && n < config.warnBelow ? 'warn' : 'ok';
  const text = `${formatNumber(n, config.precision)}${config.units ? ` ${config.units}` : ''}`;
  const shown = battery ? `${status === 'ok' ? '' : `${battery.icon} `}${text}` : `${status === 'err' ? '✕ ' : status === 'warn' ? '! ' : ''}${text}`;
  const marks = [
    { v: config.warnBelow, cls: 'warn' },
    { v: config.errBelow, cls: 'err' },
  ].filter((m): m is { v: number; cls: string } => m.v != null && m.v > Math.min(min, max) && m.v < Math.max(min, max));
  const meter = {
    role: 'meter' as const,
    'aria-valuemin': min,
    'aria-valuemax': max,
    'aria-valuenow': n,
    'aria-valuetext': battery ? `${text}, ${battery.word}` : `${text}${status === 'err' ? ', too low' : status === 'warn' ? ', low' : ''}`,
    'aria-label': shortName(config.topic),
    // A meter takes keyboard focus like the gauges (DEFAULT-TABS §11); the widget body's focus ring shows on it.
    tabIndex: 0,
  };
  const nice = barNice(config, niceDefault);
  const Scale = nice ? NiceTickScale : TickScale;

  if (config.vertical) {
    const valueFont = clamp(Math.min(height * 0.2, (width * 0.94) / Math.max(1, shown.length * 0.6)), 12, 26);
    const valueH = Math.ceil(valueFont * 1.25);
    const barLen = Math.max(8, height - valueH - 6);
    const labels = width >= 56;
    const scaleW = nice ? niceScaleWidth(min, max, labels) : scaleWidth(min, max, labels);
    const trackW = clamp(width - scaleW - 6, 10, 36);
    return (
      <div className={`bw-bar vertical ${status}`} {...meter}>
        <span className="mono bw-bar-value" style={{ fontSize: valueFont, height: valueH }} title={battery ? `${text} (${battery.word})` : text}>
          {shown}
        </span>
        <div className="bw-bar-body" style={{ height: barLen }}>
          <div className="bw-bar-track" style={{ width: trackW, height: barLen }}>
            <div className={fillCls} style={{ clipPath: `inset(${(1 - frac) * 100}% 0 0 0 round 999px)` }} />
            {marks.map((m) => (
              <i key={m.cls} className={`bw-bar-mark ${m.cls}`} style={{ bottom: `${posOf(m.v) * 100}%` }} />
            ))}
          </div>
          <Scale min={min} max={max} length={barLen} vertical labels={labels} reverse={config.inverted} inset={1} />
        </div>
      </div>
    );
  }

  const labels = height >= 54;
  const ticks = height >= 38;
  const scaleH = labels ? SCALE_H : ticks ? SCALE_H_TICKS : 0;
  const valueFont = clamp(Math.min(height * 0.3, (width * 0.94) / Math.max(1, shown.length * 0.6)), 12, 30);
  const valueH = Math.ceil(valueFont * 1.2);
  const barH = clamp(height - valueH - scaleH - (ticks ? 9 : 5), 6, 26);
  return (
    <div className={`bw-bar ${status}`} {...meter}>
      <span className="mono bw-bar-value" style={{ fontSize: valueFont, height: valueH }} title={battery ? `${text} (${battery.word})` : text}>
        {shown}
      </span>
      <div className="bw-bar-track" style={{ height: barH }}>
        <div className={fillCls} style={{ clipPath: `inset(0 ${(1 - frac) * 100}% 0 0 round 999px)` }} />
        {marks.map((m) => (
          <i key={m.cls} className={`bw-bar-mark ${m.cls}`} style={{ left: `${posOf(m.v) * 100}%` }} />
        ))}
      </div>
      {ticks && <Scale min={min} max={max} length={Math.max(10, width)} labels={labels} reverse={config.inverted} inset={1} />}
    </div>
  );
}

/** The bar's settings: the range, the scale (showing the widget's default), the limits, and the layout. */
const barSettingsFor = (niceDefault: boolean) =>
  function BarSettings(p: WidgetSettingsProps<BarCfg>) {
    return (
      <>
        <RangeSettings {...p} />
        <ScaleField nice={barNice(p.config, niceDefault)} onChange={(scale) => p.setConfig({ scale })} />
        <BarOptions {...p} />
      </>
    );
  };

/** The bar's limits and layout. */
const BarOptions = (p: WidgetSettingsProps<BarCfg>) => (
  <>
    <ThresholdFields config={p.config} setConfig={p.setConfig} />
    <Check checked={!!p.config.vertical} onChange={(vertical) => p.setConfig({ vertical })}>
      Vertical (the scale moves to the side)
    </Check>
    <Check checked={!!p.config.inverted} onChange={(inverted) => p.setConfig({ inverted })}>
      Inverted (the bar empties as the value rises)
    </Check>
  </>
);

export const numberBar: WidgetDefinition<BarCfg> = droppable<BarCfg>({
  type: 'number-bar',
  name: 'Number bar',
  category: 'Values',
  description: 'A filled bar between a minimum and a maximum with a labeled scale, and optional amber and red thresholds.',
  icon: 'ruler',
  bodyPadding: 10,
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', min: (t?.meta?.min as number) ?? 0, max: (t?.meta?.max as number) ?? 100, units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' ? 2 : 0),
  component: NumberBar,
  settings: barSettingsFor(false),
});

const VoltageBarSettings = barSettingsFor(true);

export const voltage: WidgetDefinition<BarCfg> = {
  type: 'voltage',
  name: 'Voltage view',
  category: 'Robot',
  description: `A voltage bar (${BATTERY_MIN_V} to ${BATTERY_MAX_V} V by default) with a labeled scale that turns amber below ${BATTERY_WARN} V and red below ${BATTERY_LOW} V.`,
  icon: 'bolt',
  bodyPadding: 10,
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 2, h: 2 },
  // From the gallery (no topic): the topic is found by role, so the card works with any team's battery topic.
  defaultConfig: (t) => ({ topic: t?.name ?? '', ...batteryRoles(t), min: BATTERY_MIN_V, max: BATTERY_MAX_V, units: 'V', precision: 2, warnBelow: BATTERY_WARN, errBelow: BATTERY_LOW }),
  fit: (t) => (/volt|battery/i.test(t.name) && t.type === 'double' ? 7 : 0),
  component: VoltageBar,
  settings: (p) => <VoltageBarSettings {...p} config={withBatteryRange(p.config)} setConfig={rangeSetter(p.config, p.setConfig)} />,
};

// ------------------------------------------------------------------------------------------------ battery

/** A battery card with no topic given binds its topic by role (DEFAULT-TABS §2.1 rule 10); a given topic is kept. */
function batteryRoles(t: TopicInfo | undefined): { roles?: SavedRoleBind[] } {
  return t ? {} : { roles: [{ key: 'topic', bind: 'battery' }] };
}

interface BatteryCfg {
  topic: string;
  roles?: SavedRoleBind[];
  /** The bar's range in volts (absent, or the old 4 to 13 V default: BATTERY_MIN_V to BATTERY_MAX_V). */
  min?: number;
  max?: number;
  /** Getting low below this (amber), Low below errBelow (red).  Absent: BATTERY_WARN and BATTERY_LOW. */
  warnBelow?: number;
  errBelow?: number;
  /** Decimal places of the volts (absent: 2). */
  precision?: number;
  /** The scale's labels: round volts (absent) or even quarters of the range. */
  scale?: 'even' | 'nice';
}

/**
 * The card's inner height (px, inside its padding) from which the last 5 minutes show as a trend under the bar.  A
 * card 3 rows tall on the 64 px grid is about 120 px inside, so 3 rows and more have the trend; 2 rows (about 58 px)
 * show the volts and the bar only.
 */
export const BATTERY_TREND_MIN_H = 110;

export interface BatteryLayout {
  /** The volts' font size and the head row's height. */
  font: number;
  headH: number;
  /**
   * How the status shows beside the volts: the word badge (Good, Getting low, Low: charge it, Under load) when the
   * volts and the badge fit the card's width, else the glyph in a circle (the word in its tooltip), or the glyph before
   * the volts on a card too short for either.  Never color alone.
   */
  mark: 'badge' | 'glyph' | 'inline';
  /** The bar's height, and whether its scale has ticks and labels. */
  barH: number;
  ticks: boolean;
  labels: boolean;
  /** The trend's height (0: no trend). */
  trendH: number;
  /** The gap between the parts. */
  gap: number;
}

/** Heights of the status marks (theme.css .badge min-height; basic.css .bw-battery-mark). */
const BADGE_H = 22;
const GLYPH_H = 20;
/** The space above the scale (battery.css .bw-battery-bar > .bw-ticks margin-top). */
const BATTERY_SCALE_GAP = 3;

/**
 * How a `width` x `height` battery card is laid out: the volts and the status on top, the bar with its scale under
 * them, and the trend under that once the card is BATTERY_TREND_MIN_H or taller.  The parts always fit the height
 * (from a 2-row card on the smallest grid, about 26 px inside, up): a short card gives up the scale's labels, then its
 * ticks, before the status mark moves in front of the volts.  The word badge shows only when the volts (`voltsChars`
 * digits) and the badge with `word` both fit the width.  Exported for tests.
 */
export function batteryLayout(width: number, height: number, word = BATTERY_TEXT.good.word, voltsChars = 5): BatteryLayout {
  // Estimates on the safe side: mono digits 0.6 em, the units at half size after a 0.3 em space, and the badge's 12 px
  // semibold text (about 7 px a character, with its icon and space) inside 22 px of padding and border.
  const badgeW = 22 + 7 * (word.length + 2);
  const fits = (font: number) => font * (0.6 * voltsChars + 0.3) + Math.max(11, font / 2) * 0.9 + 8 + badgeW <= width;
  const scaleOf = (labels: boolean, ticks: boolean) => (labels ? SCALE_H + BATTERY_SCALE_GAP : ticks ? SCALE_H_TICKS + BATTERY_SCALE_GAP : 0);
  const markOf = (room: number, font: number): BatteryLayout['mark'] => (fits(font) && room >= BADGE_H ? 'badge' : room >= GLYPH_H ? 'glyph' : 'inline');
  const headOf = (font: number, mark: BatteryLayout['mark']) =>
    // One line of the volts (line-height 1.15); the small epsilon keeps a whole pixel from rounding up.
    Math.max(Math.ceil(font * 1.15 - 1e-6), mark === 'badge' ? BADGE_H : mark === 'glyph' ? GLYPH_H : 0);
  if (height >= BATTERY_TREND_MIN_H) {
    const gap = 8;
    const font = clamp(Math.min(height * 0.18, width / 6.4), 16, 32);
    const mark = markOf(Infinity, font);
    const headH = headOf(font, mark);
    const barH = 10;
    const trendH = Math.floor(height - headH - barH - scaleOf(true, true) - 2 * gap);
    if (trendH >= 32) return { font, headH, mark, barH, ticks: true, labels: true, trendH, gap };
  }
  const gap = height < 50 ? 4 : height < 90 ? 6 : 8;
  const barH = clamp(Math.round(height * 0.12), 6, 14);
  // The scale's labels from a 2-row card on the 64 px grid (about 58 px inside), its ticks from 42 px.
  const tiers: [boolean, boolean][] = [];
  if (height >= 58) tiers.push([true, true]);
  if (height >= 42) tiers.push([false, true]);
  tiers.push([false, false]);
  let room = 0;
  let labels = false;
  let ticks = false;
  for (const [l, t] of tiers) {
    labels = l;
    ticks = t;
    room = Math.floor(height - barH - scaleOf(l, t) - gap);
    if (room >= GLYPH_H) break;
  }
  const font = clamp(Math.min(room / 1.15, width / 6.4), 12, 40);
  const mark = markOf(room, font);
  return { font, headH: headOf(font, mark), mark, barH, ticks, labels, trendH: 0, gap };
}

/** The trend's caption ("Last 5 minutes") takes this height, on a trend at least TREND_CAPTION_MIN_H high. */
const TREND_CAPTION_H = 16;
const TREND_CAPTION_MIN_H = 56;

function Battery({ config, width, height, updatePeriodMs }: WidgetProps<BatteryCfg>) {
  const topics = useRobot((s) => s.topics);
  const autoTopic = useMemo(() => batteryTopic(topics), [topics]);
  const topic = config.topic || autoTopic;
  const raw = useThrottledTopic(topic);
  const st = useTopicState(topic, raw !== undefined);
  const running = useOpRunning();
  const atRest = useBatteryAtRest();
  const old = useOldSince([topic]) != null;
  // This card's last level, for the hysteresis of a card with its own limits or another topic.
  const ownLevel = useRef<BatteryLevel | null>(null);
  if (st) return <TopicState kind={st} topic={topic} icon={st === 'missing' || st === 'waiting' ? 'battery' : undefined} />;
  const n = toNumber(raw);
  if (!Number.isFinite(n)) return <NotANumber topic={topic} />;
  const { min = BATTERY_MIN_V, max = BATTERY_MAX_V } = withBatteryRange(config);
  const limits = { warnBelow: config.warnBelow ?? BATTERY_WARN, errBelow: config.errBelow ?? BATTERY_LOW };
  const { warnBelow, errBelow } = limits;
  // One battery rule set: the robot's battery with the app's limits shares the status bar's level (with hysteresis);
  // a card with its own limits or another topic keeps its own last level.  Both move on only at rest.
  let level: BatteryLevel | null;
  if (topic === autoTopic && isDefaultBatteryLimits(limits)) level = sharedBatteryLevel(n, atRest);
  else if (!atRest) level = ownLevel.current;
  else level = ownLevel.current = batteryLevel(n, ownLevel.current, limits);
  const rated = batteryStatus(n, running, level, limits);
  const shown = old ? oldBatteryStatus(rated) : rated;
  const text = BATTERY_TEXT[shown];
  const status = text.tone;
  const word = text.word;
  const volts = n.toFixed(clamp(Math.round(config.precision ?? 2), 0, 4));
  const L = batteryLayout(width, height, word, volts.length);
  const posOf = (v: number) => clamp((v - min) / (max - min || 1), 0, 1);
  const marks = [
    { v: warnBelow, cls: 'warn' },
    { v: errBelow, cls: 'err' },
  ].filter((m) => m.v > Math.min(min, max) && m.v < Math.max(min, max));
  const Scale = config.scale === 'even' ? TickScale : NiceTickScale;
  // The trend keeps the range where a battery lives (11 to 14 V with the default limits), so a sag reads clearly.
  const trendMin = errBelow - 1;
  const trendMax = Math.max(14, warnBelow + 1.4);
  // The trend draws once it has a sample (it holds the last one before its 5 minutes too).  The low band shows only when the voltage
  // came within 1 V of Low; otherwise a dashed line marks the Low level.
  let trendSamples = 0;
  let trendLow = Infinity;
  const hist = L.trendH > 0 ? getSeries(topic) : undefined;
  if (hist) {
    const from = latestTime() - 300;
    for (let i = hist.t.length - 1; i >= 0; i--) {
      trendSamples++;
      if (hist.v[i] < trendLow) trendLow = hist.v[i];
      if (hist.t[i] < from) break;
    }
  }
  const nearLow = trendLow <= errBelow + 1;
  const captioned = trendSamples > 0 && L.trendH >= TREND_CAPTION_MIN_H;
  return (
    <div className={`bw-battery ${status}`} style={{ gap: L.gap }} role="group" aria-label={`Battery ${volts} volts, ${word}`}>
      <div className="bw-battery-head" style={{ height: L.headH }}>
        <span className="mono bw-battery-volts" style={{ fontSize: L.font }} title={L.mark === 'inline' ? word : undefined}>
          {L.mark === 'inline' && <span aria-hidden>{text.icon} </span>}
          {volts}
          <span className="bw-units">V</span>
        </span>
        {L.mark === 'badge' ? (
          <span className={`badge ${status}`}>
            {text.icon} {word}
          </span>
        ) : L.mark === 'glyph' ? (
          <span className={`bw-battery-mark ${status}`} title={word} aria-hidden>
            {text.icon}
          </span>
        ) : null}
      </div>
      {/* The bar with its scale: the same track, limit notches, and round-volt scale as the voltage view. */}
      <div className="bw-battery-bar" aria-hidden>
        <div className="bw-bar-track" style={{ height: L.barH }}>
          <div className={`bw-bar-fill${(updatePeriodMs ?? 50) >= 50 ? ' smooth' : ''}`} style={{ clipPath: `inset(0 ${(1 - posOf(n)) * 100}% 0 0 round 999px)` }} />
          {marks.map((m) => (
            <i key={m.cls} className={`bw-bar-mark ${m.cls}`} style={{ left: `${posOf(m.v) * 100}%` }} />
          ))}
        </div>
        {L.ticks && <Scale min={min} max={max} length={Math.max(10, width)} labels={L.labels} inset={1} />}
      </div>
      {captioned && (
        <div className="bw-battery-caption" aria-hidden>
          Last 5 minutes
        </div>
      )}
      {L.trendH > 0 && trendSamples > 0 && (
        <TimeChart
          series={[{ topic, color: status === 'err' ? 'var(--stop)' : status === 'warn' ? 'var(--warn)' : 'var(--accent)' }]}
          width={Math.max(10, width)}
          height={captioned ? L.trendH - TREND_CAPTION_H - L.gap : L.trendH}
          windowSec={300}
          axes={false}
          grid={false}
          fill
          yMin={trendMin}
          yMax={trendMax}
          bands={nearLow ? [{ from: trendMin, to: errBelow, color: 'var(--stop-soft)' }] : undefined}
          guides={nearLow ? undefined : [{ value: errBelow, color: 'var(--stop)' }]}
          ariaLabel="Battery voltage over the last 5 minutes"
        />
      )}
    </div>
  );
}

export const battery: WidgetDefinition<BatteryCfg> = {
  type: 'battery',
  name: 'Battery',
  category: 'Robot',
  description: 'Battery voltage on a bar with a scale and a word: Good, Getting low, or Low: charge it, and Under load while an OpMode runs on a battery that was good at rest. A taller card adds the last 5 minutes as a trend.',
  icon: 'battery',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  // An empty topic (older layouts and older app versions) reads the batteryVolts role, else Robot/Battery.
  defaultConfig: (t) => ({ topic: t?.name ?? '', ...batteryRoles(t) }),
  fit: (t) => (t.name === 'Robot/Battery' || roleMetaOf(t).role === 'batteryVolts' ? 9 : /battery/i.test(t.name) ? 5 : 0),
  component: Battery,
  settings: ({ config, setConfig }) => {
    const warn = config.warnBelow ?? BATTERY_WARN;
    const err = config.errBelow ?? BATTERY_LOW;
    const range = withBatteryRange(config);
    const setRange = rangeSetter(config, setConfig);
    return (
      <>
        <Field
          label="Topic"
          hint={`${warn} V or more: “${BATTERY_TEXT.good.word}”. Below ${warn} V: “${BATTERY_TEXT.warn.word}”. Below ${err} V: “${BATTERY_TEXT.low.word}”. A good battery that sags while an OpMode runs: “${BATTERY_TEXT.load.word}”.`}
        >
          <TopicPicker value={config.topic} types={['double']} onChange={(topic) => setConfig({ topic })} />
        </Field>
        <FieldGrid>
          <Field label="Minimum">
            <NumberInput value={range.min ?? BATTERY_MIN_V} onChange={(min) => setRange({ min })} />
          </Field>
          <Field label="Maximum">
            <NumberInput value={range.max ?? BATTERY_MAX_V} onChange={(max) => setRange({ max })} />
          </Field>
        </FieldGrid>
        <ThresholdFields config={{ warnBelow: warn, errBelow: err }} setConfig={setConfig} />
      </>
    );
  },
};

// ------------------------------------------------------------------------------------------------ encoder

interface EncoderCfg {
  position: string;
  speed: string;
  units?: string;
}

function Encoder({ config, width, height }: WidgetProps<EncoderCfg>) {
  const rawP = useThrottledTopic(config.position);
  const rawS = useThrottledTopic(config.speed);
  const st = useTopicState([config.position, config.speed], rawP !== undefined || rawS !== undefined);
  if (st === 'unbound') return <Unbound what="the encoder topics" droppable={false} />;
  if (st) return <TopicState kind={st} topic={config.position || config.speed} />;
  const p = toNumber(rawP);
  const s = toNumber(rawS);
  const units = config.units || 'ticks';
  const tiles = width >= 250 && height >= 50;
  const rows = [
    { label: 'Position', value: Number.isFinite(p) ? formatNumber(p) : '–', units },
    { label: 'Speed', value: Number.isFinite(s) ? formatNumber(s) : '–', units: `${units}/s` },
  ];
  const tight = !tiles && height < 50;
  const font = tiles ? clamp(Math.min(height * 0.3, width / 16), 14, 30) : clamp(height * 0.26, tight ? 11 : 13, 22);
  return (
    <dl className={`bw-stats ${tiles ? 'tiles' : 'rows'} ${tight ? 'tight' : ''}`}>
      {rows.map((r) => (
        <div className="bw-stat" key={r.label} title={`${r.label}: ${r.value} ${r.units}`}>
          <dt className="label">{r.label}</dt>
          <dd className="mono" style={{ fontSize: font }}>
            <span className="bw-stat-value">{r.value}</span>
            <span className="bw-units">{r.units}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const encoder: WidgetDefinition<EncoderCfg> = {
  type: 'encoder',
  name: 'Encoder',
  category: 'Robot',
  description: 'Position and speed of an encoder (for example HW/armMotor/position and HW/armMotor/velocity).',
  icon: 'refresh',
  defaultSize: { w: 4, h: 2 },
  minSize: { w: 3, h: 2 },
  defaultConfig: (t) => {
    const base = t?.name.replace(/\/(position|velocity)$/, '') ?? '';
    return { position: base ? `${base}/position` : '', speed: base ? `${base}/velocity` : '' };
  },
  fit: (t) => (/\/(position|velocity)$/.test(t.name) && t.kind === 'hardware' ? 4 : 0),
  component: Encoder,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Position topic">
        <TopicPicker value={config.position} onChange={(position) => setConfig({ position })} />
      </Field>
      <Field label="Speed topic">
        <TopicPicker value={config.speed} onChange={(speed) => setConfig({ speed })} />
      </Field>
      <Field label="Units" hint="Speed shows these units per second.">
        <input className="input" value={config.units ?? ''} placeholder="ticks" onChange={(e) => setConfig({ units: e.target.value })} />
      </Field>
    </>
  ),
};

export const graphWidgets = [graph, gauge, gyro, numberBar, voltage, battery, encoder];
