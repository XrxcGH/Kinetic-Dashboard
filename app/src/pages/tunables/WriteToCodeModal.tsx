// "Write to code" preview: shows the dry-run edits (before / after per field, with the file's language), then applies them.
// A field the project's starter-template map lists is written to the file the map names (source.writeTargets, no
// search); every other field through the class search of source.writeTunables.
import { useState } from 'react';
import type { SourceEdit, TunableChange } from '@shared/ipc';
import { Modal } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import { native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { baseName } from '../../lib/paths';
import { listText, plural } from '../../lib/text';
import { FileLanguage } from '../../tuning/writeCode';
import { changeKey, type MappedChange } from './templateMap';
import { norm, simpleClass } from './tree';

function sameTarget(e: { className: string; field: string }, c: TunableChange) {
  return e.field === c.field && (norm(e.className) === norm(c.className) || simpleClass(e.className) === simpleClass(c.className));
}

export interface WriteToCodeState {
  dir: string;
  changes: TunableChange[];
  edits: SourceEdit[];
  /** The changes the starter-template map lists, with their target edits (their results are in `edits`). */
  mapped?: MappedChange[];
}

export function WriteToCodeModal({
  state,
  onClose,
  onChangeFolder,
}: {
  state: WriteToCodeState;
  onClose(): void;
  onChangeFolder(): void;
}) {
  const { dir, changes, edits, mapped = [] } = state;
  const mappedKeys = new Set(mapped.map((m) => changeKey(m.change)));
  const isMapped = (e: SourceEdit) => mappedKeys.has(changeKey(e));
  const [applying, setApplying] = useState(false);
  const okEdits = edits.filter((e) => e.ok);
  const failed = edits.filter((e) => !e.ok);
  const missing = changes.filter((c) => !edits.some((e) => sameTarget(e, c)));

  const apply = async () => {
    const okChanges = changes.filter((c) => okEdits.some((e) => sameTarget(e, c)));
    if (!okChanges.length) return;
    setApplying(true);
    try {
      const okMapped = mapped.filter((m) => okChanges.includes(m.change));
      const okSearched = okChanges.filter((c) => !okMapped.some((m) => m.change === c));
      // The map's files are re-checked against the preview: one that changed since then is not written.
      const baseHashes: Record<string, string> = {};
      for (const e of okEdits) if (isMapped(e) && e.file && e.baseHash) baseHashes[e.file] = e.baseHash;
      // One writer after the other: both may edit the same file (an array field beside a mapped one), and the
      // searched writer reads the file fresh, so it keeps the map writer's changes (the reverse would make them stale).
      const fromMap = okMapped.length ? await native.source.writeTargets(dir, okMapped.map((m) => m.edit), false, { baseHashes }) : [];
      const searched = okSearched.length ? await native.source.writeTunables(dir, okSearched, false) : [];
      const res: SourceEdit[] = [...fromMap, ...searched];
      const bad = res.filter((r) => !r.ok);
      const good = res.filter((r) => r.ok).length;
      if (bad.length) {
        notify(`${plural(bad.length, 'field')} could not be written: ${listText(bad.map((b) => `${b.field} (${b.error ?? 'error'})`))}`, 'err');
      }
      if (good) {
        notify(
          `Wrote ${plural(good, 'value')} into your code. Build and deploy on the Code & Deploy page to make ${good === 1 ? 'it the new default' : 'them the new defaults'} on the robot.`,
          'ok',
          { title: 'Code updated', action: { label: 'Open Code & Deploy', onClick: () => navigate('code') }, timeoutMs: 12000 },
        );
      }
      onClose();
    } catch (e) {
      notifyError('Could not write the code', e);
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      title="Write values to code"
      onClose={onClose}
      width="min(960px, 94vw)"
      actions={
        <>
          <button className="btn ghost" onClick={onChangeFolder} disabled={applying} title="Pick a different project folder and preview again">
            Change folder…
          </button>
          <div className="spacer" />
          <button className="btn" onClick={onClose} disabled={applying}>
            Cancel
          </button>
          <button className={`btn primary ${applying ? 'busy' : ''}`} onClick={apply} disabled={!okEdits.length || applying}>
            Apply {plural(okEdits.length, 'change')}
          </button>
        </>
      }
    >
      <div className="tn-diff">
        <p className="tn-diff-intro">
          These declarations will be rewritten with the values now on the robot. Nothing is saved until you press Apply.
        </p>

        <div className="tn-diff-meta">
          <div className="tn-diff-folder" title={dir}>
            <span className="label">Project folder</span>
            <span className="mono truncate tn-diff-path">{dir}</span>
          </div>
          <div className="tn-diff-summary" role="status">
            <span className={`badge ${okEdits.length ? 'ok' : 'off'}`}>✓ {okEdits.length} ready</span>
            {failed.length > 0 && <span className="badge err">✕ {failed.length} cannot be written</span>}
            {missing.length > 0 && <span className="badge warn">! {missing.length} not found</span>}
          </div>
        </div>

        {failed.length > 0 && (
          <div className="tn-banner err">
            <span aria-hidden="true">✕</span>
            <span>
              {plural(failed.length, 'field')} cannot be written automatically (marked “Cannot write” below). Edit {failed.length === 1 ? 'it' : 'them'} by hand.
            </span>
          </div>
        )}
        {missing.length > 0 && (
          <div className="tn-banner warn">
            <span aria-hidden="true">!</span>
            <span>
              Not found in the project: <span className="mono">{listText(missing.map((m) => `${simpleClass(m.className)}.${m.field}`))}</span>. Is this the right
              folder?
            </span>
          </div>
        )}

        {!edits.length ? (
          <div className="empty tn-empty">
            <div className="empty-title">No declarations found</div>
            <div className="empty-hint">None of the changed fields were found in this folder. Choose the folder that contains TeamCode.</div>
            <div className="empty-actions">
              <button className="btn small" onClick={onChangeFolder} disabled={applying}>
                Change folder…
              </button>
            </div>
          </div>
        ) : (
          <div className="tn-diff-list">
            {edits.map((e, i) => (
              <div key={`${e.className}#${e.field}#${i}`} className={`tn-diff-item ${e.ok ? '' : 'bad'}`}>
                <div className="tn-diff-head">
                  <span className="mono tn-diff-name truncate" title={`${e.className}.${e.field}`}>
                    <span className="tn-diff-class">{simpleClass(e.className)}.</span>
                    {e.field}
                  </span>
                  <span className="tn-diff-file truncate" title={isMapped(e) ? `${e.file}\nThe file your starter template's map names for this value` : e.file}>
                    {baseName(e.file)}
                    {e.line ? `:${e.line}` : ''}
                  </span>
                  <FileLanguage file={e.file} />
                  <span className="spacer" />
                  {e.ok ? <span className="badge ok">✓ Ready</span> : <span className="badge err">✕ Cannot write</span>}
                </div>
                {e.error && <div className="tn-diff-error">{e.error}</div>}
                {(e.before || (e.ok && e.after)) && (
                  <div className="tn-diff-code" role="group" aria-label={`Change to ${e.field}`}>
                    {e.before && (
                      <div className="tn-diff-line del">
                        <span className="tn-diff-sign" aria-label="Before">
                          −
                        </span>
                        <span className="tn-diff-text">{e.before.trim()}</span>
                      </div>
                    )}
                    {e.ok && e.after && (
                      <div className="tn-diff-line add">
                        <span className="tn-diff-sign" aria-label="After">
                          +
                        </span>
                        <span className="tn-diff-text">{e.after.trim()}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
