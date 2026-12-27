// The Number bar widget and the Voltage view: a filled bar on a labeled scale.
import { useMemo, useRef } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { formatNumber } from '../../lib/format';
import { toNumber } from '../../robot/history';
import { useRobot } from '../../robot/store';
import {
  BATTERY_LOW, BATTERY_TEXT, BATTERY_WARN, batteryLevel, batteryStatus, batteryTopic, isDefaultBatteryLimits, oldBatteryStatus, sharedBatteryLevel, useBatteryAtRest, useOldSince, useOpRunning,
  type BatteryLevel, type BatteryStatus,
} from '../../robot/selectors';
import { BATTERY_MAX_V, BATTERY_MIN_V, batteryRoles, rangeSetter, withBatteryRange } from './batteryRange';
import { Check, NiceTickScale, NotANumber, SCALE_H, SCALE_H_TICKS, ThresholdFields, TickScale, TopicState, clamp, droppable, scaleWidth, shortName, useTopicState } from './common';
import { niceScaleWidth } from './niceScale';
import { RangeSettings, ScaleField, type RangeCfg } from './rangeSettings';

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

/** The number bar's scale: on round numbers or even quarters (BarCfg.scale, else the widget's default). */
const barNice = (config: BarCfg, niceDefault: boolean) => (config.scale ? config.scale === 'nice' : niceDefault);

/** The value on top, a rounded bar, and a labeled tick scale underneath (or beside it when vertical). */
function NumberBar(props: WidgetProps<BarCfg>) {
  return <BarView {...props} niceDefault={false} />;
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
    // A meter takes keyboard focus like the gauges; the widget body's focus ring shows on it.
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
