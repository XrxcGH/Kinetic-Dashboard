// One named command in Project settings.
import { useId } from 'react';
import type { KNamedCommandInfo } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { patchNamedPieces, patchNamedScores } from '../../modelSerialize';
import { NumberField, SelectField, TextField, newGesture } from '../controls';

type PiecesInMode = 'none' | 'count' | 'fill';

/** Letters, digits, and _ . - (season pack ids), typed when no season pack lists them. */
const PACK_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * A season pack id (a game piece or an achievement): a list of the active pack's entries, or a text field when no pack
 * lists any.  An id the pack does not have stays listed, so it is never changed by opening the dialog.
 */
function PackIdField(p: {
  label: string;
  value: string;
  noneLabel: string;
  entries: { id: string; label: string }[];
  onChange(v: string, g: string): void;
  onDone(): void;
}) {
  if (!p.entries.length)
    return (
      <TextField
        label={p.label}
        value={p.value}
        placeholder={p.noneLabel}
        validate={(v) => (!v.trim() || PACK_ID_RE.test(v.trim()) ? null : 'Use letters, digits, and _ . - (no spaces)')}
        onChange={(v, g) => p.onChange(v.trim(), g)}
        onDone={p.onDone}
      />
    );
  const options = [{ value: '', label: p.noneLabel }, ...p.entries.map((e) => ({ value: e.id, label: e.label }))];
  if (p.value && !p.entries.some((e) => e.id === p.value)) options.push({ value: p.value, label: `${p.value} (not in the season)` });
  return (
    <SelectField
      label={p.label}
      value={p.value}
      options={options}
      onChange={(v) => {
        p.onChange(v, newGesture(`named-${p.label}`));
        p.onDone();
      }}
    />
  );
}

/** One named command: its preview time, the game pieces it takes in and puts out, and what it scores. */
export function NamedCommandItem({
  name,
  info,
  pack,
  onChange,
  onRemove,
  onDone,
}: {
  name: string;
  info: KNamedCommandInfo;
  pack: SeasonPack | null;
  onChange(next: KNamedCommandInfo, g: string): void;
  onRemove(): void;
  onDone(): void;
}) {
  const nameId = useId();
  const pin = info.pieces?.in;
  const inMode: PiecesInMode = pin === 'fill' ? 'fill' : typeof pin === 'number' ? 'count' : 'none';
  const elements = (pack?.elements ?? []).map((e) => ({ id: e.id, label: e.label }));
  const achievements = (pack?.achievements ?? []).map((a) => ({ id: a.id, label: a.label }));
  const scores = info.scores;
  return (
    <li className="ab-mech">
      <div className="ab-named">
        <span id={nameId} className="ab-named-name mono truncate" title={name}>
          {name}
        </span>
        <NumberField
          label={`${name} preview time`}
          hideLabel
          unit="s"
          value={info.previewSeconds ?? 0}
          min={0}
          max={30}
          step={0.1}
          decimals={2}
          onChange={(v, g) => onChange({ ...info, previewSeconds: v! }, g)}
          onDone={onDone}
        />
        <button type="button" className="btn ghost icon small" aria-label={`Remove ${name}`} onClick={onRemove}>
          <span aria-hidden>×</span>
        </button>
      </div>
      <div className="ab-grid2" role="group" aria-labelledby={nameId}>
        <SelectField<PiecesInMode>
          label="Takes in"
          value={inMode}
          options={[
            { value: 'none', label: 'No pieces' },
            { value: 'count', label: 'A number of pieces' },
            { value: 'fill', label: 'Fill' },
          ]}
          onChange={(m) => {
            onChange(patchNamedPieces(info, { in: m === 'none' ? undefined : m === 'fill' ? 'fill' : 1 }), newGesture('named-in-mode'));
            onDone();
          }}
        />
        {inMode === 'count' && (
          <NumberField
            label="Pieces in"
            value={typeof pin === 'number' ? pin : 1}
            min={0}
            max={99}
            integer
            step={1}
            decimals={0}
            onChange={(v, g) => onChange(patchNamedPieces(info, { in: v! }), g)}
            onDone={onDone}
          />
        )}
        <NumberField
          label="Pieces out"
          value={info.pieces?.out ?? null}
          optional
          placeholder="None"
          min={0}
          max={99}
          integer
          step={1}
          decimals={0}
          onChange={(v, g) => onChange(patchNamedPieces(info, { out: v ?? undefined }), g)}
          onDone={onDone}
        />
        <PackIdField
          label="Game piece"
          value={info.pieces?.element ?? ''}
          noneLabel="Any game piece"
          entries={elements}
          onChange={(v, g) => onChange(patchNamedPieces(info, { element: v || undefined }), g)}
          onDone={onDone}
        />
        <PackIdField
          label="Scores"
          value={scores?.achievement ?? ''}
          noneLabel="Nothing"
          entries={achievements}
          onChange={(v, g) => onChange(patchNamedScores(info, v ? { achievement: v, target: scores?.target } : null), g)}
          onDone={onDone}
        />
        {scores && (
          <TextField
            label="Target"
            value={scores.target ?? ''}
            placeholder="Optional"
            onChange={(v, g) => onChange(patchNamedScores(info, { achievement: scores.achievement, target: v.trim() }), g)}
            onDone={onDone}
          />
        )}
      </div>
    </li>
  );
}
