// The Radial gauge widget: one topic on a GaugeDial, with an optional target topic.
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { toNumber } from '../../robot/history';
import { Field, ThresholdFields, TopicPicker, TopicState, droppable, shortName, useTopicState, type ThresholdCfg } from './common';
import { GaugeDial } from './GaugeDial';
import { RangeSettings, ScaleField, type RangeCfg } from './rangeSettings';

interface GaugeCfg extends RangeCfg, ThresholdCfg {
  /** 'even' (absent): five labels at 0, 25, 50, 75, and 100 %.  'nice': labels at 1-2-5 steps (4, 6, 8, 10, 12). */
  scale?: 'even' | 'nice';
  /** A topic whose value is marked with a notch outside the dial (a setpoint). */
  targetTopic?: string;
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
