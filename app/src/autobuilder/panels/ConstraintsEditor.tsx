// Movement constraints editor (project defaults, a path's override, a constraint zone): presets Gentle / Normal /
// Aggressive / Unlimited, numeric fields with units, sliders up to the physical caps, and cap warnings (design 2.6).
import { useMemo } from 'react';
import type { KConstraints } from '@shared/protocol';
import { constraintPreset, CONSTRAINT_PRESET_LABELS, type ConstraintPresetId } from '../model';
import { useAutoBuilder } from '../store';
import { Msg, NumberField, Segmented, newGesture } from './controls';
import { capWarnings, formatNumber, matchingPreset } from './logic';

export interface ConstraintsEditorProps {
  value: KConstraints;
  onChange(next: KConstraints, gesture: string): void;
  physical: { velIn: number; angVelDeg: number };
  label: string;
  presets?: boolean;
  allowUnlimited?: boolean;
  /** Called when a field loses the focus (close the undo gesture). */
  onDone?(): void;
  disabled?: boolean;
}

type PresetChoice = ConstraintPresetId | 'unlimited';

export function ConstraintsEditor(p: ConstraintsEditorProps) {
  const project = useAutoBuilder((s) => s.project);
  const presets = useMemo(
    () => ({ gentle: constraintPreset('gentle', project), normal: constraintPreset('normal', project), aggressive: constraintPreset('aggressive', project) }),
    [project],
  );
  const c = p.value;
  const match = matchingPreset(c, presets);
  const warn = capWarnings(c, p.physical);
  const set = (patch: Partial<KConstraints>, gesture: string) => p.onChange({ ...c, ...patch }, gesture);
  const off = p.disabled || c.unlimited;
  const velMax = Math.max(1, Math.ceil(p.physical.velIn));
  const angMax = Math.max(10, Math.ceil(p.physical.angVelDeg / 10) * 10);

  const options = [
    ...(['gentle', 'normal', 'aggressive'] as ConstraintPresetId[]).map((id) => ({
      value: id as PresetChoice,
      label: CONSTRAINT_PRESET_LABELS[id],
      text: `${CONSTRAINT_PRESET_LABELS[id]}: ${formatNumber(presets[id].maxVelIn, 1)} in/s, ${presets[id].maxAccIn} in/s²`,
    })),
    ...(p.allowUnlimited !== false ? [{ value: 'unlimited' as PresetChoice, label: 'Unlimited', text: 'Unlimited: only the physical limits apply' }] : []),
  ];

  return (
    <div className="ab-constraints" role="group" aria-label={p.label}>
      {p.presets !== false && (
        <div className="ab-preset-row">
          <Segmented
            label={`${p.label} preset`}
            hideLabel
            block
            columns={2}
            value={match}
            options={options}
            disabled={p.disabled}
            onChange={(v) => {
              const g = newGesture('preset');
              if (v === 'unlimited') p.onChange({ ...c, unlimited: true }, g);
              else p.onChange({ ...presets[v] }, g);
              p.onDone?.();
            }}
          />
          <div className="ab-preset-note" aria-live="polite">
            {match === null ? 'Custom values' : match === 'unlimited' ? 'Unlimited' : `${CONSTRAINT_PRESET_LABELS[match]} preset`}
          </div>
        </div>
      )}
      {c.unlimited && (
        <Msg kind="info">
          Only the robot's physical limits apply: {formatNumber(p.physical.velIn, 1)} in/s and {formatNumber(p.physical.angVelDeg, 0)}°/s.
          {p.allowUnlimited !== false && !p.disabled && (
            <>
              {' '}
              <button type="button" className="ab-link" onClick={() => p.onChange({ ...c, unlimited: false }, newGesture('limited'))}>
                Use the values below
              </button>
            </>
          )}
        </Msg>
      )}
      <div className="ab-rows">
        <NumberField
          label="Max velocity"
          unit="in/s"
          value={c.maxVelIn}
          min={0}
          minExclusive
          step={1}
          decimals={1}
          disabled={off}
          slider={{ min: 1, max: velMax, step: 0.5 }}
          warning={warn.velocity}
          onChange={(v, g) => set({ maxVelIn: v! }, g)}
          onDone={p.onDone}
          className="row"
        />
        <NumberField
          label="Max acceleration"
          unit="in/s²"
          value={c.maxAccIn}
          min={0}
          minExclusive
          step={5}
          decimals={1}
          disabled={off}
          onChange={(v, g) => set({ maxAccIn: v! }, g)}
          onDone={p.onDone}
          className="row"
        />
        <NumberField
          label="Max deceleration"
          unit="in/s²"
          value={c.maxDecIn}
          optional
          placeholder="Same"
          min={0}
          minExclusive
          step={5}
          decimals={1}
          disabled={off}
          hint={c.maxDecIn === null ? 'Empty = same as acceleration' : undefined}
          onChange={(v, g) => set({ maxDecIn: v }, g)}
          onDone={p.onDone}
          className="row"
        />
        <NumberField
          label="Max angular velocity"
          unit="°/s"
          value={c.maxAngVelDeg}
          min={0}
          minExclusive
          step={10}
          decimals={0}
          disabled={off}
          slider={{ min: 10, max: angMax, step: 5 }}
          warning={warn.angular}
          onChange={(v, g) => set({ maxAngVelDeg: v! }, g)}
          onDone={p.onDone}
          className="row"
        />
        <NumberField
          label="Max angular acceleration"
          unit="°/s²"
          value={c.maxAngAccDeg}
          min={0}
          minExclusive
          step={30}
          decimals={0}
          disabled={off}
          onChange={(v, g) => set({ maxAngAccDeg: v! }, g)}
          onDone={p.onDone}
          className="row"
        />
        <NumberField
          label="Max centripetal acceleration"
          unit="in/s²"
          value={c.maxCentripetalIn}
          optional
          placeholder="Same"
          min={0}
          minExclusive
          step={5}
          decimals={1}
          disabled={off}
          hint={c.maxCentripetalIn === null ? 'Empty = same as acceleration' : undefined}
          onChange={(v, g) => set({ maxCentripetalIn: v }, g)}
          onDone={p.onDone}
          className="row"
        />
      </div>
    </div>
  );
}
