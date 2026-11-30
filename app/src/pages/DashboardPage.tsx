// Dashboard page (like FRC's Elastic): tabs of draggable / resizable widgets bound to live robot topics.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WidgetCategory, WidgetInstance } from '../dashboard/types';
import { allWidgets } from '../dashboard/registry';
import {
  LIST_LAYOUT_TYPE,
  activeTab,
  addWidgetAuto,
  copyWidgets,
  duplicateWidgets,
  ensureLayoutLoaded,
  importTabsJson,
  moveWidgetsToTab,
  pasteWidgets,
  redo,
  removeWidgets,
  replaceLayout,
  saveNow,
  selectTab,
  setAutoSwitch,
  setEditing,
  setSelection,
  undo,
  updateWidget,
  useLayout,
} from '../dashboard/layoutStore';
import { Grid } from '../dashboard/Grid';
import { TabBar } from '../dashboard/TabBar';
import { TopicTree } from '../dashboard/TopicTree';
import {
  LoadFromRobotModal,
  ShortcutsModal,
  WidgetSettingsModal,
  exportLayoutFile,
  openLayoutFile,
  saveLayoutToRobot,
} from '../dashboard/dialogs';
import { fittingWidgets, makeDefaultLayout, makeInstance, makeListLayout, topicInfoFor, widgetTopics } from '../dashboard/widgetFactory';
import { currentOpModeKey, modeForOpMode } from '../dashboard/robotEvents';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { Switch } from '../components/Switch';
import { askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { openTextFile } from '../components/files';
import { useUiScale } from '../components/uiScale';
import { useRobot } from '../robot/store';
import { navigate } from '../lib/nav';
import '../styles/dashboard.css';

const CATEGORY_ORDER: WidgetCategory[] = ['Values', 'Graphs', 'Inputs', 'Robot', 'Field & Vision', 'Tuning', 'Testing'];
const TREE_KEY = 'kinetic.topicTreeVisible';

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

export default function DashboardPage() {
  const loaded = useLayout((s) => s.loaded);
  const tabs = useLayout((s) => s.layout.tabs);
  const activeId = useLayout((s) => s.activeTabId);
  const editing = useLayout((s) => s.editing);
  const selection = useLayout((s) => s.selection);
  const autoSwitch = useLayout((s) => s.autoSwitch);
  const pausedKey = useLayout((s) => s.autoSwitchPausedKey);
  const dirty = useLayout((s) => s.dirty);
  const scale = useUiScale((s) => s.scale);
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  const [treeOpen, setTreeOpen] = useState(() => {
    try {
      return localStorage.getItem(TREE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [settingsFor, setSettingsFor] = useState<{ tabId: string; id: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string } | null>(null);
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [loadRobot, setLoadRobot] = useState(false);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(TREE_KEY, treeOpen ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [treeOpen]);

  // If the stored active tab vanished, show the first one.
  useEffect(() => {
    if (loaded && tabs.length && !tabs.some((t) => t.id === activeId)) selectTab(tabs[0].id, false);
  }, [loaded, tabs, activeId]);

  const openSettings = useCallback((inst: WidgetInstance) => {
    const t = activeTab();
    if (t) setSettingsFor({ tabId: t.id, id: inst.id });
  }, []);

  const widgetMenu = useCallback(
    (e: React.MouseEvent, inst: WidgetInstance) => {
      const t = activeTab();
      if (!t) return;
      const sel = useLayout.getState().selection;
      const ids = sel.includes(inst.id) ? sel : [inst.id];
      const many = ids.length > 1;
      const topics = widgetTopics(inst);
      const showAs = inst.type !== LIST_LAYOUT_TYPE && topics[0] ? fittingWidgets(topicInfoFor(topics[0])).filter((c) => c.def.type !== inst.type) : [];
      const others = useLayout.getState().layout.tabs.filter((x) => x.id !== t.id);
      const items: MenuEntry[] = [
        { kind: 'title', label: many ? `${ids.length} widgets` : inst.title || inst.type },
        { label: 'Settings…', disabled: many, onSelect: () => openSettings(inst) },
        { label: 'Duplicate', onSelect: () => duplicateWidgets(t.id, ids) },
        { label: 'Copy', shortcut: 'Ctrl+C', onSelect: () => copyWidgets(t.id, ids) },
        ...(showAs.length && !many
          ? [
              { kind: 'title' as const, label: 'Show as' },
              ...showAs.slice(0, 8).map((c) => ({
                label: c.def.name,
                onSelect: () => {
                  const fresh = makeInstance(c.def, topicInfoFor(topics[0]));
                  updateWidget(t.id, inst.id, { type: c.def.type, config: fresh.config, w: Math.max(inst.w, fresh.w), h: Math.max(inst.h, fresh.h) });
                },
              })),
            ]
          : []),
        ...(others.length
          ? [{ kind: 'title' as const, label: 'Move to tab' }, ...others.map((o) => ({ label: o.name, onSelect: () => moveWidgetsToTab(t.id, ids, o.id) }))]
          : []),
        { kind: 'sep' },
        { label: many ? `Remove ${ids.length} widgets` : 'Remove', danger: true, shortcut: 'Delete', onSelect: () => removeWidgets(t.id, ids) },
      ];
      setMenu({ x: e.clientX, y: e.clientY, items, label: 'Widget actions' });
    },
    [openSettings],
  );

  const addFromMenu = (type: string) => {
    const t = activeTab();
    if (!t) return;
    if (type === LIST_LAYOUT_TYPE) {
      const inst = makeListLayout();
      addWidgetAuto(t.id, inst);
      if (!useLayout.getState().editing) setEditing(true);
      return;
    }
    const def = allWidgets.find((w) => w.type === type);
    if (!def) return;
    const inst = addWidgetAuto(t.id, makeInstance(def));
    // Most widgets need a topic: open their settings right away.
    if (def.settings) setSettingsFor({ tabId: t.id, id: inst.id });
  };

  const importTabs = async () => {
    try {
      const f = await openTextFile([{ name: 'Tab or layout JSON', extensions: ['json'] }]);
      if (!f) return;
      const n = importTabsJson(f.text);
      notify(`Imported ${n} tab${n === 1 ? '' : 's'}.`, 'ok');
    } catch (e) {
      notifyError('Import failed', e);
    }
  };

  const resetDefault = async () => {
    const ok = await askConfirm({
      title: 'Reset to the default layout?',
      message: 'Your tabs are replaced by the default Autonomous, TeleOp, Testing, and Tuning tabs. Ctrl+Z undoes it.',
      okLabel: 'Reset layout',
      danger: true,
    });
    if (ok) replaceLayout(makeDefaultLayout());
  };

  const moreItems = (): MenuEntry[] => [
    { kind: 'title', label: `Layout "${useLayout.getState().name}"` },
    { label: 'Save now', shortcut: 'Ctrl+S', onSelect: () => void saveNow(false) },
    { label: 'Export layout as JSON…', shortcut: 'Ctrl+Shift+S', onSelect: () => void exportLayoutFile() },
    { label: 'Open layout JSON…', shortcut: 'Ctrl+O', onSelect: () => void openLayoutFile() },
    { label: 'Import tabs from JSON…', onSelect: () => void importTabs() },
    { kind: 'sep' },
    { label: 'Load layout from robot…', shortcut: 'Ctrl+D', onSelect: () => setLoadRobot(true) },
    { label: 'Save layout to robot', onSelect: () => void saveLayoutToRobot() },
    { kind: 'sep' },
    { label: 'Undo', shortcut: 'Ctrl+Z', onSelect: undo },
    { label: 'Redo', shortcut: 'Ctrl+Y', onSelect: redo },
    { label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => setShowShortcuts(true) },
    { label: 'Manage layouts…', onSelect: () => navigate('settings', { section: 'layouts' }) },
    { kind: 'sep' },
    { label: 'Reset to the default layout…', danger: true, onSelect: () => void resetDefault() },
  ];

  // ---------------------------------------------------------------------------------------- shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-backdrop, .menu')) return; // a dialog or menu has the keyboard
      if (isTyping(e)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const st = useLayout.getState();
      const t = activeTab();
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (ctrl && k === 's' && e.shiftKey) {
        e.preventDefault();
        void exportLayoutFile();
      } else if (ctrl && k === 's') {
        e.preventDefault();
        void saveNow(false);
      } else if (ctrl && k === 'o') {
        e.preventDefault();
        void openLayoutFile();
      } else if (ctrl && k === 'd') {
        e.preventDefault();
        setLoadRobot(true);
      } else if (ctrl && k === 'c' && st.selection.length && t) {
        e.preventDefault();
        copyWidgets(t.id, st.selection);
      } else if (ctrl && k === 'v' && t) {
        e.preventDefault();
        pasteWidgets(t.id);
      } else if (ctrl && k === 'a' && st.editing && t) {
        e.preventDefault();
        setSelection(t.widgets.map((w) => w.id));
      } else if (/^[1-9]$/.test(e.key) && !e.altKey) {
        const target = st.layout.tabs[parseInt(e.key, 10) - 1];
        if (target) {
          e.preventDefault();
          selectTab(target.id, true, currentOpModeKey());
        }
      } else if (ctrl || e.altKey) {
        return;
      } else if (k === 'e') {
        e.preventDefault();
        setEditing(!st.editing);
      } else if (k === 't') {
        e.preventDefault();
        setTreeOpen((v) => !v);
      } else if (k === 'a') {
        e.preventDefault();
        const r = addBtnRef.current?.getBoundingClientRect();
        setAddMenu({ x: r?.left ?? 200, y: (r?.bottom ?? 100) + 4 });
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.editing && st.selection.length && t) {
        e.preventDefault();
        removeWidgets(t.id, st.selection);
      } else if (e.key === 'Escape') {
        if (st.selection.length) setSelection([]);
        else if (st.editing) setEditing(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------------------------------------------------------------------------------------- auto switch status
  const opState = useRobot((s) => s.opModeState);
  const opModes = useRobot((s) => s.opModes);
  const wantMode = modeForOpMode(opState, opModes);
  const autoTarget = tabs.find((t) => t.mode === wantMode);
  const autoTitle = !autoSwitch
    ? 'Automatic tab switching is off.'
    : pausedKey
      ? 'Paused: you picked a tab by hand. Switching resumes when the next OpMode starts or stops.'
      : autoTarget
        ? `On: the "${autoTarget.name}" tab follows the robot (${wantMode}).`
        : 'On: give tabs a mode (right-click a tab) to switch them with the robot OpMode.';

  const addItems: MenuEntry[] = useMemo(() => {
    const out: MenuEntry[] = [];
    const cats = Array.from(new Set([...CATEGORY_ORDER, ...allWidgets.map((w) => w.category)]));
    for (const c of cats) {
      const ws = allWidgets.filter((w) => w.category === c).sort((a, b) => a.name.localeCompare(b.name));
      if (!ws.length) continue;
      out.push({ kind: 'title', label: c });
      for (const w of ws) out.push({ label: w.name, text: w.name, desc: w.description, onSelect: () => addFromMenu(w.type) });
    }
    out.push({ kind: 'title', label: 'Layout' });
    out.push({ label: 'List layout', text: 'List layout', desc: 'A card that stacks several widgets; drop widgets or topics onto it.', onSelect: () => addFromMenu(LIST_LAYOUT_TYPE) });
    return out;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!loaded || !tab) {
    return (
      <div className="dash">
        <div className="empty">
          <span className="spinner lg" /> <div style={{ marginTop: 8 }}>Loading the dashboard layout…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="dash">
      <div className="dash-bar">
        <TabBar />
        <div className="dash-tools toolbar" role="toolbar" aria-label="Dashboard tools">
          <span className={`dash-auto ${pausedKey ? 'paused' : ''}`} title={autoTitle}>
            <Switch checked={autoSwitch} onChange={setAutoSwitch} label={<span className="dash-tool-label">Auto tabs{pausedKey ? ' (paused)' : ''}</span>} />
          </span>
          <button
            className={`btn small ${editing ? 'primary' : ''}`}
            aria-pressed={editing}
            onClick={() => setEditing(!editing)}
            title={editing ? 'Lock the layout (E)' : 'Arrange widgets: drag, resize, select (E)'}
          >
            {editing ? '✓ Done' : '✎ Edit'}
          </button>
          <button
            ref={addBtnRef}
            className="btn small"
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setAddMenu({ x: r.left, y: r.bottom + 4 });
            }}
            aria-haspopup="menu"
            title="Add a widget to this tab (A)"
          >
            ＋ Add widget
          </button>
          {editing && selection.length > 0 && (
            <span className="dash-selection pop-in">
              <span className="badge info">{selection.length} selected</span>
              <button className="btn small" onClick={() => duplicateWidgets(tab.id, selection)} title="Duplicate the selected widgets">
                Duplicate
              </button>
              <button className="btn small stop" onClick={() => removeWidgets(tab.id, selection)} title="Remove the selected widgets (Delete)">
                Remove
              </button>
            </span>
          )}
          <button
            className={`btn small ghost ${treeOpen ? 'active' : ''}`}
            aria-pressed={treeOpen}
            onClick={() => setTreeOpen((v) => !v)}
            title="Show or hide the topic panel (T)"
          >
            ☰ Topics
          </button>
          <span className={`dash-save hint ${dirty ? 'saving' : ''}`} aria-live="polite">
            {dirty ? 'Saving…' : 'Saved'}
          </span>
          <button
            ref={moreBtnRef}
            className="btn small ghost icon"
            aria-label="Layout menu"
            aria-haspopup="menu"
            title="Layout: save, export, load from robot, and more"
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMenu({ x: r.right - 260, y: r.bottom + 4, items: moreItems(), label: 'Layout menu' });
            }}
          >
            ⋯
          </button>
        </div>
      </div>
      <div className="dash-body">
        <div className="dash-grid-area fade-in" key={tab.id}>
          {editing && <div className="dash-edit-hint">Edit mode: drag titles to move, drag corners to resize, Shift+click to select several. Press E or Done to lock.</div>}
          <Grid tab={tab} editing={editing} onSettings={openSettings} onContextMenu={widgetMenu} transformScale={scale} />
        </div>
        {treeOpen && <TopicTree onClose={() => setTreeOpen(false)} />}
      </div>

      {settingsFor && <WidgetSettingsModal tabId={settingsFor.tabId} widgetId={settingsFor.id} onClose={() => setSettingsFor(null)} />}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} minWidth={240} />}
      {addMenu && <AddWidgetMenu x={addMenu.x} y={addMenu.y} items={addItems} onClose={() => setAddMenu(null)} />}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
      {loadRobot && <LoadFromRobotModal onClose={() => setLoadRobot(false)} />}
    </div>
  );
}

function AddWidgetMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose(): void }) {
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return items.filter((i) => i.kind !== 'title' && i.kind !== 'sep' && `${i.text ?? ''} ${typeof i.desc === 'string' ? i.desc : ''}`.toLowerCase().includes(s));
  }, [q, items]);
  return (
    <PopupMenu
      x={x}
      y={y}
      items={filtered.length ? filtered : [{ label: 'No widget matches', disabled: true, onSelect: () => {} }]}
      onClose={onClose}
      label="Add widget"
      minWidth={300}
      header={
        <input
          className="input menu-search"
          placeholder="Search widgets"
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search widgets"
        />
      }
    />
  );
}
