// What the gauge, the number bar, and the voltage view share in their config and settings: the topic, its range, units,
// decimals, and the scale.
import type { RoleBind } from '../../dashboard/roleBind';
import { Field, FieldGrid, NumberInput, Seg, TopicPicker } from './common';

/** Topic, range, units, and decimals: what the gauge and the number bar share (RangeSettings). */
export interface RangeCfg {
  topic: string;
  min: number;
  max: number;
  units?: string;
  precision?: number;
  /** Role binds (empty keys are found automatically by the dashboard). */
  roles?: RoleBind[];
}

/** Topic, range, units, and decimals.  Takes the settings props of any config that extends RangeCfg (the bar's too). */
export function RangeSettings({ config, setConfig }: { config: RangeCfg; setConfig(patch: Partial<RangeCfg>): void }) {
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
export function ScaleField({ nice, onChange }: { nice: boolean; onChange: (scale: 'even' | 'nice') => void }) {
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
