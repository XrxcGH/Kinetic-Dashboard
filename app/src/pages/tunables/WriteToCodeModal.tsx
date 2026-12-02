// "Write to code" preview: shows the dry-run edits (before / after per field), then applies them.
import { useState } from 'react';
import type { SourceEdit, TunableChange } from '@shared/ipc';
import { Modal } from '../../components/Modal';
import { notify, notifyError } from '../../components/toast';
import { native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';

const norm = (s: string) => s.replace(/\$/g, '.');
const simpleClass = (s: string) => norm(s).split('.').pop() ?? s;

function sameTarget(e: { className: string; field: string }, c: TunableChange) {
  return e.field === c.field && (norm(e.className) === norm(c.className) || simpleClass(e.className) === simpleClass(c.className));
}

function fileName(path: string) {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i >= 0 ? path.slice(i + 1) : path;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export interface WriteToCodeState {
  dir: string;
  changes: TunableChange[];
  edits: SourceEdit[];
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
  const { dir, changes, edits } = state;
  const [applying, setApplying] = useState(false);
  const okEdits = edits.filter((e) => e.ok);
  const failed = edits.filter((e) => !e.ok);
  const missing = changes.filter((c) => !edits.some((e) => sameTarget(e, c)));

  const apply = async () => {
    const okChanges = changes.filter((c) => okEdits.some((e) => sameTarget(e, c)));
    if (!okChanges.length) return;
    setApplying(true);
    try {
      const res = await native.source.writeTunables(dir, okChanges, false);
      const bad = res.filter((r) => !r.ok);
      const good = res.filter((r) => r.ok).length;
      if (bad.length) {
        notify(`${bad.length} field${bad.length === 1 ? '' : 's'} could not be written: ${bad.map((b) => `${b.field} (${b.error ?? 'error'})`).join(', ')}`, 'err');
      }
      if (good) {
        notify(
          `Wrote ${good} value${good === 1 ? '' : 's'} into your code. Build & Deploy on the Code page to make ${good === 1 ? 'it the new default' : 'them the new defaults'} on the robot.`,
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
              Not found in the project: <span className="mono">{missing.map((m) => `${simpleClass(m.className)}.${m.field}`).join(', ')}</span>. Is this the right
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
                  <span className="tn-diff-file truncate" title={e.file}>
                    {fileName(e.file)}
                    {e.line ? `:${e.line}` : ''}
                  </span>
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
