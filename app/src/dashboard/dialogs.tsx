// Dashboard dialogs: keyboard shortcuts, About, and load layout from the robot.  The widget settings dialog
// (WidgetSettingsModal.tsx) and the layout file helpers (layoutFiles.ts) are re-exported here.
import { useEffect, useMemo, useState } from 'react';
import type { DashboardLayout } from './types';
import { mergeLayout, type MergeMode } from './layoutStore';
import { fetchRobotLayout } from './layoutFiles';
import { isElectron, native } from '../lib/ipc';
import { Modal } from '../components/Modal';
import { notify } from '../components/toast';
import { useRobot } from '../robot/store';

export { WidgetSettingsModal } from './WidgetSettingsModal';
export { exportLayoutFile, fetchRobotLayout, openLayoutFile, saveLayoutToRobot } from './layoutFiles';

// ------------------------------------------------------------------------------------------------ shortcuts

export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'L / E', what: 'Lock or unlock the layout (a locked layout cannot be moved, resized, or changed by accident)' },
  { keys: 'A', what: 'Open the Widgets tab of the side panel to add a widget' },
  { keys: 'T', what: 'Show or hide the Topics tab of the side panel' },
  { keys: '1 … 9', what: 'Switch to dashboard tab 1 to 9' },
  { keys: 'Ctrl+Z', what: 'Undo the last layout change' },
  { keys: 'Ctrl+Y / Ctrl+Shift+Z', what: 'Redo the last undone layout change' },
  { keys: 'Ctrl+S', what: 'Save the layout now (it also saves by itself)' },
  { keys: 'Ctrl+Shift+S', what: 'Save a copy of the layout as a JSON file' },
  { keys: 'Ctrl+O', what: 'Open a layout JSON file from this laptop' },
  { keys: 'Ctrl+D', what: 'Download the layout stored on the robot' },
  { keys: 'Ctrl+C', what: 'Copy the selected widgets' },
  { keys: 'Ctrl+V', what: 'Paste widgets (on any tab)' },
  { keys: 'Ctrl+A', what: 'Select every widget on the tab' },
  { keys: 'Click a title bar', what: 'Select a widget; Shift+click adds to the selection; drag the title bar to move it' },
  { keys: 'Double-click a title', what: 'Rename a widget or a tab (F2 on the focused one)' },
  { keys: 'Delete', what: 'Remove the selected widgets' },
  { keys: 'Tab, then Space', what: 'Move the keyboard focus to a widget, then select it' },
  { keys: 'Arrow keys', what: 'Move the selected, focused widget by one cell; Shift+arrow resizes it' },
  { keys: 'Enter', what: 'Open the settings of the focused widget' },
  { keys: 'Alt+←', what: 'Move the focused tab left' },
  { keys: 'Alt+→', what: 'Move the focused tab right' },
  { keys: 'Esc', what: 'Clear the selection' },
  { keys: '?', what: 'Show this list' },
  { keys: 'Alt+drop', what: 'Drop a topic with the best-fitting widget (no menu)' },
  { keys: 'Esc (Drive Station)', what: 'STOP the OpMode' },
];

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
                {s.keys.split(' / ').map((k, i) => (
                  <span key={k}>
                    {i > 0 && <span className="muted"> or </span>}
                    <span className="kbd">{k}</span>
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

// ------------------------------------------------------------------------------------------------ about

export function AboutModal({ onClose }: { onClose(): void }) {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (isElectron) {
      native.app.info().then(
        (i) => alive && setVersion(i.version),
        () => {},
      );
    }
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Modal
      title="About Kinetic"
      onClose={onClose}
      width={480}
      actions={
        <button className="btn primary" onClick={onClose} autoFocus>
          Close
        </button>
      }
    >
      <div className="about">
        <div className="about-mark" aria-hidden>
          ◢◤
        </div>
        <div className="about-text">
          <div className="about-name">Kinetic</div>
          <div className="muted">{version ? `Version ${version}` : isElectron ? 'Desktop app' : 'Running in a browser'}</div>
        </div>
      </div>
      <p className="about-body">
        A real-time dashboard for FTC robots: live telemetry on a grid of widgets, tuning, OpMode control, and code deploy, built for shop
        sessions and test days.
      </p>
      <ul className="about-list">
        <li>Layouts save by themselves on this laptop. They can also be stored on the robot, or as a JSON file.</li>
        <li>Tabs can follow the robot: Setup, Autonomous, TeleOp, and Testing open with the matching OpMode.</li>
        <li>The Help page has the guides: getting started, the dashboard, widgets, and troubleshooting.</li>
      </ul>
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

  // Asks when the dialog opens, and again when the robot connects while it is open (no need to reopen it).
  useEffect(() => {
    if (layout) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetchRobotLayout().then(
      (l) => alive && (setLayout(l), setLoading(false)),
      (e) => alive && (setError(e instanceof Error ? e.message : String(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [connected]);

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
              notify('Robot layout downloaded. Ctrl+Z undoes it.', 'ok');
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
          ✕ {!connected ? 'The robot is not connected. Connect from the top bar, and this dialog asks the robot again.' : /[.?]$/.test(error) ? error : `${error}.`}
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
