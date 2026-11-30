// "Write to code": puts tuned values back into the team's Java source (desktop app only).
// Dry run first, shows the diff, then applies.  Usage: const wc = useWriteToCode(); ... wc.start([...]); {wc.dialog}
import { useState, type ReactNode } from 'react';
import type { TunableField } from '@shared/protocol';
import type { SourceEdit, TunableChange } from '@shared/ipc';
import { isElectron, native } from '../lib/ipc';
import { Modal } from '../components/Modal';
import { notify } from '../components/toast';
import { chooseProjectDir, getAppSetting } from '../components/appSettings';
import { errorText } from './util';

export interface CodeChange {
  field: TunableField;
  value: unknown;
}

function baseName(p: string) {
  return p.split(/[\\/]/).pop() ?? p;
}

export function useWriteToCode(): { start(changes: CodeChange[]): Promise<void>; dialog: ReactNode; busy: boolean } {
  const [state, setState] = useState<{ dir: string; changes: TunableChange[]; edits: SourceEdit[] } | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(changes: CodeChange[]) {
    if (!isElectron) {
      notify('Writing to code works in the Kinetic desktop app (it edits the Java files on this laptop).', 'warn');
      return;
    }
    if (!changes.length) return;
    setBusy(true);
    try {
      let dir = (await getAppSetting<string>('projectDir')) || '';
      if (!dir) dir = (await chooseProjectDir()) || '';
      if (!dir) {
        notify('Choose your FTC project folder first (Code & Deploy page).', 'warn');
        return;
      }
      const tc: TunableChange[] = changes.map((c) => ({ className: c.field.className, field: c.field.name, type: c.field.type, value: c.value }));
      const edits = await native.source.writeTunables(dir, tc, true);
      setState({ dir, changes: tc, edits });
    } catch (e) {
      notify(`Could not prepare the code change: ${errorText(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!state) return;
    const okFields = new Set(state.edits.filter((e) => e.ok).map((e) => `${e.className}#${e.field}`));
    const changes = state.changes.filter((c) => okFields.has(`${c.className}#${c.field}`));
    setBusy(true);
    try {
      const done = await native.source.writeTunables(state.dir, changes, false);
      const n = done.filter((e) => e.ok).length;
      notify(`Wrote ${n} constant${n === 1 ? '' : 's'} into the code. Build and deploy to make it permanent.`, 'ok');
      setState(null);
    } catch (e) {
      notify(`Writing the code failed: ${errorText(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  const okCount = state?.edits.filter((e) => e.ok).length ?? 0;
  const dialog = state ? (
    <Modal
      title="Write to code"
      onClose={() => setState(null)}
      width={760}
      actions={
        <>
          <button className="btn" onClick={() => setState(null)}>
            Cancel
          </button>
          <button className={`btn primary ${busy ? 'busy' : ''}`} disabled={!okCount || busy} onClick={apply}>
            Apply {okCount} change{okCount === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="col">
        <div className="hint">
          Project: <span className="mono">{state.dir}</span>. Check the lines below, then apply. Nothing is written until you press Apply.
        </div>
        {state.edits.length === 0 && <div className="empty">No matching constants were found in the code.</div>}
        {state.edits.map((e, i) => (
          <div key={i} className="col slide-up" style={{ gap: 4, borderTop: i ? '1px solid var(--border)' : undefined, paddingTop: i ? 8 : 0 }}>
            <div className="row">
              <span className={`badge ${e.ok ? 'ok' : 'err'}`}>{e.ok ? '✓ Ready' : '✕ Cannot write'}</span>
              <span className="mono">{e.field}</span>
              <span className="muted sp-ellipsis" title={e.file}>
                {baseName(e.file)}:{e.line}
              </span>
            </div>
            {e.error && <div className="hint text-stop">{e.error}</div>}
            {e.ok && (
              <>
                <div className="diff-before" aria-label="Before">
                  − {e.before}
                </div>
                <div className="diff-after" aria-label="After">
                  + {e.after}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </Modal>
  ) : null;

  return { start, dialog, busy };
}
