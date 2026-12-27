// The preview of a later save: each value of the class's constants block that changes, and the choices it needs.
import { useId } from 'react';
import type { TargetEditResult } from '@shared/ipc';
import { Icon } from '../../components/icons';
import { javaNumber } from '../../mechanisms/java/javaText';
import { classOfFile, type OwnershipChoice, type ValueRow } from '../../mechanisms/ownership';
import { ROW_STATUS } from './saveParts';

export interface UpdatePreviewData {
  kind: 'update';
  file: string;
  rows: ValueRow[];
  results: TargetEditResult[];
  git: string | null;
  missingFile: boolean;
}

export function UpdatePreview({
  preview,
  choices,
  binds,
  busy,
  onChoice,
  onBindText,
  onBind,
  onReplace,
  onCreateAgain,
}: {
  preview: UpdatePreviewData;
  choices: Record<string, OwnershipChoice>;
  binds: Record<string, string>;
  busy: boolean;
  onChoice: (constant: string, c: OwnershipChoice) => void;
  onBindText: (constant: string, text: string) => void;
  onBind: (constant: string) => void;
  onReplace: (constant: string, expr: string) => void;
  onCreateAgain: () => void;
}) {
  const id = useId();
  const cls = classOfFile(preview.file);
  if (preview.missingFile) {
    return (
      <section className="mx-card" aria-label="File not found">
        <h3 className="mx-card-title">{cls}.java was not found</h3>
        <p className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>
            {preview.results[0]?.error ?? `No file ${preview.file}.`} It may have been moved or renamed. Kinetic never recreates
            a file on its own: create it again (a new file, only when none is there), or bind each value to your renamed class by hand.
          </span>
        </p>
        <div className="mx-actions">
          <button type="button" className="btn small" onClick={onCreateAgain} disabled={busy}>
            <Icon name="plus" size={14} /> Create the class again
          </button>
        </div>
      </section>
    );
  }
  const shown = preview.rows.filter((r) => r.status !== 'unchanged');
  const same = preview.rows.length - shown.length;
  return (
    <section className="mx-card" aria-label={`Changes to ${cls}.java`}>
      <h3 className="mx-card-title">Changes to {cls}.java</h3>
      {preview.git && (
        <p className="mx-callout mx-callout-warn" role="status">
          <Icon name="alert" size={16} />
          <span>{preview.git}</span>
        </p>
      )}
      {shown.length === 0 && (
        <p className="mx-note">
          <Icon name="check" size={14} />
          <span>Your code already has every value. Writing records that it is saved.</span>
        </p>
      )}
      {same > 0 && shown.length > 0 && (
        <p className="mx-note">
          <Icon name="check" size={14} />
          <span>{same === 1 ? 'One value is' : `${same} values are`} already the same.</span>
        </p>
      )}
      <ul className="mx-save-rows">
        {shown.map((r) => {
          const st = ROW_STATUS[r.status];
          return (
            <li key={r.constant} className="mx-save-row">
              <div className="mx-save-row-head">
                <span className="mono mx-save-const">{r.field !== r.constant ? `${r.constant} → ${r.field}` : r.constant}</span>
                <span className={`mx-save-status mx-save-${st.level}`}>
                  <Icon name={st.icon} size={13} /> {st.word}
                </span>
              </div>
              <p className="mx-save-msg">{r.message}</p>
              {r.status === 'ok' && r.before && r.after && r.before !== r.after && (
                <div className="mx-save-diff mono" aria-label={`${r.constant}: before and after`}>
                  <span className="mx-save-del">
                    <span aria-hidden>− </span>
                    <span className="sr-only">Before: </span>
                    {r.before.trim()}
                  </span>
                  <span className="mx-save-add">
                    <span aria-hidden>+ </span>
                    <span className="sr-only">After: </span>
                    {r.after.trim()}
                  </span>
                </div>
              )}
              {r.offer === 'ownership' && (
                <div className="mx-save-options mx-save-inline" role="radiogroup" aria-label={`${r.constant}: which value to keep`}>
                  <label className="mx-check">
                    <input type="radio" name={`${id}-${r.constant}`} checked={(choices[r.constant] ?? 'keepYours') === 'keepYours'} onChange={() => onChoice(r.constant, 'keepYours')} disabled={busy} />
                    <span>Keep yours ({r.current ?? '—'})</span>
                  </label>
                  <label className="mx-check">
                    <input type="radio" name={`${id}-${r.constant}`} checked={choices[r.constant] === 'useKinetic'} onChange={() => onChoice(r.constant, 'useKinetic')} disabled={busy} />
                    <span>Use Kinetic&rsquo;s ({javaNumber(r.next)})</span>
                  </label>
                </div>
              )}
              {r.offer === 'replace' && r.current && (
                <div className="mx-actions">
                  <button type="button" className="btn small" onClick={() => onReplace(r.constant, r.current as string)} disabled={busy}>
                    Let Kinetic replace {r.current} with {javaNumber(r.next)}
                  </button>
                </div>
              )}
              {r.offer === 'rebind' && (
                <div className="mx-actions mx-save-bind">
                  <label className="mx-field">
                    <span>Field in {cls} that holds {r.constant}</span>
                    <input className="input mono" value={binds[r.constant] ?? ''} onChange={(e) => onBindText(r.constant, e.target.value)} spellCheck={false} disabled={busy} />
                  </label>
                  <button type="button" className="btn small" onClick={() => onBind(r.constant)} disabled={busy || !(binds[r.constant] ?? '').trim()}>
                    Bind
                  </button>
                </div>
              )}
              {r.manualText && r.status !== 'ok' && (
                <p className="mx-save-msg">
                  To set it by hand: <span className="mono mx-save-path">{r.manualText}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
