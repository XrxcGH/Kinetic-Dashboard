// One extension in Project settings.
import { useId } from 'react';
import type { KEnvelopeExtension, KMechanism } from '@shared/protocol';
import { extensionReach, type EnvelopeBox } from '../../../practice/legality';
import { NumberField, SelectField, TextField, newGesture } from '../controls';
import { inchText } from './EnvelopeResultView';

type ExtensionSide = KEnvelopeExtension['side'];
const EXTENSION_SIDES: { value: ExtensionSide; label: string }[] = [
  { value: 'front', label: 'Front' },
  { value: 'back', label: 'Back' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'up', label: 'Up' },
];

/** A mechanism unit as a word, for "Inches per ...". */
const UNIT_ONE: Record<string, string> = {
  in: 'inch',
  deg: 'degree',
  rev: 'revolution',
  ticks: 'tick',
};

/** One extension: its name and side, where its reach comes from, and that reach (read only for a mechanism). */
export function ExtensionItem({
  index,
  ext: x,
  all,
  mechanisms,
  box,
  onChange,
  onRemove,
  onDone,
}: {
  index: number;
  ext: KEnvelopeExtension;
  all: KEnvelopeExtension[];
  mechanisms: KMechanism[];
  box: EnvelopeBox | null;
  onChange(next: KEnvelopeExtension, g: string): void;
  onRemove(): void;
  onDone(): void;
}) {
  const groupId = useId();
  const reach = extensionReach(x, mechanisms, box);
  const mech = x.mechanism ? (mechanisms.find((m) => m.name === x.mechanism) ?? null) : null;
  const units = mech && typeof (mech.kinetic as { units?: unknown } | undefined)?.units === 'string' ? (mech.kinetic as { units: string }).units : null;
  const sourceOptions = [
    { value: '', label: 'Typed reach' },
    ...mechanisms.map((m) => ({
      value: `m:${m.name}`,
      label: `Mechanism: ${m.name}`,
    })),
  ];
  if (x.mechanism && !mech)
    sourceOptions.push({
      value: `m:${x.mechanism}`,
      label: `Mechanism: ${x.mechanism} (not on the robot)`,
    });
  const fromUp = x.side === 'up';
  const reachHint = fromUp ? 'From the floor' : 'Past the bumper';
  const setSource = (v: string) => {
    const next: KEnvelopeExtension = { ...x };
    delete next.mechanism;
    delete next.mechanicalMaxIn;
    delete next.softwareMaxIn;
    delete next.inPerUnit;
    delete next.baseIn;
    if (v.startsWith('m:')) next.mechanism = v.slice(2);
    onChange(next, newGesture('ext-source'));
    onDone();
  };
  const optional = (k: 'mechanicalMaxIn' | 'softwareMaxIn' | 'inPerUnit' | 'baseIn', v: number | null, g: string) => {
    const next: KEnvelopeExtension = { ...x };
    if (v === null) delete next[k];
    else next[k] = v;
    onChange(next, g);
  };
  return (
    <li className="ab-env-item" role="group" aria-labelledby={`${groupId}-t`}>
      <div className="ab-env-head">
        <span id={`${groupId}-t`} className="ab-env-title truncate" title={x.name}>
          Extension {index + 1}: {x.name}
        </span>
        <button type="button" className="btn ghost icon small" aria-label={`Remove extension ${x.name}`} onClick={onRemove}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <div className="ab-env-grid">
        <TextField
          label="Name"
          value={x.name}
          maxLength={64}
          validate={(v) => (!v.trim() ? 'Enter a name' : all.some((o, j) => j !== index && o.name === v.trim()) ? 'That name is already used' : null)}
          onChange={(v, g) => onChange({ ...x, name: v.trim() }, g)}
          onDone={onDone}
        />
        <SelectField<ExtensionSide>
          label="Side"
          value={x.side}
          options={EXTENSION_SIDES}
          onChange={(v) => {
            onChange({ ...x, side: v }, newGesture('ext-side'));
            onDone();
          }}
        />
        <SelectField<string> label="Reach from" value={x.mechanism ? `m:${x.mechanism}` : ''} options={sourceOptions} onChange={setSource} />
      </div>
      {x.mechanism ? (
        <>
          <div className="ab-env-grid">
            {/* a mechanism that already works in inches needs no scale (shown again only to clear an old value) */}
            {(units !== 'in' || x.inPerUnit !== undefined) && (
              <NumberField
                label={`Inches per ${UNIT_ONE[units ?? ''] ?? 'unit'}`}
                value={x.inPerUnit ?? null}
                optional
                placeholder={units === 'in' ? '1' : 'Not set'}
                step={0.01}
                decimals={4}
                onChange={(v, g) => optional('inPerUnit', v, g)}
                onDone={onDone}
              />
            )}
            <NumberField
              label="Reach at zero"
              unit="in"
              value={x.baseIn ?? null}
              optional
              placeholder="0"
              step={0.5}
              decimals={2}
              hint={reachHint}
              onChange={(v, g) => optional('baseIn', v, g)}
              onDone={onDone}
            />
          </div>
          <dl className="ab-env-reach">
            <div>
              <dt>Hard stops</dt>
              <dd>
                <span className="mono">{inchText(reach.mechanicalIn)}</span>
                {reach.mechanicalIn !== null && <span className="ab-env-src"> (from the calibration of {x.mechanism})</span>}
              </dd>
            </div>
            <div>
              <dt>Software stop</dt>
              <dd>
                <span className="mono">{inchText(reach.softwareIn)}</span>
                {reach.softwareIn !== null && <span className="ab-env-src"> (from the soft limit of {x.mechanism})</span>}
              </dd>
            </div>
          </dl>
        </>
      ) : (
        <div className="ab-env-grid">
          <NumberField
            label="Mechanical reach"
            unit="in"
            value={x.mechanicalMaxIn ?? null}
            optional
            placeholder="Not set"
            min={0}
            step={0.5}
            decimals={2}
            hint={`${reachHint}, at the hard stop`}
            onChange={(v, g) => optional('mechanicalMaxIn', v, g)}
            onDone={onDone}
          />
          <NumberField
            label="Software stop"
            unit="in"
            value={x.softwareMaxIn ?? null}
            optional
            placeholder="Not set"
            min={0}
            step={0.5}
            decimals={2}
            hint={`${reachHint}, where the code stops it`}
            onChange={(v, g) => optional('softwareMaxIn', v, g)}
            onDone={onDone}
          />
        </div>
      )}
    </li>
  );
}
