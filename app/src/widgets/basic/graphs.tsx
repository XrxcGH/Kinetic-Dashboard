// Graph, radial gauge, gyro dial, number bar, voltage view, battery, and encoder widgets.
import { useState } from 'react';
import type { TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { toNumber } from '../../robot/history';
import { formatNumber } from '../../components/format';
import { SERIES_COLORS } from '../../lib/theme';
import { Field, NoData, NumberInput, TopicPicker, fitFont, shortName } from './common';
import { TimeChart, type ChartSeries } from './TimeChart';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------------------------------------------ graph

interface GraphCfg {
  series: ChartSeries[];
  windowSec: number;
  yMin?: number;
  yMax?: number;
  showLegend?: boolean;
}

function LegendValue({ s, i }: { s: ChartSeries; i: number }) {
  const v = useThrottledTopic(s.topic);
  const n = toNumber(v);
  return (
    <span className="bw-legend-item" title={s.topic}>
      <span className="bw-swatch" style={{ background: s.color || SERIES_COLORS[i % SERIES_COLORS.length] }} />
      <span className="truncate">{s.label || shortName(s.topic)}</span>
      <b className="mono">{Number.isFinite(n) ? formatNumber(n) : '–'}</b>
    </span>
  );
}

function Graph({ config, width, height }: WidgetProps<GraphCfg>) {
  const [paused, setPaused] = useState(false);
  const series = config.series ?? [];
  if (series.length === 0) return <NoData text="Drop a number topic here, or add one in the settings" />;
  const legend = config.showLegend !== false;
  const legendH = legend ? 24 : 0;
  return (
    <div className="bw-graph">
      {legend && (
        <div className="bw-legend">
          {series.map((s, i) => (
            <LegendValue key={`${s.topic}-${i}`} s={s} i={i} />
          ))}
          <span className="spacer" />
          <button className="btn ghost small" onClick={() => setPaused(!paused)} aria-pressed={paused} title={paused ? 'Resume' : 'Pause (freeze the graph)'}>
            {paused ? '▶' : '❚❚'}
          </button>
        </div>
      )}
      <TimeChart
        series={series}
        width={Math.max(20, width)}
        height={Math.max(30, height - legendH)}
        windowSec={config.windowSec || 10}
        yMin={config.yMin}
        yMax={config.yMax}
        paused={paused}
      />
    </div>
  );
}

function GraphSettings({ config, setConfig }: WidgetSettingsProps<GraphCfg>) {
  const series = config.series ?? [];
  return (
    <>
      <Field label="Lines">
        <div className="col">
          {series.map((s, i) => (
            <div key={i} className="row">
              <input
                type="color"
                className="input bw-color-input"
                value={s.color || SERIES_COLORS[i % SERIES_COLORS.length]}
                aria-label="Line color"
                onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })}
              />
              <div style={{ flex: 2, minWidth: 160 }}>
                <TopicPicker value={s.topic} onChange={(topic) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, topic } : x)) })} />
              </div>
              <input
                className="input"
                style={{ flex: 1, minWidth: 90 }}
                placeholder="Label"
                value={s.label ?? ''}
                onChange={(e) => setConfig({ series: series.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
              />
              <button className="btn ghost small" aria-label="Remove line" onClick={() => setConfig({ series: series.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <button className="btn small" onClick={() => setConfig({ series: [...series, { topic: '' }] })}>
            + Add a line
          </button>
        </div>
      </Field>
      <div className="form-grid">
        <Field label="Seconds shown">
          <NumberInput value={config.windowSec} onChange={(windowSec) => setConfig({ windowSec: windowSec ?? 10 })} />
        </Field>
        <Field label="Y min (empty = automatic)">
          <NumberInput value={config.yMin} onChange={(yMin) => setConfig({ yMin })} />
        </Field>
        <Field label="Y max (empty = automatic)">
          <NumberInput value={config.yMax} onChange={(yMax) => setConfig({ yMax })} />
        </Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={config.showLegend !== false} onChange={(e) => setConfig({ showLegend: e.target.checked })} /> Show the legend with live values
      </label>
    </>
  );
}

export const graph: WidgetDefinition<GraphCfg> = {
  type: 'graph',
  name: 'Graph',
  category: 'Graphs',
  description: 'Numbers over time. Drop more topics on it to add lines; hover to read values; pause to freeze.',
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 3, h: 2 },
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

interface GaugeCfg {
  topic: string;
  min: number;
  max: number;
  units?: string;
  precision?: number;
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

function Gauge({ config, width, height }: WidgetProps<GaugeCfg>) {
  const n = toNumber(useThrottledTopic(config.topic));
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  const size = Math.min(width, height * 1.25);
  const r = size * 0.38;
  const cx = width / 2;
  const cy = height * 0.6;
  const start = Math.PI * 0.8;
  const sweep = Math.PI * 1.4;
  const frac = Number.isFinite(n) ? clamp((n - min) / (max - min || 1), 0, 1) : 0;
  const a = start + sweep * frac;
  const ticks = Array.from({ length: 6 }, (_, i) => i / 5);
  return (
    <svg width={width} height={height} role="img" aria-label={`${shortName(config.topic)}: ${Number.isFinite(n) ? formatNumber(n) : 'no data'}`}>
      <path d={arcPath(cx, cy, r, start, start + sweep)} stroke="var(--border-strong)" strokeWidth={Math.max(4, r * 0.14)} fill="none" strokeLinecap="round" />
      {Number.isFinite(n) && frac > 0.001 && (
        <path d={arcPath(cx, cy, r, start, a)} stroke="var(--accent)" strokeWidth={Math.max(4, r * 0.14)} fill="none" strokeLinecap="round" className="bw-gauge-arc" />
      )}
      {ticks.map((f) => {
        const ta = start + sweep * f;
        return (
          <text key={f} x={cx + (r + r * 0.24) * Math.cos(ta)} y={cy + (r + r * 0.24) * Math.sin(ta)} fontSize={Math.max(9, r * 0.13)} fill="var(--muted)" textAnchor="middle" dominantBaseline="middle" className="mono">
            {formatNumber(min + (max - min) * f, 0)}
          </text>
        );
      })}
      <line x1={cx} y1={cy} x2={cx + r * 0.82 * Math.cos(a)} y2={cy + r * 0.82 * Math.sin(a)} stroke="var(--text)" strokeWidth={Math.max(2, r * 0.04)} strokeLinecap="round" className="bw-needle" />
      <circle cx={cx} cy={cy} r={Math.max(3, r * 0.06)} fill="var(--text)" />
      <text x={cx} y={cy + r * 0.45} textAnchor="middle" fontSize={Math.max(12, r * 0.3)} fill="var(--text)" fontWeight={700} className="mono">
        {Number.isFinite(n) ? formatNumber(n, config.precision) : '–'}
      </text>
      {config.units && (
        <text x={cx} y={cy + r * 0.72} textAnchor="middle" fontSize={Math.max(10, r * 0.14)} fill="var(--muted)">
          {config.units}
        </text>
      )}
    </svg>
  );
}

function RangeSettings({ config, setConfig }: WidgetSettingsProps<GaugeCfg>) {
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <div className="form-grid">
        <Field label="Minimum">
          <NumberInput value={config.min} onChange={(min) => setConfig({ min: min ?? 0 })} />
        </Field>
        <Field label="Maximum">
          <NumberInput value={config.max} onChange={(max) => setConfig({ max: max ?? 100 })} />
        </Field>
        <Field label="Units">
          <input className="input" value={config.units ?? ''} onChange={(e) => setConfig({ units: e.target.value })} />
        </Field>
        <Field label="Decimal places">
          <NumberInput value={config.precision} onChange={(precision) => setConfig({ precision })} />
        </Field>
      </div>
    </>
  );
}

export const gauge: WidgetDefinition<GaugeCfg> = {
  type: 'gauge',
  name: 'Radial gauge',
  category: 'Values',
  description: 'A dial with a needle, for speeds and other values with a known range.',
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({
    topic: t?.name ?? '',
    min: (t?.meta?.min as number) ?? 0,
    max: (t?.meta?.max as number) ?? (/tps|velocity/i.test(t?.name ?? '') ? 2800 : 100),
    units: (t?.meta?.units as string) ?? '',
  }),
  fit: (t) => (t.type === 'double' ? 2 : 0),
  component: Gauge,
  settings: RangeSettings,
};

// ------------------------------------------------------------------------------------------------ gyro / heading

interface GyroCfg {
  topic: string;
  units: 'deg' | 'rad';
  ccwPositive: boolean;
  /** Pose topics carry [x, y, heading]: take element 2. */
  fromPose?: boolean;
}

function Gyro({ config, width, height }: WidgetProps<GyroCfg>) {
  const raw = useThrottledTopic(config.topic);
  if (!config.topic) return <NoData text="Choose a heading topic in the settings" />;
  let n = Array.isArray(raw) ? Number(raw[2]) : toNumber(raw);
  if (!Number.isFinite(n)) return <NoData />;
  const deg = config.units === 'rad' || Array.isArray(raw) ? (n * 180) / Math.PI : n;
  const r = Math.min(width, height) * 0.4;
  const cx = width / 2;
  const cy = height / 2;
  // Screen angle: 0 deg points up; counter-clockwise positive turns the arrow left.
  const screen = ((config.ccwPositive ? -deg : deg) * Math.PI) / 180 - Math.PI / 2;
  const labels = [
    { a: 0, t: '0' },
    { a: 90, t: config.ccwPositive ? '90' : '90' },
    { a: 180, t: '180' },
    { a: 270, t: config.ccwPositive ? '-90' : '270' },
  ];
  return (
    <svg width={width} height={height} role="img" aria-label={`Heading ${formatNumber(deg, 1)} degrees`}>
      <circle cx={cx} cy={cy} r={r} fill="var(--bg-2)" stroke="var(--border-strong)" strokeWidth={2} />
      {Array.from({ length: 36 }, (_, i) => {
        const a = (i * 10 * Math.PI) / 180 - Math.PI / 2;
        const long = i % 9 === 0;
        return (
          <line
            key={i}
            x1={cx + r * Math.cos(a)}
            y1={cy + r * Math.sin(a)}
            x2={cx + r * (long ? 0.84 : 0.92) * Math.cos(a)}
            y2={cy + r * (long ? 0.84 : 0.92) * Math.sin(a)}
            stroke="var(--muted)"
            strokeWidth={long ? 2 : 1}
          />
        );
      })}
      {labels.map((l) => {
        const a = ((config.ccwPositive ? -l.a : l.a) * Math.PI) / 180 - Math.PI / 2;
        return (
          <text key={l.a} x={cx + r * 0.68 * Math.cos(a)} y={cy + r * 0.68 * Math.sin(a)} fontSize={Math.max(9, r * 0.13)} fill="var(--muted)" textAnchor="middle" dominantBaseline="middle">
            {l.t}
          </text>
        );
      })}
      <line x1={cx} y1={cy} x2={cx + r * 0.78 * Math.cos(screen)} y2={cy + r * 0.78 * Math.sin(screen)} stroke="var(--accent)" strokeWidth={Math.max(3, r * 0.07)} strokeLinecap="round" />
      <circle cx={cx} cy={cy} r={Math.max(3, r * 0.07)} fill="var(--accent)" />
      <text x={cx} y={cy + r * 0.38} textAnchor="middle" fontSize={Math.max(12, r * 0.22)} fill="var(--text)" fontWeight={700} className="mono">
        {formatNumber(deg, 1)}°
      </text>
    </svg>
  );
}

export const gyro: WidgetDefinition<GyroCfg> = {
  type: 'gyro',
  name: 'Gyro (heading dial)',
  category: 'Robot',
  description: 'A compass dial for the robot heading (IMU or odometry). Works with degrees, radians, or a pose topic.',
  defaultSize: { w: 3, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: t?.kind === 'pose' || /rad/i.test(t?.name ?? '') ? 'rad' : 'deg', ccwPositive: true, fromPose: t?.kind === 'pose' }),
  fit: (t) => (t.kind === 'pose' ? 3 : /heading|yaw|gyro|imu/i.test(t.name) ? 7 : 0),
  component: Gyro,
  settings: ({ config, setConfig }) => (
    <>
      <Field label="Topic (heading number, or a pose [x, y, heading])">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <div className="row">
        <div className="seg">
          <button className={config.units === 'deg' ? 'active' : ''} onClick={() => setConfig({ units: 'deg' })}>
            Degrees
          </button>
          <button className={config.units === 'rad' ? 'active' : ''} onClick={() => setConfig({ units: 'rad' })}>
            Radians
          </button>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={config.ccwPositive} onChange={(e) => setConfig({ ccwPositive: e.target.checked })} /> Counter-clockwise is positive (FTC IMU, Pedro)
        </label>
      </div>
    </>
  ),
};

// ------------------------------------------------------------------------------------------------ number bar and voltage

interface BarCfg extends GaugeCfg {
  vertical?: boolean;
  inverted?: boolean;
  warnBelow?: number;
  errBelow?: number;
}

function NumberBar({ config, width, height }: WidgetProps<BarCfg>) {
  const n = toNumber(useThrottledTopic(config.topic));
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (!Number.isFinite(n)) return <NoData />;
  const min = config.min ?? 0;
  const max = config.max ?? 100;
  let frac = clamp((n - min) / (max - min || 1), 0, 1);
  if (config.inverted) frac = 1 - frac;
  const status = config.errBelow != null && n < config.errBelow ? 'err' : config.warnBelow != null && n < config.warnBelow ? 'warn' : 'ok';
  const color = status === 'err' ? 'var(--stop)' : status === 'warn' ? 'var(--warn)' : 'var(--accent)';
  const text = `${formatNumber(n, config.precision)}${config.units ? ` ${config.units}` : ''}`;
  return (
    <div className={`bw-bar ${config.vertical ? 'vertical' : ''}`} role="meter" aria-valuemin={min} aria-valuemax={max} aria-valuenow={n} aria-label={shortName(config.topic)}>
      <div className="bw-bar-track">
        <div className="bw-bar-fill" style={config.vertical ? { height: `${frac * 100}%`, background: color } : { width: `${frac * 100}%`, background: color }} />
      </div>
      <span className="mono bw-bar-text" style={{ fontSize: fitFont(width, Math.min(height, 60), text.length + 2, 12, 28) }}>
        {status !== 'ok' && (status === 'err' ? '✕ ' : '! ')}
        {text}
      </span>
    </div>
  );
}

const barSettings = (p: WidgetSettingsProps<BarCfg>) => (
  <>
    <RangeSettings {...(p as unknown as WidgetSettingsProps<GaugeCfg>)} />
    <div className="form-grid">
      <Field label="Amber below">
        <NumberInput value={p.config.warnBelow} onChange={(warnBelow) => p.setConfig({ warnBelow })} />
      </Field>
      <Field label="Red below">
        <NumberInput value={p.config.errBelow} onChange={(errBelow) => p.setConfig({ errBelow })} />
      </Field>
    </div>
    <div className="row">
      <label className="checkbox">
        <input type="checkbox" checked={!!p.config.vertical} onChange={(e) => p.setConfig({ vertical: e.target.checked })} /> Vertical
      </label>
      <label className="checkbox">
        <input type="checkbox" checked={!!p.config.inverted} onChange={(e) => p.setConfig({ inverted: e.target.checked })} /> Inverted
      </label>
    </div>
  </>
);

export const numberBar: WidgetDefinition<BarCfg> = {
  type: 'number-bar',
  name: 'Number bar',
  category: 'Values',
  description: 'A filled bar between a minimum and a maximum, with optional amber and red thresholds.',
  defaultSize: { w: 3, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', min: (t?.meta?.min as number) ?? 0, max: (t?.meta?.max as number) ?? 100, units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' ? 2 : 0),
  component: NumberBar,
  settings: barSettings,
};

export const voltage: WidgetDefinition<BarCfg> = {
  type: 'voltage',
  name: 'Voltage view',
  category: 'Robot',
  description: 'A voltage bar (4 to 13 V by default) that turns amber below 12.6 V and red below 12 V.',
  defaultSize: { w: 3, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? 'Robot/Battery', min: 4, max: 13, units: 'V', precision: 2, warnBelow: 12.6, errBelow: 12 }),
  fit: (t) => (/volt|battery/i.test(t.name) && t.type === 'double' ? 7 : 0),
  component: NumberBar,
  settings: barSettings,
};

// ------------------------------------------------------------------------------------------------ battery

function Battery({ config, width, height }: WidgetProps<{ topic: string }>) {
  const topic = config.topic || 'Robot/Battery';
  const n = toNumber(useThrottledTopic(topic));
  const status = !Number.isFinite(n) ? 'off' : n < 12 ? 'err' : n < 12.6 ? 'warn' : 'ok';
  const word = status === 'err' ? 'Replace' : status === 'warn' ? 'Low' : status === 'ok' ? 'Good' : '';
  return (
    <div className="bw-battery">
      <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
        <span className={`mono num-big text-${status === 'ok' ? 'go' : status === 'warn' ? 'warn' : status === 'err' ? 'stop' : 'muted'}`} style={{ fontSize: Math.min(34, Math.max(16, height * 0.3)) }}>
          {Number.isFinite(n) ? `${n.toFixed(2)} V` : '– V'}
        </span>
        {word && <span className={`badge ${status}`}>{status === 'ok' ? '✓' : status === 'warn' ? '!' : '✕'} {word}</span>}
      </div>
      <TimeChart series={[{ topic, color: 'var(--accent)' }]} width={Math.max(10, width - 4)} height={Math.max(16, height - 44)} windowSec={300} axes={false} grid={false} yMin={11} yMax={14} />
    </div>
  );
}

export const battery: WidgetDefinition<{ topic: string }> = {
  type: 'battery',
  name: 'Battery',
  category: 'Robot',
  description: 'Battery voltage with a Good / Low / Replace word and the last 5 minutes as a trend.',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? 'Robot/Battery' }),
  fit: (t) => (t.name === 'Robot/Battery' ? 9 : /battery/i.test(t.name) ? 5 : 0),
  component: Battery,
  settings: ({ config, setConfig }) => (
    <Field label="Topic">
      <TopicPicker value={config.topic} types={['double']} onChange={(topic) => setConfig({ topic })} />
    </Field>
  ),
};

// ------------------------------------------------------------------------------------------------ encoder

interface EncoderCfg {
  position: string;
  speed: string;
  units?: string;
}

function Encoder({ config }: WidgetProps<EncoderCfg>) {
  const p = toNumber(useThrottledTopic(config.position));
  const s = toNumber(useThrottledTopic(config.speed));
  if (!config.position && !config.speed) return <NoData text="Choose the topics in the settings" />;
  return (
    <div className="kv bw-kv">
      <span>Position</span>
      <b className="mono">{Number.isFinite(p) ? formatNumber(p) : '–'} {config.units ?? 'ticks'}</b>
      <span>Speed</span>
      <b className="mono">{Number.isFinite(s) ? formatNumber(s) : '–'} {config.units ?? 'ticks'}/s</b>
    </div>
  );
}

export const encoder: WidgetDefinition<EncoderCfg> = {
  type: 'encoder',
  name: 'Encoder',
  category: 'Robot',
  description: 'Position and speed of an encoder (for example HW/flywheel/position and HW/flywheel/velocity).',
  defaultSize: { w: 3, h: 1 },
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
      <Field label="Units">
        <input className="input" value={config.units ?? ''} placeholder="ticks" onChange={(e) => setConfig({ units: e.target.value })} />
      </Field>
    </>
  ),
};

export const graphWidgets = [graph, gauge, gyro, numberBar, voltage, battery, encoder];
