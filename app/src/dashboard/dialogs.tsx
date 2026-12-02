// Dashboard dialogs: widget settings, keyboard shortcuts, About, load layout from the robot; plus layout file helpers.
import { useEffect, useMemo, useState } from 'react';
import type { DashboardLayout, WidgetInstance } from './types';
import { widgetDef } from './registry';
import {
  LIST_LAYOUT_TYPE,
  exportLayoutJson,
  findWidget,
  minCellsOf,
  mergeLayout,
  parseLayoutJson,
  replaceLayout,
  resizeWidget,
  updateWidget,
  useGridSize,
  useLayout,
  useLayoutLocked,
  validateLayout,
  type MergeMode,
} from './layoutStore';
import { useDefaultUpdatePeriod } from './widgetEnv';
import { fittingWidgets, makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';
import { DashIcon } from './icons';
import { isElectron, native } from '../lib/ipc';
import { Modal, askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { fileStamp, openTextFile, saveTextFile } from '../components/files';
import { robotHttpUrl, useRobot } from '../robot/store';

// ------------------------------------------------------------------------------------------------ widget settings

const PERIODS = [20, 50, 100, 250, 500, 1000];

export function WidgetSettingsModal({ tabId, widgetId, onClose }: { tabId: string; widgetId: string; onClose(): void }) {
  const inst = useLayout((s) => findWidget(s.layout.tabs.find((t) => t.id === tabId), widgetId));
  const parentId = useLayout((s) => s.layout.tabs.find((t) => t.id === tabId)?.widgets.find((w) => w.children?.some((c) => c.id === widgetId))?.id);
  const [draft, setDraft] = useState<WidgetInstance | null>(() => (inst ? JSON.parse(JSON.stringify(inst)) : null));
  const [childSettings, setChildSettings] = useState<string | null>(null);
  const cell = useGridSize();
  const defaultPeriod = useDefaultUpdatePeriod();
  const locked = useLayoutLocked();

  if (!inst || !draft) return null;
  const isList = inst.type === LIST_LAYOUT_TYPE;
  const def = isList ? undefined : widgetDef(draft.type);
  const Settings = def?.settings;
  const topics = widgetTopics(draft);
  const showAs = !isList && topics[0] ? fittingWidgets(topicInfoFor(topics[0])) : [];
  const minSize = minCellsOf(draft.type);
  const periods = draft.updatePeriodMs == null || PERIODS.includes(draft.updatePeriodMs) ? PERIODS : [...PERIODS, draft.updatePeriodMs].sort((a, b) => a - b);

  const save = () => {
    const patch: Partial<WidgetInstance> = {
      title: draft.title,
      config: draft.config,
      // undefined = follow the app's default period (Settings).
      updatePeriodMs: draft.updatePeriodMs,
    };
    if (isList) {
      // The draft decides only the order and which children stay; each child's own fields come from the store, so
      // edits made in a child's settings dialog (or by the widget itself) while this dialog was open are kept.
      const liveTab = useLayout.getState().layout.tabs.find((t) => t.id === tabId);
      const byId = new Map((findWidget(liveTab, widgetId)?.children ?? []).map((c) => [c.id, c]));
      patch.children = (draft.children ?? []).flatMap((c) => byId.get(c.id) ?? []);
    }
    const typeChanged = draft.type !== inst.type;
    if (typeChanged || draft.w !== inst.w || draft.h !== inst.h) {
      // Size and type go through the layout rules (minimum size, no overlap, the lock); the dialog stays open when
      // they refuse, so nothing typed here is lost.
      if (!resizeWidget(tabId, widgetId, draft.w, draft.h, { type: typeChanged ? draft.type : undefined, patch })) return;
    } else updateWidget(tabId, widgetId, patch);
    onClose();
  };

  const changeType = (type: string) => {
    const nd = widgetDef(type);
    if (!nd) return;
    const fresh = makeInstance(nd, topicInfoFor(topics[0]));
    // A type with a larger minimum size grows the draft to it (the store keeps it from overlapping on Save).
    const min = minCellsOf(type);
    setDraft({ ...draft, type, config: fresh.config, title: draft.title, w: Math.max(draft.w, min.w), h: Math.max(draft.h, min.h) });
  };

  /** Shows the current names of the children after a child's own settings dialog closes. */
  const closeChildSettings = () => {
    setChildSettings(null);
    const liveTab = useLayout.getState().layout.tabs.find((t) => t.id === tabId);
    const byId = new Map((findWidget(liveTab, widgetId)?.children ?? []).map((c) => [c.id, c]));
    setDraft((d) => (d ? { ...d, children: (d.children ?? []).flatMap((c) => byId.get(c.id) ?? []) } : d));
  };

  const moveChild = (i: number, dir: number) => {
    const children = (draft.children ?? []).slice();
    const j = i + dir;
    if (j < 0 || j >= children.length) return;
    [children[i], children[j]] = [children[j], children[i]];
    setDraft({ ...draft, children });
  };

  return (
    <Modal
      title={
        <>
          Widget settings{' '}
          <span className="ws-kind">
            {!isList && def?.icon && <span aria-hidden>{def.icon} </span>}
            {isList ? 'List layout' : def?.name ?? draft.type}
          </span>
        </>
      }
      onClose={onClose}
      width={620}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid ws-common" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && save()}>
        <label className="label" htmlFor="ws-title">
          Title
        </label>
        <input id="ws-title" className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus />

        {showAs.length > 1 && (
          <>
            <label className="label" htmlFor="ws-type">
              Show as
            </label>
            <select id="ws-type" className="select" value={draft.type} onChange={(e) => changeType(e.target.value)}>
              {showAs.map((c) => (
                <option key={c.def.type} value={c.def.type}>
                  {c.def.name}
                </option>
              ))}
            </select>
          </>
        )}

        <span className="label">Size (cells)</span>
        <div className="row">
          {!parentId && (
            <label className="row" style={{ gap: 4 }}>
              <span className="muted">W</span>
              <input
                className="input"
                type="number"
                min={minSize.w}
                max={40}
                style={{ width: 70 }}
                disabled={locked}
                value={draft.w}
                onChange={(e) => setDraft({ ...draft, w: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                aria-label="Width in cells"
              />
            </label>
          )}
          <label className="row" style={{ gap: 4 }}>
            <span className="muted">H</span>
            <input
              className="input"
              type="number"
              min={minSize.h}
              max={40}
              style={{ width: 70 }}
              disabled={locked}
              value={draft.h}
              onChange={(e) => setDraft({ ...draft, h: Math.max(1, parseInt(e.target.value, 10) || 1) })}
              aria-label="Height in cells"
            />
          </label>
          <span className="hint">
            {locked
              ? 'Unlock the layout to resize.'
              : `1 cell = ${cell} px${minSize.w > 1 || minSize.h > 1 ? ` · smallest ${parentId ? `height ${minSize.h}` : `${minSize.w} × ${minSize.h}`}` : ''}`}
          </span>
        </div>

        {!isList && (
          <>
            <label className="label" htmlFor="ws-period">
              Update period
            </label>
            <div className="row">
              <select
                id="ws-period"
                className="select"
                value={draft.updatePeriodMs ?? ''}
                onChange={(e) => setDraft({ ...draft, updatePeriodMs: e.target.value ? parseInt(e.target.value, 10) : undefined })}
              >
                <option value="">App default ({defaultPeriod} ms)</option>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {p} ms ({Math.round(1000 / p)} updates/s)
                  </option>
                ))}
              </select>
              <span className="hint">A longer period is lighter on the laptop. The app-wide default is in Settings → Network.</span>
            </div>
          </>
        )}
      </div>

      {Settings && (
        <div className="ws-own">
          <div className="panel-title">Options</div>
          <Settings config={draft.config} setConfig={(patch) => setDraft((d) => (d ? { ...d, config: { ...d.config, ...patch } } : d))} />
        </div>
      )}
      {!isList && !def && <p className="hint">This widget type is not installed, so only the title and size can be changed.</p>}

      {isList && (
        <div className="ws-own">
          <div className="panel-title">Widgets in this list</div>
          {!(draft.children ?? []).length && <div className="hint">This list is empty. Drop topics or drag widgets onto it (the layout must be unlocked).</div>}
          <ol className="ws-children">
            {(draft.children ?? []).map((c, i) => (
              <li key={c.id} className="ws-child">
                <span className="truncate" title={c.title}>
                  <strong>{c.title || widgetDef(c.type)?.name || c.type}</strong> <span className="muted">· {widgetDef(c.type)?.name ?? c.type}</span>
                </span>
                <span className="spacer" />
                <button className="btn small ghost icon" onClick={() => moveChild(i, -1)} disabled={i === 0} aria-label={`Move ${c.title} up`} title="Move up">
                  ↑
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => moveChild(i, 1)}
                  disabled={i === (draft.children ?? []).length - 1}
                  aria-label={`Move ${c.title} down`}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => setChildSettings(c.id)}
                  aria-label={`Settings for ${c.title}`}
                  title="Widget settings"
                >
                  <DashIcon name="gear" size={14} />
                </button>
                <button
                  className="btn small ghost icon"
                  onClick={() => setDraft({ ...draft, children: (draft.children ?? []).filter((x) => x.id !== c.id) })}
                  aria-label={`Remove ${c.title}`}
                  title="Remove from the list"
                >
                  <DashIcon name="close" size={14} />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {childSettings && <WidgetSettingsModal tabId={tabId} widgetId={childSettings} onClose={closeChildSettings} />}
    </Modal>
  );
}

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

// ------------------------------------------------------------------------------------------------ files

export async function exportLayoutFile() {
  try {
    const path = await saveTextFile(`kinetic-layout-${fileStamp()}.json`, exportLayoutJson(), [{ name: 'Layout JSON', extensions: ['json'] }], 'application/json');
    if (path) notify(path === 'download' ? 'Layout downloaded.' : `Layout exported to ${path}.`, 'ok');
  } catch (e) {
    notifyError('Export failed', e);
  }
}

export async function openLayoutFile() {
  try {
    const f = await openTextFile([{ name: 'Layout JSON', extensions: ['json'] }]);
    if (!f) return;
    const layout = validateLayout(parseLayoutJson(f.text));
    const ok = await askConfirm({
      title: 'Open this layout?',
      message: `It has ${layout.tabs.length} tab${layout.tabs.length === 1 ? '' : 's'} (${layout.tabs.map((t) => t.name).join(', ')}). It replaces the tabs you have now. Ctrl+Z undoes it.`,
      okLabel: 'Replace my tabs',
    });
    if (ok) {
      replaceLayout(layout);
      notify('Layout opened.', 'ok');
    }
  } catch (e) {
    notifyError('Could not open the layout', e);
  }
}

// ------------------------------------------------------------------------------------------------ robot layout

export async function fetchRobotLayout(): Promise<DashboardLayout> {
  let res: Response;
  try {
    res = await fetch(robotHttpUrl('/api/layout'), { cache: 'no-store' });
  } catch {
    // The browser's own text here is "Failed to fetch".
    throw new Error('Could not reach the robot to ask for its layout.');
  }
  if (res.status === 404) throw new Error('No layout is stored on the robot yet. Use "Upload to robot" in the Layout menu first.');
  if (!res.ok) throw new Error(`The robot answered ${res.status} ${res.statusText}.`);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error('The robot sent a layout this version of Kinetic cannot read.');
  }
  return validateLayout(data);
}

export async function saveLayoutToRobot() {
  const layout = useLayout.getState().layout;
  try {
    const r = await useRobot.getState().request({ t: 'layoutPut', layout });
    if (!r.ok) throw new Error(r.error || 'The robot refused the layout.');
    notify('Layout uploaded to the robot. Other laptops can download it with Ctrl+D.', 'ok');
  } catch (e) {
    notifyError('Could not upload the layout to the robot', e);
  }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
