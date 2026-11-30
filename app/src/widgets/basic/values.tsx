// Value widgets: text, large text, number, boolean box, string list, color views, boolean grid, value + sparkline.
import type { TopicInfo } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { useThrottledTopic as useTopicValue, useRobotLive } from '../../dashboard/widgetEnv';
import { formatValue, formatNumber } from '../../components/format';
import { toNumber } from '../../robot/history';
import { Field, NoData, NumberInput, TopicPicker, fitFont, isTopicType, shortName, thresholdClass } from './common';
import { TimeChart } from './TimeChart';

// ------------------------------------------------------------------------------------------------ text display

interface TextCfg {
  topic: string;
  precision?: number;
  units?: string;
}

function TextDisplay({ config, width, height }: WidgetProps<TextCfg>) {
  const v = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (v === undefined) return <NoData />;
  const text = formatValue(v, { precision: config.precision });
  const long = text.length > 40 || text.includes('\n');
  return (
    <div className={`bw-text ${long ? 'long' : ''}`} title={text}>
      <span className="mono" style={long ? undefined : { fontSize: fitFont(width, height, text.length + (config.units?.length ?? 0) + 1, 13, 40) }}>
        {text}
      </span>
      {config.units && <span className="muted bw-units">{config.units}</span>}
    </div>
  );
}

function TextSettings({ config, setConfig }: WidgetSettingsProps<TextCfg>) {
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <Field label="Decimal places (empty = automatic)">
        <NumberInput value={config.precision} onChange={(precision) => setConfig({ precision })} />
      </Field>
      <Field label="Units">
        <input className="input" value={config.units ?? ''} onChange={(e) => setConfig({ units: e.target.value })} placeholder="e.g. in, ticks/s, V" />
      </Field>
    </>
  );
}

export const textDisplay: WidgetDefinition<TextCfg> = {
  type: 'value',
  name: 'Text display',
  category: 'Values',
  description: 'Shows any value as text.',
  defaultSize: { w: 3, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t?: TopicInfo) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'string' ? 4 : 1),
  component: TextDisplay,
  settings: TextSettings,
};

// ------------------------------------------------------------------------------------------------ large text

function LargeText({ config, width, height }: WidgetProps<TextCfg>) {
  const v = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (v === undefined) return <NoData />;
  const text = formatValue(v, { precision: config.precision }) + (config.units ? ` ${config.units}` : '');
  return (
    <div className="bw-large" title={text}>
      <span className="mono" style={{ fontSize: fitFont(width, height, text.length, 14, 220) }}>
        {text}
      </span>
    </div>
  );
}

export const largeText: WidgetDefinition<TextCfg> = {
  type: 'large-text',
  name: 'Large text',
  category: 'Values',
  description: 'One value in the biggest font that fits, readable from across the shop.',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' || t.type === 'string' ? 2 : 0),
  component: LargeText,
  settings: TextSettings,
};

// ------------------------------------------------------------------------------------------------ number

interface NumberCfg extends TextCfg {
  warnBelow?: number;
  errBelow?: number;
  warnAbove?: number;
  errAbove?: number;
}

function NumberDisplay({ config, width, height }: WidgetProps<NumberCfg>) {
  const raw = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (raw === undefined) return <NoData />;
  const n = toNumber(raw);
  if (!Number.isFinite(n)) return <div className="bw-text mono">{formatValue(raw)}</div>;
  const text = formatNumber(n, config.precision);
  const hasThresholds = config.warnBelow != null || config.errBelow != null || config.warnAbove != null || config.errAbove != null;
  const cls = hasThresholds ? thresholdClass(n, config.warnBelow, config.errBelow, config.warnAbove, config.errAbove) : '';
  return (
    <div className={`bw-number ${cls ? `text-${cls === 'ok' ? 'go' : cls === 'warn' ? 'warn' : 'stop'}` : ''}`}>
      <span className="mono num-big" style={{ fontSize: fitFont(width, height, text.length + (config.units ? config.units.length * 0.5 : 0), 14, 120) }}>
        {text}
      </span>
      {config.units && <span className="muted bw-units">{config.units}</span>}
      {cls && cls !== 'ok' && <span className="sr-only">{cls === 'warn' ? 'warning' : 'out of range'}</span>}
    </div>
  );
}

function NumberSettings(p: WidgetSettingsProps<NumberCfg>) {
  const { config, setConfig } = p;
  return (
    <>
      <TextSettings {...p} />
      <div className="form-grid">
        <Field label="Amber below">
          <NumberInput value={config.warnBelow} onChange={(warnBelow) => setConfig({ warnBelow })} />
        </Field>
        <Field label="Red below">
          <NumberInput value={config.errBelow} onChange={(errBelow) => setConfig({ errBelow })} />
        </Field>
        <Field label="Amber above">
          <NumberInput value={config.warnAbove} onChange={(warnAbove) => setConfig({ warnAbove })} />
        </Field>
        <Field label="Red above">
          <NumberInput value={config.errAbove} onChange={(errAbove) => setConfig({ errAbove })} />
        </Field>
      </div>
    </>
  );
}

export const numberDisplay: WidgetDefinition<NumberCfg> = {
  type: 'number',
  name: 'Number',
  category: 'Values',
  description: 'A number with units and optional amber/red thresholds.',
  defaultSize: { w: 2, h: 2 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' ? 5 : t.kind === 'telemetry' ? 2 : 0),
  component: NumberDisplay,
  settings: NumberSettings,
};

// ------------------------------------------------------------------------------------------------ boolean box

interface BoolCfg {
  topic: string;
  trueText?: string;
  falseText?: string;
  trueColor?: string;
  falseColor?: string;
  invert?: boolean;
}

function truthy(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', 'yes', 'on', 'ok', 'ready'].includes(s)) return true;
    if (['false', 'no', 'off', 'fail', ''].includes(s)) return false;
  }
  return undefined;
}

function BooleanBox({ config, width, height }: WidgetProps<BoolCfg>) {
  const raw = useTopicValue(config.topic);
  const connected = useRobotLive();
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  let b = truthy(raw);
  if (b === undefined) return <NoData />;
  if (config.invert) b = !b;
  const text = b ? config.trueText || 'TRUE' : config.falseText || 'FALSE';
  const bg = b ? config.trueColor || 'var(--go)' : config.falseColor || 'var(--stop)';
  return (
    <div className={`bw-bool ${b ? 'on' : 'off'} ${connected ? '' : 'stale'}`} style={{ background: bg }} role="status" aria-label={`${shortName(config.topic)}: ${text}`}>
      <span style={{ fontSize: fitFont(width, height, text.length + 2, 12, 56) }}>
        {b ? '✓' : '✕'} {text}
      </span>
    </div>
  );
}

function BoolSettings({ config, setConfig }: WidgetSettingsProps<BoolCfg>) {
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <div className="form-grid">
        <Field label="Text when true">
          <input className="input" value={config.trueText ?? ''} placeholder="TRUE" onChange={(e) => setConfig({ trueText: e.target.value })} />
        </Field>
        <Field label="Text when false">
          <input className="input" value={config.falseText ?? ''} placeholder="FALSE" onChange={(e) => setConfig({ falseText: e.target.value })} />
        </Field>
        <Field label="Color when true">
          <input type="color" className="input" value={config.trueColor ?? '#22c55e'} onChange={(e) => setConfig({ trueColor: e.target.value })} />
        </Field>
        <Field label="Color when false">
          <input type="color" className="input" value={config.falseColor ?? '#ef4444'} onChange={(e) => setConfig({ falseColor: e.target.value })} />
        </Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={!!config.invert} onChange={(e) => setConfig({ invert: e.target.checked })} /> Invert (false shows green)
      </label>
    </>
  );
}

export const booleanBox: WidgetDefinition<BoolCfg> = {
  type: 'boolean-box',
  name: 'Boolean box',
  category: 'Values',
  description: 'Green with ✓ when true, red with ✕ when false. Labels and colors are yours to set.',
  defaultSize: { w: 2, h: 1 },
  minSize: { w: 1, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'boolean' && !t.writable ? 8 : t.type === 'boolean' ? 4 : 0),
  component: BooleanBox,
  settings: BoolSettings,
};

// ------------------------------------------------------------------------------------------------ string list

function StringList({ config }: WidgetProps<{ topic: string }>) {
  const v = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (!Array.isArray(v)) return v === undefined ? <NoData /> : <div className="bw-text mono">{formatValue(v)}</div>;
  if (v.length === 0) return <NoData text="(empty list)" />;
  return (
    <ol className="bw-list mono">
      {v.map((x, i) => (
        <li key={i} className="truncate" title={formatValue(x)}>
          {formatValue(x)}
        </li>
      ))}
    </ol>
  );
}

export const stringList: WidgetDefinition<{ topic: string }> = {
  type: 'string-list',
  name: 'List',
  category: 'Values',
  description: 'Shows an array topic (for example recorded shot rows or seen tag ids) as a numbered list.',
  defaultSize: { w: 3, h: 3 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type.endsWith('[]') ? (t.type === 'string[]' ? 6 : 3) : 0),
  component: StringList,
  settings: ({ config, setConfig }) => (
    <Field label="Topic">
      <TopicPicker value={config.topic} types={['string[]', 'double[]', 'boolean[]']} onChange={(topic) => setConfig({ topic })} />
    </Field>
  ),
};

// ------------------------------------------------------------------------------------------------ color views

const HEX = /^#?[0-9a-f]{6}$/i;

function SingleColor({ config }: WidgetProps<{ topic: string }>) {
  const v = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  if (typeof v !== 'string' || !HEX.test(v.trim())) return <NoData text={v === undefined ? 'No data' : 'Not a #RRGGBB color'} />;
  const c = v.trim().startsWith('#') ? v.trim() : `#${v.trim()}`;
  return (
    <div className="bw-color" style={{ background: c }}>
      <span className="chip">{c}</span>
    </div>
  );
}

export const singleColor: WidgetDefinition<{ topic: string }> = {
  type: 'color-view',
  name: 'Single color view',
  category: 'Values',
  description: 'Shows a "#RRGGBB" string topic as a color (for example a color sensor or LED state).',
  defaultSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'string' && /colou?r|led/i.test(t.name) ? 6 : 0),
  component: SingleColor,
  settings: ({ config, setConfig }) => (
    <Field label="Topic (a #RRGGBB string)">
      <TopicPicker value={config.topic} types={['string']} onChange={(topic) => setConfig({ topic })} />
    </Field>
  ),
};

function MultiColor({ config }: WidgetProps<{ topic: string }>) {
  const v = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  const colors = Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && HEX.test(x.trim())) as string[]).map((c) => (c.startsWith('#') ? c : `#${c}`)) : [];
  if (colors.length === 0) return <NoData text={v === undefined ? 'No data' : 'No #RRGGBB colors'} />;
  const bg = colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${colors.join(', ')})`;
  return <div className="bw-color" style={{ background: bg }} role="img" aria-label={`Colors ${colors.join(', ')}`} />;
}

export const multiColor: WidgetDefinition<{ topic: string }> = {
  type: 'multi-color-view',
  name: 'Multi color view',
  category: 'Values',
  description: 'Shows a string[] of "#RRGGBB" colors as a gradient.',
  defaultSize: { w: 3, h: 1 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'string[]' && /colou?r|led/i.test(t.name) ? 6 : 0),
  component: MultiColor,
  settings: ({ config, setConfig }) => (
    <Field label="Topic (a string[] of #RRGGBB)">
      <TopicPicker value={config.topic} types={['string[]']} onChange={(topic) => setConfig({ topic })} />
    </Field>
  ),
};

// ------------------------------------------------------------------------------------------------ boolean grid

interface GridCfg {
  items: { topic: string; label?: string }[];
}

function BoolCell({ topic, label }: { topic: string; label?: string }) {
  const b = truthy(useTopicValue(topic));
  const cls = b === undefined ? 'unknown' : b ? 'on' : 'off';
  return (
    <div className={`bw-cell ${cls}`} title={topic}>
      <span aria-hidden>{b === undefined ? '?' : b ? '✓' : '✕'}</span>
      <span className="truncate">{label || shortName(topic)}</span>
    </div>
  );
}

function BoolGrid({ config }: WidgetProps<GridCfg>) {
  if (!config.items?.length) return <NoData text="Add topics in the settings" />;
  return (
    <div className="bw-grid" role="list">
      {config.items.map((it, i) => (
        <BoolCell key={i} {...it} />
      ))}
    </div>
  );
}

function GridSettings({ config, setConfig }: WidgetSettingsProps<GridCfg>) {
  const items = config.items ?? [];
  return (
    <div className="col">
      {items.map((it, i) => (
        <div className="row" key={i}>
          <div style={{ flex: 2, minWidth: 160 }}>
            <TopicPicker
              value={it.topic}
              onChange={(topic) => setConfig({ items: items.map((x, j) => (j === i ? { ...x, topic } : x)) })}
            />
          </div>
          <input
            className="input"
            style={{ flex: 1, minWidth: 100 }}
            placeholder="Label"
            value={it.label ?? ''}
            onChange={(e) => setConfig({ items: items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
          />
          <button className="btn small ghost" aria-label="Remove" onClick={() => setConfig({ items: items.filter((_, j) => j !== i) })}>
            ✕
          </button>
        </div>
      ))}
      <button className="btn small" onClick={() => setConfig({ items: [...items, { topic: '' }] })}>
        + Add a topic
      </button>
    </div>
  );
}

export const booleanGrid: WidgetDefinition<GridCfg> = {
  type: 'boolean-grid',
  name: 'Indicator grid',
  category: 'Values',
  description: 'Several true/false topics as a grid of green ✓ and red ✕ cells, like a pre-match checklist.',
  defaultSize: { w: 4, h: 2 },
  defaultConfig: (t) => ({ items: t ? [{ topic: t.name }] : [] }),
  fit: (t) => (t.type === 'boolean' ? 1 : 0),
  component: BoolGrid,
  settings: GridSettings,
  acceptTopic: (c, t) => (t.type === 'boolean' ? { ...c, items: [...(c.items ?? []), { topic: t.name }] } : null),
  topicsOf: (c) => (c.items ?? []).map((i) => i.topic),
};

// ------------------------------------------------------------------------------------------------ value + sparkline

interface SparkCfg extends TextCfg {
  windowSec?: number;
}

function Sparkline({ config, width, height }: WidgetProps<SparkCfg>) {
  const raw = useTopicValue(config.topic);
  if (!config.topic) return <NoData text="Choose a topic in the settings" />;
  const n = toNumber(raw);
  const text = Number.isFinite(n) ? formatNumber(n, config.precision) : raw === undefined ? '–' : formatValue(raw);
  const chartH = Math.max(16, height - 40);
  return (
    <div className="bw-spark">
      <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
        <span className="mono num-big" style={{ fontSize: Math.min(30, Math.max(16, height * 0.28)) }}>
          {text}
        </span>
        {config.units && <span className="muted">{config.units}</span>}
      </div>
      <TimeChart series={[{ topic: config.topic }]} width={Math.max(10, width - 4)} height={chartH} windowSec={config.windowSec ?? 30} axes={false} grid={false} lineWidth={1.5} />
    </div>
  );
}

export const sparkline: WidgetDefinition<SparkCfg> = {
  type: 'sparkline',
  name: 'Value with sparkline',
  category: 'Graphs',
  description: 'The current value in large type with a small trend line of the last 30 seconds.',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '', windowSec: 30 }),
  fit: (t) => (t.type === 'double' ? 3 : 0),
  component: Sparkline,
  settings: (p) => (
    <>
      <TextSettings {...p} />
      <Field label="Seconds shown">
        <NumberInput value={p.config.windowSec} onChange={(windowSec) => p.setConfig({ windowSec })} />
      </Field>
    </>
  ),
};

export const valueWidgets = [textDisplay, largeText, numberDisplay, booleanBox, stringList, singleColor, multiColor, booleanGrid, sparkline];
export { truthy, isTopicType };
