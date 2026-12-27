// The Battery widget: the volts, a word for the state, a bar with a scale, and the last 5 minutes on a taller card.
import { useMemo, useRef } from 'react';
import { roleMetaOf } from '@shared/protocol';
import type { RoleBind } from '../../dashboard/roleBind';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { getSeries, latestTime, toNumber } from '../../robot/history';
import { useRobot } from '../../robot/store';
import {
  BATTERY_LOW, BATTERY_TEXT, BATTERY_WARN, batteryLevel, batteryStatus, batteryTopic, isDefaultBatteryLimits, oldBatteryStatus, sharedBatteryLevel, useBatteryAtRest, useOldSince, useOpRunning,
  type BatteryLevel,
} from '../../robot/selectors';
import { batteryLayout } from './batteryLayout';
import { BATTERY_MAX_V, BATTERY_MIN_V, batteryRoles, rangeSetter, withBatteryRange } from './batteryRange';
import { Field, FieldGrid, NiceTickScale, NotANumber, NumberInput, ThresholdFields, TickScale, TopicPicker, TopicState, clamp, useTopicState } from './common';
import { TimeChart } from './TimeChart';
import { fixed } from '../../lib/num';
import './battery.css';

interface BatteryCfg {
  topic: string;
  roles?: RoleBind[];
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
  const volts = fixed(n, clamp(Math.round(config.precision ?? 2), 0, 4));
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
  // The trend draws once it has a sample (it holds the last one before its 5 minutes too).  The low band shows only when
  // the voltage came within 1 V of Low; otherwise a dashed line marks the Low level.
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
