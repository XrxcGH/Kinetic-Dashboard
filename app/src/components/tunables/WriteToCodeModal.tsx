// "Write to code" preview: shows the dry-run edits (before / after per field), then applies them.
import { useState } from 'react';
import type { SourceEdit, TunableChange } from '@shared/ipc';
import { Modal } from '../Modal';
import { notify, notifyError } from '../toast';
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
            Apply {okEdits.length} change{okEdits.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="col tn-diff">
        <div className="hint">
          Project folder: <span className="mono">{dir}</span>
        </div>
        <div className="hint">
          These declarations will be rewritten with the values now on the robot. Nothing is saved until you press Apply.
        </div>
        {failed.length > 0 && (
          <div className="tn-banner err">
            {failed.length} field{failed.length === 1 ? '' : 's'} cannot be written automatically (see the red rows below). Edit them by hand.
          </div>
        )}
        {missing.length > 0 && (
          <div className="tn-banner warn">
            Not found in the project: {missing.map((m) => `${simpleClass(m.className)}.${m.field}`).join(', ')}. Is this the right folder?
          </div>
        )}
        {!edits.length && <div className="empty">No declarations were found for the changed fields in this folder.</div>}
        <div className="tn-diff-list stagger">
          {edits.map((e, i) => (
            <div key={`${e.className}#${e.field}#${i}`} className={`tn-diff-item ${e.ok ? '' : 'bad'}`}>
              <div className="row tn-diff-head">
                <span className="mono tn-diff-name truncate" title={`${e.className}.${e.field}`}>
                  {simpleClass(e.className)}.{e.field}
                </span>
                <span className="hint truncate" title={e.file}>
                  {fileName(e.file)}
                  {e.line ? `:${e.line}` : ''}
                </span>
                <div className="spacer" />
                {e.ok ? <span className="badge ok">ready</span> : <span className="badge err">cannot write</span>}
              </div>
              {e.error && <div className="text-stop tn-diff-error">{e.error}</div>}
              {e.before && <div className="diff-before">− {e.before.trim()}</div>}
              {e.ok && e.after && <div className="diff-after">+ {e.after.trim()}</div>}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
