// Value widgets: text, large text, number, boolean box, string list, color views, boolean grid, value + sparkline.
import { useMemo } from 'react';
import type { TopicInfo, TopicType } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { formatValue, formatNumber } from '../../lib/format';
import { plural } from '../../lib/text';
import { toNumber } from '../../robot/history';
import { useRobot } from '../../robot/store';
import { cssVar } from '../../lib/theme';
import {
  Check,
  Field,
  FieldGrid,
  NumberInput,
  STATUS_GLYPH,
  ThresholdFields,
  TopicPicker,
  TopicState,
  Unbound,
  WidgetState,
  type StatusKind,
  clamp,
  droppable,
  fitSize,
  fitWrapped,
  measureEm,
  readableOn,
  shortName,
  thresholdClass,
  useFontsVersion,
  useTopicState,
} from './common';
import { atTargetText } from '../../dashboard/atTargetCard';
import { isOffSpeed, speedTargetFor } from './speedIdle';
import { TimeChart } from './TimeChart';

// ------------------------------------------------------------------------------------------------ text display

interface TextCfg {
  topic: string;
  precision?: number;
  units?: string;
}

/** The value centered over a thin rule, units after it. */
function TextDisplay({ config, width, height }: WidgetProps<TextCfg>) {
  const v = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, v !== undefined);
  useFontsVersion();
  if (st || v === undefined) return <TopicState kind={st ?? 'waiting'} topic={config.topic} />;
  const text = formatValue(v, { precision: config.precision });
  const units = config.units?.trim();
  const long = text.length > 40 || text.includes('\n');
  if (long) {
    return (
      <div className="bw-text-long mono" tabIndex={0} role="group" aria-label={`${shortName(config.topic)} value`}>
        {text}
        {units ? ` ${units}` : ''}
      </div>
    );
  }
  const isText = typeof v === 'string';
  // Text is Inter 600 (measured); numbers are mono (0.6 em each).  Units are Inter 500 at max(11 px, half size) after a
  // 0.3 em gap, so at small sizes they take relatively more room: correct once for that.
  const valueEm = isText ? measureEm(text, 'ui', 600) : text.length * 0.6;
  const unitsEm = units ? measureEm(units, 'ui', 500) : 0;
  const fit = (unitScale: number) => fitSize(width, (height - 10) * 0.74, valueEm + (units ? unitsEm * unitScale + 0.3 : 0), 13, 44);
  let font = fit(0.5);
  if (units && 11 / font > 0.5) font = fit(11 / font);
  return (
    <div className="bw-text" title={units ? `${text} ${units}` : text}>
      <div className="bw-text-line" style={{ fontSize: font }}>
        <span className={`bw-text-value ${isText ? '' : 'mono'}`}>{text === '' ? ' ' : text}</span>
        {units && <span className="bw-units">{units}</span>}
      </div>
      <div className="bw-rule" />
    </div>
  );
}

function TextSettings({ config, setConfig }: WidgetSettingsProps<TextCfg>) {
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <FieldGrid>
        <Field label="Decimal places" hint="Empty = automatic.">
          <NumberInput value={config.precision} onChange={(precision) => setConfig({ precision })} placeholder="Automatic" />
        </Field>
        <Field label="Units" hint="Shown after the value.">
          <input className="input" value={config.units ?? ''} onChange={(e) => setConfig({ units: e.target.value })} placeholder="Such as in, ticks/s, or V" />
        </Field>
      </FieldGrid>
    </>
  );
}

export const textDisplay: WidgetDefinition<TextCfg> = droppable<TextCfg>({
  type: 'value',
  name: 'Text display',
  category: 'Values',
  description: 'Shows any value as text over a thin rule, with optional units.',
  icon: 'text',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t?: TopicInfo) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'string' ? 4 : 1),
  component: TextDisplay,
  settings: TextSettings,
});

// ------------------------------------------------------------------------------------------------ large text

function LargeText({ config, width, height }: WidgetProps<TextCfg>) {
  const v = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, v !== undefined);
  useFontsVersion();
  if (st || v === undefined) return <TopicState kind={st ?? 'waiting'} topic={config.topic} />;
  const text = formatValue(v, { precision: config.precision }) + (config.units ? ` ${config.units}` : '');
  const isText = typeof v === 'string';
  // Text is set in the display face (Archivo 800, -0.02 em tracking) and measured; numbers are mono (0.6 em each).
  const em = isText ? measureEm(text, 'head', 800, -0.02) : text.length * 0.6;
  const font = fitSize(width * 0.96, height * 0.86, em, 14, 220, 1);
  return (
    <div className="bw-large" title={text}>
      <span className={isText ? 'bw-large-text' : 'mono'} style={{ fontSize: font }}>
        {text === '' ? ' ' : text}
      </span>
    </div>
  );
}

export const largeText: WidgetDefinition<TextCfg> = droppable<TextCfg>({
  type: 'large-text',
  name: 'Large text',
  category: 'Values',
  description: 'One value in the biggest font that fits, readable from across the shop.',
  icon: 'text',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' || t.type === 'string' ? 2 : 0),
  component: LargeText,
  settings: TextSettings,
});

// ------------------------------------------------------------------------------------------------ number

interface NumberCfg extends TextCfg {
  warnBelow?: number;
  errBelow?: number;
  warnAbove?: number;
  errAbove?: number;
}

/** The largest digits of the Number card (px): a tall card keeps its room instead of shouting.  Large text fills its card. */
const NUMBER_MAX = 80;

function NumberDisplay({ config, width, height }: WidgetProps<NumberCfg>) {
  const raw = useThrottledTopic(config.topic);
  const state = useTopicState(config.topic, raw !== undefined);
  useFontsVersion();
  if (state || raw === undefined) return <TopicState kind={state ?? 'waiting'} topic={config.topic} />;
  const n = toNumber(raw);
  if (!Number.isFinite(n)) {
    const text = formatValue(raw);
    return (
      <div className="bw-number" title={text}>
        <div className="bw-number-line" style={{ fontSize: fitSize(width * 0.96, height * 0.74, measureEm(text, 'ui', 700), 13, 40) }}>
          <span className="bw-number-value">{text}</span>
        </div>
      </div>
    );
  }
  const text = formatNumber(n, config.precision);
  const units = config.units?.trim();
  const hasThresholds = config.warnBelow != null || config.errBelow != null || config.warnAbove != null || config.errAbove != null;
  const st = hasThresholds ? thresholdClass(n, config.warnBelow, config.errBelow, config.warnAbove, config.errAbove) : '';
  const word = st === 'ok' ? 'in range' : st === 'warn' ? 'warning' : st === 'err' ? 'out of range' : '';
  const icon = STATUS_GLYPH[st as StatusKind] ?? STATUS_GLYPH.err;
  // The value is mono (0.6 em each); the icon is 0.72 em plus a 0.22 em gap; units are Inter 500 at max(11 px, half
  // size) with a 0.3 em margin, after a 0.22 em gap.  Correct once for the 11 px floor of the units at small sizes.
  const baseEm = text.length * 0.6 + (st ? measureEm(icon, 'ui', 800) * 0.72 + 0.22 : 0);
  const unitsEm = units ? measureEm(units, 'ui', 500) + 0.3 : 0;
  const fit = (unitScale: number) => fitSize(width * 0.96, (height / 0.78) * 0.744, baseEm + (units ? unitsEm * unitScale + 0.22 : 0), 14, NUMBER_MAX);
  let numberFont = fit(0.5);
  if (units && 11 / numberFont > 0.5) numberFont = fit(11 / numberFont);
  return (
    <div className={`bw-number ${st}`} title={`${text}${units ? ` ${units}` : ''}${word ? ` (${word})` : ''}`}>
      <div className="bw-number-line" style={{ fontSize: numberFont }}>
        {st && (
          <span className="bw-number-icon" aria-hidden>
            {icon}
          </span>
        )}
        <span className="mono bw-number-value">{text}</span>
        {units && <span className="bw-units">{units}</span>}
      </div>
      {word && <span className="sr-only">{word}</span>}
    </div>
  );
}

function NumberSettings(p: WidgetSettingsProps<NumberCfg>) {
  const { config, setConfig } = p;
  return (
    <>
      <TextSettings {...p} />
      <Field label="Thresholds" group hint="Leave a box empty to skip it. Inside the limits the number is green with a ✓; outside it turns amber (!) or red (✕).">
        <ThresholdFields config={config} setConfig={setConfig} above />
      </Field>
    </>
  );
}

export const numberDisplay: WidgetDefinition<NumberCfg> = droppable<NumberCfg>({
  type: 'number',
  name: 'Number',
  category: 'Values',
  description: 'A number with units and optional amber and red thresholds.',
  icon: 'hash',
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '' }),
  fit: (t) => (t.type === 'double' ? 5 : t.kind === 'telemetry' ? 2 : 0),
  component: NumberDisplay,
  settings: NumberSettings,
});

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

/** Smallest and largest state text of the boolean box (11 px is the app's caption minimum). */
const BOOL_MIN = 11;
const BOOL_MAX = 40;

/**
 * How the boolean box sets its state text: the icon above the label (tall), beside it (row), or the label alone
 * (bare, when even 11 px with the icon does not fit; the fill color and the words still carry the state).  The label
 * is measured in its real face (Archivo 800, 0.01 em tracking) and wraps at spaces before it ever shrinks below 11 px.
 */
function boolLayout(text: string, icon: string, width: number, height: number): { mode: 'tall' | 'row' | 'bare'; font: number } {
  const label = { face: 'head', weight: 800, letterSpacing: 0.01, max: BOOL_MAX } as const;
  const room = Math.max(1, width - 16) * 0.96; // .bw-bool has 8 px of side padding
  if (height >= 92 && width >= 72) {
    // The icon is 1.6 em tall (line height 1) above the label lines.
    const tall = fitWrapped(text, { ...label, width: room, height: height * 0.8, extraH: 1.6 });
    if (tall.font >= BOOL_MIN) return { mode: 'tall', font: tall.font };
  }
  const iconEm = measureEm(icon, 'head', 800) || 0.85;
  const row = fitWrapped(text, { ...label, width: room, height: height * 0.75, extraW: iconEm + 0.4 });
  if (row.font >= BOOL_MIN) return { mode: 'row', font: row.font };
  const bare = fitWrapped(text, { ...label, width: room, height: height * 0.75 });
  return { mode: 'bare', font: Math.max(BOOL_MIN, bare.font) };
}

const OFF_TEXT = 'Off';
const OFF_GLYPH = '○';

/** One big rounded rectangle: Moss with a check when true, Ember with a cross when false, and neutral while it is off. */
function BooleanBox({ config, width, height }: WidgetProps<BoolCfg>) {
  const raw = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, raw !== undefined);
  const topics = useRobot((s) => s.topics);
  const target = useThrottledTopic(useMemo(() => speedTargetFor(topics, config.topic), [topics, config.topic]));
  useFontsVersion();
  if (st) return <TopicState kind={st} topic={config.topic} />;
  if (isOffSpeed(target)) {
    // "At speed" of a mechanism whose target speed is 0: it is off, which is neither good nor bad.
    const { mode, font } = boolLayout(OFF_TEXT, OFF_GLYPH, width, height);
    return (
      <div
        className={`bw-bool idle ${mode === 'tall' ? 'tall' : mode === 'bare' ? 'noicon' : ''}`}
        style={{ fontSize: font }}
        role="img"
        aria-label={`${shortName(config.topic)}: ${OFF_TEXT} (the target speed is 0)`}
        title={`${OFF_TEXT}: the target speed is 0`}
      >
        <span className="bw-bool-icon" aria-hidden>
          {OFF_GLYPH}
        </span>
        <span className="bw-bool-label">{OFF_TEXT}</span>
      </div>
    );
  }
  let b = truthy(raw);
  if (b === undefined)
    return <WidgetState kind="error" title="Not a true/false value" hint={`${config.topic} holds ${formatValue(raw)}. Choose a true/false topic in the settings.`} />;
  if (config.invert) b = !b;
  const text = b ? atTargetText(config, topics) || 'True' : config.falseText || 'False';
  const custom = b ? config.trueColor : config.falseColor;
  const { mode, font } = boolLayout(text, b ? '✓' : '✕', width, height);
  return (
    <div
      className={`bw-bool ${b ? 'on' : 'off'} ${mode === 'tall' ? 'tall' : mode === 'bare' ? 'noicon' : ''}`}
      style={{ ...(custom ? { background: custom, color: readableOn(custom) } : null), fontSize: font }}
      role="img"
      aria-label={`${shortName(config.topic)}: ${text} (${b ? 'true' : 'false'})`}
      title={text}
    >
      <span className="bw-bool-icon" aria-hidden>
        {b ? '✓' : '✕'}
      </span>
      <span className="bw-bool-label">{text}</span>
    </div>
  );
}

/** A theme color as "#rrggbb" for a color input (which cannot show a CSS variable). */
function themeHex(token: string, fallback: string): string {
  const c = cssVar(token);
  return /^#[0-9a-f]{6}$/i.test(c) ? c : fallback;
}

function BoolSettings({ config, setConfig }: WidgetSettingsProps<BoolCfg>) {
  const customColors = !!config.trueColor || !!config.falseColor;
  return (
    <>
      <Field label="Topic">
        <TopicPicker value={config.topic} onChange={(topic) => setConfig({ topic })} />
      </Field>
      <FieldGrid>
        <Field label="Text when true">
          <input className="input" value={config.trueText ?? ''} placeholder="True" onChange={(e) => setConfig({ trueText: e.target.value })} />
        </Field>
        <Field label="Text when false">
          <input className="input" value={config.falseText ?? ''} placeholder="False" onChange={(e) => setConfig({ falseText: e.target.value })} />
        </Field>
        <Field label="Color when true">
          <input type="color" className="input bw-color-input" value={config.trueColor ?? themeHex('--go-btn', '#3f7355')} onChange={(e) => setConfig({ trueColor: e.target.value })} />
        </Field>
        <Field label="Color when false">
          <input type="color" className="input bw-color-input" value={config.falseColor ?? themeHex('--stop-btn', '#b8452a')} onChange={(e) => setConfig({ falseColor: e.target.value })} />
        </Field>
      </FieldGrid>
      {customColors && (
        <div className="bw-settings-actions">
          <button type="button" className="btn small ghost" onClick={() => setConfig({ trueColor: undefined, falseColor: undefined })}>
            Use the theme green and red
          </button>
        </div>
      )}
      <Check checked={!!config.invert} onChange={(invert) => setConfig({ invert })}>
        Invert (false shows green)
      </Check>
    </>
  );
}

export const booleanBox: WidgetDefinition<BoolCfg> = droppable<BoolCfg>({
  type: 'boolean-box',
  name: 'Boolean box',
  category: 'Values',
  description: 'Green with ✓ when true, red with ✕ when false. Labels and colors are yours to set.',
  icon: 'check',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'boolean' && !t.writable ? 8 : t.type === 'boolean' ? 4 : 0),
  component: BooleanBox,
  settings: BoolSettings,
});

// ------------------------------------------------------------------------------------------------ string list

function StringList({ config }: WidgetProps<{ topic: string }>) {
  const v = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, v !== undefined);
  if (st) return <TopicState kind={st} topic={config.topic} />;
  if (!Array.isArray(v)) return <div className="bw-text-long mono">{formatValue(v)}</div>;
  if (v.length === 0) return <WidgetState kind="empty" title="The list is empty" hint={`${config.topic} has no items right now.`} />;
  return (
    <ol className="bw-list" tabIndex={0} aria-label={`${shortName(config.topic)}, ${plural(v.length, 'item')}`}>
      {v.map((x, i) => {
        const text = formatValue(x);
        return (
          <li key={i} title={text}>
            <span className="bw-list-index mono" aria-hidden>
              {i + 1}
            </span>
            <span className="truncate mono">{text}</span>
          </li>
        );
      })}
    </ol>
  );
}

export const stringList: WidgetDefinition<{ topic: string }> = droppable<{ topic: string }>({
  type: 'string-list',
  name: 'List',
  category: 'Values',
  description: 'Shows an array topic (for example recorded shot rows or seen AprilTag IDs) as a numbered list.',
  icon: 'list',
  bodyPadding: 0,
  defaultSize: { w: 3, h: 4 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type.endsWith('[]') ? (t.type === 'string[]' ? 6 : 3) : 0),
  component: StringList,
  settings: topicSettings('An array topic: string[], double[], or boolean[].', ['string[]', 'double[]', 'boolean[]']),
});

// ------------------------------------------------------------------------------------------------ color views

const HEX = /^#?[0-9a-f]{6}$/i;

/** A "#RRGGBB" or "RRGGBB" string, trimmed and with the leading #. */
function asHex(s: string): string {
  const t = s.trim();
  return t.startsWith('#') ? t : `#${t}`;
}

/** The settings of a one-topic widget: a topic picker limited to `types`, with a hint. */
function topicSettings(hint: string, types: TopicType[]) {
  return function TopicSettings({ config, setConfig }: WidgetSettingsProps<{ topic: string }>) {
    return (
      <Field label="Topic" hint={hint}>
        <TopicPicker value={config.topic} types={types} onChange={(topic) => setConfig({ topic })} />
      </Field>
    );
  };
}

function SingleColor({ config }: WidgetProps<{ topic: string }>) {
  const v = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, v !== undefined);
  if (st) return <TopicState kind={st} topic={config.topic} />;
  if (typeof v !== 'string' || !HEX.test(v.trim()))
    return <WidgetState kind="error" title="Not a #RRGGBB color" hint={`${config.topic} holds ${formatValue(v)}. Choose a topic that holds a color such as #6B4A94.`} />;
  const c = asHex(v).toUpperCase();
  return (
    <div className="bw-color" style={{ background: c }} role="img" aria-label={`Color ${c}`}>
      <span className="bw-color-chip mono">{c}</span>
    </div>
  );
}

export const singleColor: WidgetDefinition<{ topic: string }> = droppable<{ topic: string }>({
  type: 'color-view',
  name: 'Single color view',
  category: 'Values',
  description: 'Shows a "#RRGGBB" string topic as a color (for example a color sensor or LED state).',
  icon: 'drop',
  bodyPadding: 8,
  defaultSize: { w: 2, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'string' && /colou?r|led/i.test(t.name) ? 6 : 0),
  component: SingleColor,
  settings: topicSettings('A string topic that holds a color such as "#6B4A94".', ['string']),
});

function MultiColor({ config }: WidgetProps<{ topic: string }>) {
  const v = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, v !== undefined);
  if (st) return <TopicState kind={st} topic={config.topic} />;
  const colors = Array.isArray(v)
    ? (v.filter((x) => typeof x === 'string' && HEX.test(x.trim())) as string[]).map(asHex)
    : [];
  if (colors.length === 0)
    return <WidgetState kind="error" title="No #RRGGBB colors" hint={`${config.topic} has no colors such as #6B4A94 right now.`} />;
  const bg = colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${colors.join(', ')})`;
  return (
    <div className="bw-color" style={{ background: bg }} role="img" aria-label={`Colors ${colors.join(', ')}`} title={colors.join(', ')}>
      <span className="bw-color-chip mono">
        {plural(colors.length, 'color')}
      </span>
    </div>
  );
}

export const multiColor: WidgetDefinition<{ topic: string }> = droppable<{ topic: string }>({
  type: 'multi-color-view',
  name: 'Multicolor view',
  category: 'Values',
  description: 'Shows a string[] of "#RRGGBB" colors as a gradient.',
  icon: 'palette',
  bodyPadding: 8,
  defaultSize: { w: 3, h: 2 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '' }),
  fit: (t) => (t.type === 'string[]' && /colou?r|led/i.test(t.name) ? 6 : 0),
  component: MultiColor,
  settings: topicSettings('A string[] topic of colors such as ["#6B4A94", "#3F7355"].', ['string[]']),
});

// ------------------------------------------------------------------------------------------------ boolean grid

interface GridCfg {
  items: { topic: string; label?: string }[];
}

function BoolCell({ topic, label }: { topic: string; label?: string }) {
  const b = truthy(useThrottledTopic(topic));
  const cls = b === undefined ? 'unknown' : b ? 'on' : 'off';
  const name = label || shortName(topic) || 'No topic';
  const word = b === undefined ? 'no data' : b ? 'true' : 'false';
  return (
    <div className={`bw-cell ${cls}`} title={`${topic || name}: ${word}`} role="listitem" aria-label={`${name}: ${word}`}>
      <span className="bw-cell-icon" aria-hidden>
        {b === undefined ? '?' : b ? '✓' : '✕'}
      </span>
      <span className="truncate">{name}</span>
    </div>
  );
}

function BoolGrid({ config, openSettings }: WidgetProps<GridCfg>) {
  if (!config.items?.length)
    return <Unbound title="No indicators yet" hint="Drop true/false topics here, or add them in the settings." action={openSettings ? { label: 'Add topics', onClick: openSettings, icon: 'gear' } : null} />;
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
    <Field label="Indicators" group hint="Each true/false topic becomes one cell: green ✓ when true, red ✕ when false.">
      <div className="bw-settings-rows">
        {items.map((it, i) => (
          <div className="bw-settings-row" key={i}>
            <div className="bw-grow">
              <TopicPicker
                value={it.topic}
                ariaLabel={`Topic of indicator ${i + 1}`}
                onChange={(topic) => setConfig({ items: items.map((x, j) => (j === i ? { ...x, topic } : x)) })}
              />
            </div>
            <input
              className="input bw-row-label"
              placeholder="Label"
              aria-label={`Label of indicator ${i + 1}`}
              value={it.label ?? ''}
              onChange={(e) => setConfig({ items: items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
            />
            <button type="button" className="btn small ghost icon" aria-label={`Remove indicator ${i + 1}`} title="Remove" onClick={() => setConfig({ items: items.filter((_, j) => j !== i) })}>
              ✕
            </button>
          </div>
        ))}
        {items.length === 0 && <span className="hint">No indicators yet.</span>}
        <div>
          <button type="button" className="btn small" onClick={() => setConfig({ items: [...items, { topic: '' }] })}>
            + Add a topic
          </button>
        </div>
      </div>
    </Field>
  );
}

export const booleanGrid: WidgetDefinition<GridCfg> = {
  type: 'boolean-grid',
  name: 'Indicator grid',
  category: 'Values',
  description: 'Several true/false topics as a grid of green ✓ and red ✕ cells, like a pre-match checklist.',
  icon: 'grid',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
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
  const raw = useThrottledTopic(config.topic);
  const st = useTopicState(config.topic, raw !== undefined);
  if (st || raw === undefined) return <TopicState kind={st ?? 'waiting'} topic={config.topic} />;
  const n = toNumber(raw);
  const text = Number.isFinite(n) ? formatNumber(n, config.precision) : formatValue(raw);
  const units = config.units?.trim();
  const font = clamp(Math.min(height * 0.3, (width * 0.9) / Math.max(1, (text.length + (units ? units.length * 0.5 + 0.6 : 0)) * 0.6)), 15, 36);
  const headH = Math.ceil(font * 1.15);
  const chartH = height - headH - 6;
  const windowSec = config.windowSec && config.windowSec > 0 ? config.windowSec : 30;
  return (
    <div className="bw-spark">
      <div className="bw-spark-head" style={{ fontSize: font, height: headH }} title={`${text}${units ? ` ${units}` : ''}`}>
        <span className="mono bw-spark-value">{text}</span>
        {units && <span className="bw-units">{units}</span>}
      </div>
      {chartH >= 14 && (
        <TimeChart series={[{ topic: config.topic, color: 'var(--accent)' }]} width={Math.max(10, width)} height={chartH} windowSec={windowSec} axes={false} grid={false} fill lineWidth={2} />
      )}
    </div>
  );
}

export const sparkline: WidgetDefinition<SparkCfg> = droppable<SparkCfg>({
  type: 'sparkline',
  name: 'Value with sparkline',
  category: 'Graphs',
  description: 'The current value in large type with a small trend line of the last 30 seconds.',
  icon: 'chart',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 2, h: 2 },
  defaultConfig: (t) => ({ topic: t?.name ?? '', units: (t?.meta?.units as string) ?? '', windowSec: 30 }),
  fit: (t) => (t.type === 'double' ? 3 : 0),
  component: Sparkline,
  settings: (p) => (
    <>
      <TextSettings {...p} />
      <Field label="Seconds shown">
        <NumberInput value={p.config.windowSec} onChange={(windowSec) => p.setConfig({ windowSec })} placeholder="30" />
      </Field>
    </>
  ),
});

export const valueWidgets = [textDisplay, largeText, numberDisplay, booleanBox, stringList, singleColor, multiColor, booleanGrid, sparkline];
