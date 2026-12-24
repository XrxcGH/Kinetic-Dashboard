// Dashboard dialogs: keyboard shortcuts and load layout from the robot (About Kinetic is Settings > About).  The
// widget settings dialog (WidgetSettingsModal.tsx) and the layout file helpers (layoutFiles.ts) are re-exported here.
import { useEffect, useMemo, useState } from 'react';
import type { DashboardLayout } from './types';
import { mergeLayout, type MergeMode } from './layoutStore';
import { fetchRobotLayout } from './layoutFiles';
import { noteLayoutFrom } from './widgetFactory';
import { Modal } from '../components/Modal';
import { shortcutLabel } from '../lib/platform';
import { keyParts, SHORTCUTS } from './dashKeys';
import { notify } from '../components/toast';
import { robotRequestsBlocked, useRobot } from '../robot/store';

export { WidgetSettingsModal } from './WidgetSettingsModal';
export { exportLayoutFile, fetchRobotLayout, openLayoutFile, saveLayoutToRobot } from './layoutFiles';

// ------------------------------------------------------------------------------------------------ shortcuts

// The list lives in dashKeys.ts (pure, so node tests load it); re-exported for Settings > Shortcuts.
export { SHORTCUTS };

export function ShortcutsModal({ onClose }: { onClose(): void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={560}>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.keys}>
              <td>
                {s.plain
                  ? s.keys
                  : keyParts(s.keys).map((p) => (
                      <span key={p.key}>
                        {p.word && <span className="muted"> {p.word} </span>}
                        <span className="kbd">{shortcutLabel(p.key)}</span>
                      </span>
                    ))}
              </td>
              <td>{s.what}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint" style={{ marginTop: 12 }}>
        Dashboard shortcuts work while the Dashboard page is open and you are not typing in a text box.
      </p>
    </Modal>
  );
}

const MERGE_MODES: { mode: MergeMode; label: string; desc: string }[] = [
  { mode: 'overwrite', label: 'Overwrite matching tabs', desc: 'Tabs with the same name are replaced by the version on the robot. Your other tabs stay.' },
  { mode: 'merge', label: 'Merge', desc: 'Widgets from the robot are added to free spots of the tabs with the same name. Nothing of yours is removed.' },
  { mode: 'full', label: 'Full reload', desc: 'All of your tabs are replaced by the robot layout.' },
];

export function LoadFromRobotModal({ onClose }: { onClose(): void }) {
  const status = useRobot((s) => s.status);
  const [layout, setLayout] = useState<DashboardLayout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<MergeMode>('overwrite');
  const [loading, setLoading] = useState(true);
  const connected = status === 'connected';
  const blocked = useRobot(robotRequestsBlocked);

  // Asks when the dialog opens, and again when the robot connects while it is open (no need to reopen it).
  useEffect(() => {
    if (layout) return;
    let alive = true;
    // Competition mode: no robot request; the dialog shows its "not connected" text.
    if (robotRequestsBlocked()) {
      setLoading(false);
      setError('Not connected');
      return;
    }
    setLoading(true);
    setError(null);
    fetchRobotLayout().then(
      (l) => alive && (setLayout(l), setLoading(false)),
      (e) => alive && (setError(e instanceof Error ? e.message : String(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [connected, blocked]);

  const summary = useMemo(() => layout?.tabs.map((t) => `${t.name} (${t.widgets.length})`).join(', '), [layout]);

  return (
    <Modal
      title="Download layout from the robot"
      onClose={onClose}
      width={560}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!layout}
            onClick={() => {
              if (!layout) return;
              mergeLayout(layout, mode);
              // Every mode counts: the side panel closes, and the setup prompts wait until the layout is edited.
              noteLayoutFrom('robot');
              notify(shortcutLabel('Robot layout downloaded. Ctrl+Z undoes it.'), 'ok');
              onClose();
            }}
          >
            Download
          </button>
        </>
      }
    >
      {loading && (
        <div className="row">
          <span className="spinner" /> Asking the robot for its layout…
        </div>
      )}
      {error && !loading && (
        <p className="text-stop" role="alert">
          ✕ {blocked
            ? 'The robot is not connected: competition mode is on. Turn it off in Settings > Network or on the banner to ask the robot.'
            : !connected ? 'The robot is not connected. Connect from the top bar, and this dialog asks the robot again.' : /[.?]$/.test(error) ? error : `${error}.`}
        </p>
      )}
      {layout && (
        <div className="col">
          <div>
            <strong>{layout.tabs.length}</strong> tab{layout.tabs.length === 1 ? '' : 's'}: <span className="muted">{summary}</span>
          </div>
          <fieldset className="ws-modes">
            <legend className="label">How to apply it</legend>
            {MERGE_MODES.map((m) => (
              <label key={m.mode} className={`ws-mode${mode === m.mode ? ' active' : ''}`}>
                <input type="radio" name="merge-mode" checked={mode === m.mode} onChange={() => setMode(m.mode)} />
                <span>
                  <strong>{m.label}</strong>
                  <br />
                  <span className="hint">{m.desc}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </Modal>
  );
}
