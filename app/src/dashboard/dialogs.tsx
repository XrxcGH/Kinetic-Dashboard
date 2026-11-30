// Dashboard dialogs: widget settings, keyboard shortcuts, load layout from the robot; plus layout file helpers.
import { useEffect, useMemo, useState } from 'react';
import type { DashboardLayout, WidgetInstance } from './types';
import { widgetDef } from './registry';
import {
  LIST_LAYOUT_TYPE,
  exportLayoutJson,
  findWidget,
  mergeLayout,
  replaceLayout,
  updateWidget,
  useLayout,
  validateLayout,
  type MergeMode,
} from './layoutStore';
import { DEFAULT_UPDATE_PERIOD_MS } from './widgetEnv';
import { fittingWidgets, makeInstance, topicInfoFor, widgetTopics } from './widgetFactory';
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

  if (!inst || !draft) return null;
  const isList = inst.type === LIST_LAYOUT_TYPE;
  const def = isList ? undefined : widgetDef(draft.type);
  const Settings = def?.settings;
  const topics = widgetTopics(draft);
  const showAs = !isList && topics[0] ? fittingWidgets(topicInfoFor(topics[0])) : [];

  const save = () => {
    const patch: Partial<WidgetInstance> = {
      title: draft.title,
      config: draft.config,
      updatePeriodMs: draft.updatePeriodMs === DEFAULT_UPDATE_PERIOD_MS ? undefined : draft.updatePeriodMs,
      w: Math.max(1, draft.w),
      h: Math.max(1, draft.h),
      type: draft.type,
    };
    if (isList) patch.children = draft.children;
    updateWidget(tabId, widgetId, patch);
    onClose();
  };

  const changeType = (type: string) => {
    const nd = widgetDef(type);
    if (!nd) return;
    const fresh = makeInstance(nd, topicInfoFor(topics[0]));
    setDraft({ ...draft, type, config: fresh.config, title: draft.title });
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
          Widget settings <span className="muted" style={{ fontSize: 14, fontFamily: 'var(--font-ui)' }}>· {isList ? 'List layout' : def?.name ?? draft.type}</span>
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
                min={def?.minSize?.w ?? 1}
                max={40}
                style={{ width: 70 }}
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
              min={def?.minSize?.h ?? 1}
              max={40}
              style={{ width: 70 }}
              value={draft.h}
              onChange={(e) => setDraft({ ...draft, h: Math.max(1, parseInt(e.target.value, 10) || 1) })}
              aria-label="Height in cells"
            />
          </label>
          <span className="hint">1 cell = 64 px</span>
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
                value={draft.updatePeriodMs ?? DEFAULT_UPDATE_PERIOD_MS}
                onChange={(e) => setDraft({ ...draft, updatePeriodMs: parseInt(e.target.value, 10) })}
              >
                {PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {p} ms ({Math.round(1000 / p)} updates/s)
                  </option>
                ))}
              </select>
              <span className="hint">Slower = lighter on the laptop.</span>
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
          {!(draft.children ?? []).length && <div className="hint">Empty. In edit mode, drop topics or drag widgets onto the list.</div>}
          <ol className="ws-children">
            {(draft.children ?? []).map((c, i) => (
              <li key={c.id} className="ws-child">
                <span className="truncate" title={c.title}>
                  <strong>{c.title || widgetDef(c.type)?.name || c.type}</strong> <span className="muted">· {widgetDef(c.type)?.name ?? c.type}</span>
                </span>
                <span className="spacer" />
                <button className="btn small ghost" onClick={() => moveChild(i, -1)} disabled={i === 0} aria-label={`Move ${c.title} up`}>
                  ↑
                </button>
                <button className="btn small ghost" onClick={() => moveChild(i, 1)} disabled={i === (draft.children ?? []).length - 1} aria-label={`Move ${c.title} down`}>
                  ↓
                </button>
                <button className="btn small ghost" onClick={() => setChildSettings(c.id)} aria-label={`Settings for ${c.title}`} title="Save this dialog first to keep the order">
                  ⚙
                </button>
                <button
                  className="btn small ghost"
                  onClick={() => setDraft({ ...draft, children: (draft.children ?? []).filter((x) => x.id !== c.id) })}
                  aria-label={`Remove ${c.title}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {childSettings && <WidgetSettingsModal tabId={tabId} widgetId={childSettings} onClose={() => setChildSettings(null)} />}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ shortcuts

export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'E', what: 'Turn edit (arrange) mode on or off' },
  { keys: '1 … 9 or Ctrl+1 … 9', what: 'Switch to dashboard tab 1 to 9' },
  { keys: 'Ctrl+Z / Ctrl+Y', what: 'Undo / redo the last layout change' },
  { keys: 'Ctrl+S', what: 'Save the layout now' },
  { keys: 'Ctrl+Shift+S', what: 'Export the layout as a JSON file' },
  { keys: 'Ctrl+O', what: 'Open a layout JSON file' },
  { keys: 'Ctrl+D', what: 'Load the layout stored on the robot' },
  { keys: 'Ctrl+C / Ctrl+V', what: 'Copy / paste the selected widgets (any tab)' },
  { keys: 'Ctrl+A', what: 'Select every widget on the tab (edit mode)' },
  { keys: 'Shift+click a title', what: 'Add a widget to the selection (edit mode)' },
  { keys: 'Delete', what: 'Remove the selected widgets (edit mode)' },
  { keys: 'T', what: 'Show or hide the topic panel' },
  { keys: 'A', what: 'Open the Add widget menu' },
  { keys: 'Esc', what: 'Clear the selection, then leave edit mode' },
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
                    {i > 0 && ' / '}
                    <span className="kbd">{k}</span>
                  </span>
                ))}
              </td>
              <td>{s.what}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint" style={{ marginTop: 10 }}>
        Dashboard shortcuts work while the Dashboard page is open and you are not typing in a text box.
      </p>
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
    const layout = validateLayout(JSON.parse(f.text));
    const ok = await askConfirm({
      title: 'Open this layout?',
      message: `It has ${layout.tabs.length} tab${layout.tabs.length === 1 ? '' : 's'} (${layout.tabs.map((t) => t.name).join(', ')}). It replaces the tabs you have now; Ctrl+Z undoes it.`,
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
  const res = await fetch(robotHttpUrl('/api/layout'), { cache: 'no-store' });
  if (res.status === 404) throw new Error('No layout is stored on the robot yet. Use "Save layout to robot" first.');
  if (!res.ok) throw new Error(`The robot answered ${res.status} ${res.statusText}.`);
  return validateLayout(await res.json());
}

export async function saveLayoutToRobot() {
  const layout = useLayout.getState().layout;
  try {
    const r = await useRobot.getState().request({ t: 'layoutPut', layout });
    if (!r.ok) throw new Error(r.error || 'The robot refused the layout.');
    notify('Layout saved on the robot. Other laptops can load it with Ctrl+D.', 'ok');
  } catch (e) {
    notifyError('Could not save the layout on the robot', e);
  }
}

const MERGE_MODES: { mode: MergeMode; label: string; desc: string }[] = [
  { mode: 'overwrite', label: 'Overwrite tabs with the same names', desc: 'Tabs that exist on the robot replace yours; your other tabs stay.' },
  { mode: 'merge', label: 'Merge into free spots', desc: 'Widgets from the robot are added to free spots of the matching tabs.' },
  { mode: 'full', label: 'Full reload', desc: 'Your tabs are replaced by the robot layout.' },
];

export function LoadFromRobotModal({ onClose }: { onClose(): void }) {
  const status = useRobot((s) => s.status);
  const [layout, setLayout] = useState<DashboardLayout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<MergeMode>('overwrite');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchRobotLayout().then(
      (l) => alive && (setLayout(l), setLoading(false)),
      (e) => alive && (setError(e instanceof Error ? e.message : String(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const summary = useMemo(() => layout?.tabs.map((t) => `${t.name} (${t.widgets.length})`).join(', '), [layout]);

  return (
    <Modal
      title="Load layout from the robot"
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
              notify('Robot layout loaded. Ctrl+Z undoes it.', 'ok');
              onClose();
            }}
          >
            Load
          </button>
        </>
      }
    >
      {loading && (
        <div className="row">
          <span className="spinner" /> Asking the robot for its layout…
        </div>
      )}
      {error && (
        <p className="text-stop" role="alert">
          ✕ {error} {status !== 'connected' && 'The robot is not connected.'}
        </p>
      )}
      {layout && (
        <div className="col">
          <div>
            <strong>{layout.tabs.length}</strong> tab{layout.tabs.length === 1 ? '' : 's'}: <span className="muted">{summary}</span>
          </div>
          <fieldset className="ws-modes">
            <legend className="label">How to load it</legend>
            {MERGE_MODES.map((m) => (
              <label key={m.mode} className="ws-mode">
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
