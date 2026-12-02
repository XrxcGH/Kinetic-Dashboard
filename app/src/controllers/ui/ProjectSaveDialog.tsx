// "Save to project…" (CONTROLLERS-SPEC section 3.4, Q4): a dry run first (nothing is written), then this dialog shows
// the path, every profile added, changed, and removed, the before and after JSON as a line diff, and the backup note.
// Only Apply writes, with the dry run's hash as the stale check; a stale result says so and runs the dry run again.
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { applyProjectSave, normalizeFileText, prepareProjectSave, type PreparedSave } from '../bindingsStore';
import { joinList } from '../text.ts';
import { collapseDiff, lineDiff, type DiffRow } from '../../autobuilder/ioCore';
import { Modal } from '../../components/Modal';
import { Callout, PathText } from '../../components/pageKit';
import { notify } from '../../components/toast';
import { ipcErrorText } from '../../lib/ipc';
import { plural } from '../../lib/text';

export const BACKUP_NOTE = 'A backup is kept as controls.json.kinetic-bak.';
export const STALE_NOTE = 'The file changed since this preview. Review it again.';

export function ProjectSaveDialog({ projectDir, onClose }: { projectDir: string; onClose(): void }) {
  const [prepared, setPrepared] = useState<PreparedSave | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const descId = useId();

  const dryRun = useCallback(async () => {
    setPrepared(null);
    setError(null);
    try {
      setPrepared(await prepareProjectSave(projectDir));
    } catch (e) {
      setError(ipcErrorText(e));
    }
  }, [projectDir]);

  useEffect(() => {
    void dryRun();
  }, [dryRun]);

  const rows: DiffRow[] | null = useMemo(() => {
    if (!prepared) return null;
    // compared as Kinetic writes it: a CRLF checkout or a BOM is not a change of every line
    const ops = lineDiff(normalizeFileText(prepared.result.before ?? ''), prepared.result.after);
    return ops ? collapseDiff(ops) : null;
  }, [prepared]);

  const same = !!prepared && prepared.result.before != null && normalizeFileText(prepared.result.before) === prepared.result.after;
  const d = prepared?.diff;
  const summary = d
    ? [
        d.added.length ? `Profiles added: ${joinList(d.added)}` : '',
        d.changed.length ? `Profiles changed: ${joinList(d.changed)}` : '',
        d.removed.length ? `Profiles removed: ${joinList(d.removed)}` : '',
      ].filter(Boolean)
    : [];

  const apply = async () => {
    if (!prepared) return;
    setBusy(true);
    try {
      const r = await applyProjectSave(prepared);
      if (r.stale) {
        setStale(true);
        await dryRun();
        return;
      }
      if (r.written) notify(`Saved ${r.file.split(/[\\/]/).pop()} to the project.${r.backup ? ' ' + BACKUP_NOTE.replace('A backup is kept', 'The old file is kept') : ''}`, 'ok');
      onClose();
    } catch (e) {
      setError(ipcErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Save labels to the project"
      onClose={onClose}
      width={880}
      describedBy={descId}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!prepared || busy || same} onClick={() => void apply()}>
            Apply
          </button>
        </>
      }
    >
      <div className="ctl-save">
        <p id={descId} className="ctl-save-lead">
          Kinetic writes your profiles to the project so teammates get them with git. Unconfirmed guesses stay on this laptop.
        </p>
        {prepared && (
          <div className="ctl-save-path">
            <span className="label">File</span>
            <PathText path={prepared.result.file} />
          </div>
        )}
        {prepared && prepared.loaded.length > 0 && (
          <Callout kind="info" role="status">
            The project file changed since this page read it. Kinetic loaded {joinList(prepared.loaded)} from it first, so this save keeps them.
          </Callout>
        )}
        {stale && (
          <Callout kind="warn" role="status">
            {STALE_NOTE}
          </Callout>
        )}
        {error && (
          <Callout kind="err" role="alert">
            {error}
          </Callout>
        )}
        {!prepared && !error && (
          <p className="hint" role="status">
            Preparing the preview…
          </p>
        )}
        {prepared && (
          <>
            {same ? (
              <Callout kind="ok">The project file already matches these labels.</Callout>
            ) : (
              <ul className="ctl-save-summary">
                {prepared.result.before == null && <li>The file does not exist yet; Apply creates it.</li>}
                {summary.map((s) => (
                  <li key={s}>{s}</li>
                ))}
                {!summary.length && prepared.result.before != null && <li>Only the formatting or deleted-profile records change.</li>}
              </ul>
            )}
            {prepared.result.before != null && !same && <p className="hint">{BACKUP_NOTE}</p>}
            {!rows && <p className="hint">These files are too long to compare line by line.</p>}
            {rows && !same && (
              <div className="ctl-save-diff" role="table" aria-label="Changes to controls.json">
                {rows.map((r, i) =>
                  r.type === 'skip' ? (
                    <div key={i} className="ctl-diff-skip" role="row">
                      <span role="cell">{plural(r.count, 'unchanged line')}</span>
                    </div>
                  ) : (
                    <div key={i} className={r.type === 'add' ? 'diff-after' : r.type === 'del' ? 'diff-before' : 'ctl-diff-same'} role="row">
                      <span role="cell" className="ctl-diff-sign" aria-label={r.type === 'add' ? 'Added' : r.type === 'del' ? 'Removed' : undefined}>
                        {r.type === 'add' ? '+' : r.type === 'del' ? '−' : ' '}
                      </span>
                      <span role="cell">{r.text || ' '}</span>
                    </div>
                  ),
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
