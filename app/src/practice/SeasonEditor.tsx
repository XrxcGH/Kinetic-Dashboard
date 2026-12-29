// Custom season editor: a dialog that edits a copy of a season
// pack's values (match timing, achievement points, ranking point thresholds, fouls, and the pack's name, id, and rules
// date), checks the copy with the validator on every change (errors listed with their paths, and shown at their
// fields), and saves it through seasons.write as one of the user's packs.  A shipped pack is never written: Edit a
// copy starts from a copy under a new id; an imported pack is the user's own file and is edited as it is.
// The pure half (copy, paths, fields, check) is seasonEdit.ts.
import { useId, useMemo, useState } from 'react';
import type { SeasonError } from '@shared/season';
import { Modal, askConfirm } from '../components/Modal';
import { NumberBox } from '../components/NumberBox';
import { Callout } from '../components/pageKit';
import { notify, notifyError } from '../components/toast';
import { presetZoneIds } from '../field/presets/index.ts';
import { parseSeasonText, saveImportedSeason, setSeasonChoice, useSeason, type SeasonEntry } from '../lib/season';
import { plural } from '../lib/text';
import {
  checkEdited, editFields, errorsAt, fieldDomId, fieldText, fieldValue, findField, packText, setAt, startEdit, type EditField, type EditGroup,
  type EditRow,
} from './seasonEdit';
import './seasonEditor.css';

/** At most this many problems are listed at the top (every field still shows its own). */
const MAX_LISTED = 12;

export interface SeasonEditorProps {
  /** The pack to start from: a shipped pack is copied; an imported pack is edited. */
  entry: SeasonEntry;
  /** kinetic.project.json names the season, so saving does not change the app's choice. */
  byProject: boolean;
  onClose(): void;
}

export function SeasonEditor({ entry, byProject, onClose }: SeasonEditorProps) {
  const shipped = useSeason((s) => s.shipped);
  const imported = useSeason((s) => s.imported);
  const shippedIds = useMemo(() => shipped.map((e) => e.id), [shipped]);
  const [start] = useState(() => startEdit(entry.text, entry.origin, [...shipped, ...imported].map((e) => e.id)));
  const initialText = useMemo(() => packText(start.raw), [start]);
  const [raw, setRaw] = useState<Record<string, unknown>>(start.raw);
  // Remounts the fields after Start over, so each input shows the stored value again.
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const statusId = useId();

  const text = useMemo(() => packText(raw), [raw]);
  const dirty = text !== initialText;
  const groups = useMemo(() => editFields(raw), [raw]);
  const check = useMemo(() => checkEdited(raw, shippedIds, { zonesFor: presetZoneIds }), [raw, shippedIds]);
  const errors = check.errors;
  const canSave = !errors.length && !busy && (start.copied || dirty);

  const set = (field: EditField, value: string) => {
    // setAt runs inside the updater, so the guard is there too: a field whose parent is gone (it never is for a listed
    // field) leaves the pack as it is instead of throwing during render.
    setRaw((r) => {
      try {
        return setAt(r, field.path, fieldValue(field, value));
      } catch {
        return r;
      }
    });
  };

  const close = async () => {
    if (dirty && !(await askConfirm({ title: 'Discard your changes?', message: 'The edited pack is not saved.', okLabel: 'Discard', danger: true }))) return;
    onClose();
  };

  const save = async () => {
    if (!canSave) return;
    const id = String(raw.id);
    const replaces = imported.find((e) => e.id === id && !(entry.origin === 'imported' && e.file === entry.file));
    if (
      replaces &&
      !(await askConfirm({
        title: `Replace ${replaces.label}?`,
        message: `You already have a pack with the id "${id}". Saving replaces it, and the old one cannot be brought back.`,
        okLabel: 'Replace',
        focusCancel: true,
      }))
    )
      return;
    const saved = parseSeasonText(text, 'imported', id);
    if (!saved.pack) return; // the check above found no errors, so this does not happen
    setBusy(true);
    try {
      await saveImportedSeason(saved);
      if (!byProject) await setSeasonChoice(id);
      notify(byProject ? `Saved ${saved.label}.` : `Saved ${saved.label} and chose it.`, 'ok');
      onClose();
    } catch (e) {
      notifyError('Could not save the pack', e);
    } finally {
      setBusy(false);
    }
  };

  const listed = errors.slice(0, MAX_LISTED);
  return (
    <Modal
      title={start.copied ? `Edit a copy of ${entry.label}` : `Edit ${entry.label}`}
      onClose={() => void close()}
      width="min(820px, 94vw)"
      actions={
        <>
          <span id={statusId} className={`hint season-edit-status${errors.length ? ' text-stop' : ''}`} aria-live="polite">
            {errors.length > 0 && <span aria-hidden="true">✕ </span>}
            {errors.length ? `${plural(errors.length, 'problem')} to fix before saving` : dirty ? 'Not saved yet' : start.copied ? 'No changes yet' : 'No changes'}
          </span>
          <button
            type="button"
            className="btn ghost"
            disabled={!dirty || busy}
            onClick={() => {
              setRaw(start.raw);
              setFormKey((k) => k + 1);
            }}
          >
            Start over
          </button>
          <button type="button" className="btn" onClick={() => void close()}>
            Cancel
          </button>
          <button type="button" className={`btn primary${busy ? ' busy' : ''}`} disabled={!canSave} aria-describedby={statusId} onClick={() => void save()}>
            {start.copied ? 'Save copy' : 'Save'}
          </button>
        </>
      }
    >
      <p className="hint season-edit-intro">
        {start.copied
          ? `The pack that ships with Kinetic does not change. Your copy is saved with your imported packs${byProject ? '' : ' and chosen'}.`
          : `${entry.label} is one of your imported packs.${byProject ? '' : ' Saving also chooses it.'}`}{' '}
        To add or remove periods, achievements, or rules, export the pack and edit its JSON.
      </p>
      {errors.length > 0 && (
        <Callout kind="err" className="season-edit-problems">
          <strong>Fix these before saving:</strong>
          <ul className="season-edit-list">
            {listed.map((e, i) => (
              <ProblemItem key={i} error={e} groups={groups} />
            ))}
            {errors.length > listed.length && <li>{`And ${errors.length - listed.length} more.`}</li>}
          </ul>
        </Callout>
      )}
      {check.warnings.length > 0 && (
        <Callout kind="warn" className="season-edit-problems">
          <strong>Notes (the pack still works):</strong>
          <ul className="season-edit-list">
            {check.warnings.slice(0, MAX_LISTED).map((e, i) => (
              <ProblemItem key={i} error={e} groups={groups} />
            ))}
          </ul>
        </Callout>
      )}
      <div key={formKey} className="season-edit-form">
        {groups.map((g) => (
          <GroupSection key={g.id} group={g} raw={raw} errors={errors} onChange={set} />
        ))}
      </div>
    </Modal>
  );
}

/** One problem: the field's name as a link to it (when the editor shows that value), the path, the message, the fix. */
function ProblemItem({ error, groups }: { error: SeasonError; groups: readonly EditGroup[] }) {
  const hit = error.path ? findField(groups, error.path) : null;
  const name = hit ? (hit.row.fields.length > 1 ? `${hit.row.label}, ${hit.field.label}` : hit.row.label) : null;
  return (
    <li>
      {name && (
        <>
          <button type="button" className="season-edit-goto" onClick={() => document.getElementById(fieldDomId(error.path))?.focus()}>
            {name}
          </button>{' '}
        </>
      )}
      <span className="mono">{error.path || 'pack'}</span>: {error.message} {error.fix}
    </li>
  );
}

function GroupSection({ group, raw, errors, onChange }: { group: EditGroup; raw: unknown; errors: readonly SeasonError[]; onChange(f: EditField, v: string): void }) {
  const headId = useId();
  return (
    <section className="season-edit-group" aria-labelledby={headId}>
      <h3 id={headId} className="season-edit-title">
        {group.title}
      </h3>
      {group.note && <p className="hint season-edit-note">{group.note}</p>}
      <div className="season-edit-rows">
        {group.rows.map((row) => (
          <RowFields key={row.id} row={row} raw={raw} errors={errors} onChange={onChange} />
        ))}
      </div>
    </section>
  );
}

function RowFields({ row, raw, errors, onChange }: { row: EditRow; raw: unknown; errors: readonly SeasonError[]; onChange(f: EditField, v: string): void }) {
  const labelId = useId();
  const hintId = useId();
  const errId = useId();
  const single = row.fields.length === 1;
  const rowErrors = row.fields.flatMap((f) => errorsAt(errors, f.path).map((e) => ({ f, e })));
  return (
    <div className="season-edit-row">
      <div className="season-edit-text">
        {single ? (
          <label className="season-edit-label" id={labelId} htmlFor={fieldDomId(row.fields[0].path)}>
            {row.label}
          </label>
        ) : (
          <span className="season-edit-label" id={labelId}>
            {row.label}
          </span>
        )}
        {row.hint && (
          <span className="season-edit-hint" id={hintId}>
            {row.hint}
          </span>
        )}
        {rowErrors.length > 0 && (
          <span className="season-edit-err" id={errId}>
            {rowErrors.map(({ f, e }, i) => (
              <span key={i}>
                <span aria-hidden="true">✕ </span>
                {single ? '' : `${f.label}: `}
                {e.message}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="season-edit-fields" role={single ? undefined : 'group'} aria-labelledby={single ? undefined : labelId}>
        {row.fields.map((f) => {
          const invalid = errorsAt(errors, f.path).length > 0;
          const describedBy = [row.hint ? hintId : '', invalid ? errId : ''].filter(Boolean).join(' ') || undefined;
          return single ? (
            <FieldInput key={f.path} field={f} raw={raw} invalid={invalid} describedBy={describedBy} onChange={onChange} />
          ) : (
            <span key={f.path} className="season-edit-cell">
              <label className="season-edit-cell-label" id={`${fieldDomId(f.path)}-label`} htmlFor={fieldDomId(f.path)}>
                {f.label}
              </label>
              <FieldInput field={f} raw={raw} invalid={invalid} describedBy={describedBy} labelledBy={`${labelId} ${fieldDomId(f.path)}-label`} onChange={onChange} />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** One value: keeps the text as typed (an unfinished number stays on screen) and stores it on every change. */
function FieldInput({ field, raw, invalid, describedBy, labelledBy, onChange }: {
  field: EditField;
  raw: unknown;
  invalid: boolean;
  describedBy?: string;
  /** The row and column labels of a field in a row with several (a single field has a <label>). */
  labelledBy?: string;
  onChange(f: EditField, v: string): void;
}) {
  const [text, setText] = useState(() => fieldText(raw, field));
  const kind = field.kind;
  const type = (v: string) => {
    setText(v);
    onChange(field, v);
  };
  const shared = {
    id: fieldDomId(field.path),
    placeholder: field.nullable ? 'Not set' : undefined,
    'aria-labelledby': labelledBy,
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy,
  };
  if (kind === 'number') return <NumberBox {...shared} className="input mono season-edit-num" text={text} onText={type} />;
  return (
    <input
      {...shared}
      className={`input${kind === 'date' ? ' season-edit-date' : ' season-edit-str'}`}
      type={kind}
      spellCheck={kind === 'text' && field.path !== 'id' ? undefined : false}
      autoComplete="off"
      value={text}
      onChange={(e) => type(e.target.value)}
    />
  );
}
