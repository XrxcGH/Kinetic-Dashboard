// Dashboard page: tabs of cards (widgets) bound to live robot topics.  Cards move by their title bar and resize from
// any edge while the layout is unlocked.  Page structure:
//   menu bar   Layout / Edit / View / Help menus, the layout name and save state, then the tools: Auto tabs, Lock
//              layout, Settings, Add widget, and the side panel toggle
//   canvas     the purple tab strip on top of the widget grid
//   side panel Topics and Widgets tabs (hideable, resizable)
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WidgetInstance } from '../dashboard/types';
import { allWidgets, widgetDef } from '../dashboard/registry';
import {
  GRID_SIZES,
  GRID_SIZE_LABELS,
  LIST_LAYOUT_TYPE,
  SIDE_PANEL_DEFAULT,
  SIDE_PANEL_TAB_KEY,
  SIDE_PANEL_VISIBLE_KEY,
  SIDE_PANEL_WIDTH_KEY,
  activeTab,
  addTab,
  addWidgetAuto,
  clearTab,
  copyWidgets,
  duplicateWidgets,
  ensureLayoutLoaded,
  ensureUnlocked,
  importTabsJson,
  minCellsOf,
  moveWidgetsToTab,
  pasteWidgets,
  redo,
  removeWidgetsAnimated,
  replaceLayout,
  resizeWidget,
  saveNow,
  selectTab,
  setAutoSwitch,
  setLocked,
  setSelection,
  sidePanelStartsOpen,
  undo,
  useGridSizeSetting,
  useLayout,
  useLayoutLocked,
  useShowGrid,
} from '../dashboard/layoutStore';
import { Grid } from '../dashboard/Grid';
import { DASH_GRID_PANEL_ID, TabBar, dashTabId } from '../dashboard/TabBar';
import { scrollBehavior } from '../dashboard/a11y';
import { SidePanel, clampPanelWidth, type SidePanelTab } from '../dashboard/SidePanel';
import { MenuBar, type MenuDef } from '../dashboard/MenuBar';
import { DashIcon } from '../dashboard/icons';
import type { MenuAnchor } from '../dashboard/WidgetFrame';
import {
  AboutModal,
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
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { openTextFile } from '../components/files';
import { useUiScale } from '../components/uiScale';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { navigate } from '../lib/nav';
import '../styles/dashboard.css';

/** How long the side panel slides out before it is removed (matches .side-panel.closing in dashboard.css). */
const PANEL_CLOSE_MS = 170;
/** Search-focus requests for the side panel; a counter that survives leaving and reopening the page. */
let focusSeq = 0;

function readLS(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLS(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}

/** true when the user has highlighted text (Ctrl+C / Ctrl+A then work on the text, not on the widgets). */
function hasTextSelection() {
  const s = window.getSelection?.();
  return !!s && !s.isCollapsed && s.toString().trim() !== '';
}

/**
 * Removes widgets (with the fade-out) and keeps the keyboard focus on the grid: when the focus was on a removed card,
 * it moves to the next remaining card in reading order, else the previous one, else the empty tab's first button.
 */
function removeKeepingFocus(tabId: string, ids: string[]) {
  const gone = new Set(ids);
  const isGone = (c: HTMLElement) => {
    for (let e: HTMLElement | null = c; e; e = e.parentElement?.closest<HTMLElement>('[data-widget-id]') ?? null) {
      if (gone.has(e.dataset.widgetId ?? '')) return true;
    }
    return false;
  };
  const cards = Array.from(document.querySelectorAll<HTMLElement>('.dash-grid-area [data-widget-id]'))
    .map((c) => ({ c, r: c.getBoundingClientRect() }))
    .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
    .map((x) => x.c);
  const first = cards.findIndex(isGone);
  const next = first < 0 ? undefined : (cards.slice(first).find((c) => !isGone(c)) ?? cards.slice(0, first).reverse().find((c) => !isGone(c)));
  const nextId = next?.dataset.widgetId;
  removeWidgetsAnimated(tabId, ids);
  // After the fade-out and the re-render: only when the focus was lost with the removed card (or a menu over it).
  window.setTimeout(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a && a !== document.body && a.isConnected && !(a.dataset.widgetId && gone.has(a.dataset.widgetId))) return;
    const target =
      (nextId ? document.querySelector<HTMLElement>(`[data-widget-id="${CSS.escape(nextId)}"]`) : null) ??
      document.querySelector<HTMLElement>('.grid-empty-card button');
    target?.focus({ preventScroll: false });
  }, 260);
}

/** localStorage key: the one-time "getting started" tip was shown. */
const DASH_TIP_KEY = 'kinetic.dashTipSeen';

/** The one-time tip: how to move, resize, and bind a widget (the default layout is full, so no empty-tab hint shows). */
function showGettingStartedTip() {
  writeLS(DASH_TIP_KEY, '1');
  notify(
    'Drag a title bar to move a widget, or an edge or corner to resize it. The gear on a title bar picks its robot value. Press A for widgets and T for topics.',
    'info',
    { title: 'Getting started', timeoutMs: 30000, action: { label: 'Got it', onClick: () => {} } },
  );
}

/** Opens one of the guides shipped with the app on the Help page. */
async function openGuide(file: string) {
  if (isElectron) {
    try {
      const info = await native.app.info();
      const sep = info.docsDir.includes('\\') ? '\\' : '/';
      navigate('docs', { path: `${info.docsDir}${sep}${file}` });
      return;
    } catch {
      /* fall through to the Help page */
    }
  }
  navigate('docs');
}

export default function DashboardPage() {
  const loaded = useLayout((s) => s.loaded);
  const tabs = useLayout((s) => s.layout.tabs);
  const activeId = useLayout((s) => s.activeTabId);
  const layoutName = useLayout((s) => s.name);
  const selection = useLayout((s) => s.selection);
  const autoSwitch = useLayout((s) => s.autoSwitch);
  const pausedKey = useLayout((s) => s.autoSwitchPausedKey);
  const dirty = useLayout((s) => s.dirty);
  const canUndo = useLayout((s) => s.undoStack.length > 0);
  const canRedo = useLayout((s) => s.redoStack.length > 0);
  const hasClipboard = useLayout((s) => !!s.clipboard?.length);
  const locked = useLayoutLocked();
  const [showGrid, setShowGrid] = useShowGrid();
  const [gridSize, setGridSize] = useGridSizeSetting();
  // The CSS zoom on <html> (1 in the desktop app, which zooms the whole page instead): what pointer math divides by.
  const cssZoom = useUiScale((s) => s.cssZoom);
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  const [panelOpen, setPanelOpen] = useState(sidePanelStartsOpen);
  const [panelClosing, setPanelClosing] = useState(false);
  const [panelTab, setPanelTabState] = useState<SidePanelTab>(() => (readLS(SIDE_PANEL_TAB_KEY) === 'widgets' ? 'widgets' : 'topics'));
  const [panelWidth, setPanelWidthState] = useState(() => clampPanelWidth(parseFloat(readLS(SIDE_PANEL_WIDTH_KEY) ?? '') || SIDE_PANEL_DEFAULT));
  const [focusKey, setFocusKey] = useState(0);
  const [settingsFor, setSettingsFor] = useState<{ tabId: string; id: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [loadRobot, setLoadRobot] = useState(false);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  // First use: one short tip on moving, resizing, and binding widgets (only while the layout can be changed).
  useEffect(() => {
    if (loaded && !locked && readLS(DASH_TIP_KEY) !== '1') showGettingStartedTip();
  }, [loaded, locked]);

  useEffect(
    () => () => {
      if (closeTimer.current != null) clearTimeout(closeTimer.current);
    },
    [],
  );

  // If the stored active tab vanished, show the first one.
  useEffect(() => {
    if (loaded && tabs.length && !tabs.some((t) => t.id === activeId)) selectTab(tabs[0].id, false);
  }, [loaded, tabs, activeId]);

  // ---------------------------------------------------------------------------------------- side panel

  const setPanelTab = (t: SidePanelTab) => {
    writeLS(SIDE_PANEL_TAB_KEY, t);
    setPanelTabState(t);
  };
  const setPanelWidth = (px: number) => {
    const w = clampPanelWidth(px);
    writeLS(SIDE_PANEL_WIDTH_KEY, String(w));
    setPanelWidthState(w);
  };
  const openPanel = (t: SidePanelTab, focusSearch = false) => {
    if (closeTimer.current != null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    writeLS(SIDE_PANEL_VISIBLE_KEY, '1');
    setPanelClosing(false);
    setPanelTab(t);
    setPanelOpen(true);
    if (focusSearch) setFocusKey(++focusSeq);
  };
  const closePanel = () => {
    writeLS(SIDE_PANEL_VISIBLE_KEY, '0');
    if (!panelOpen || panelClosing) return;
    // Focus inside the panel would be lost with it: hand it to the panel toggle before the slide-out starts.
    if (document.querySelector('.side-panel')?.contains(document.activeElement)) document.querySelector<HTMLElement>('.dash-panel-toggle')?.focus();
    setPanelClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setPanelOpen(false);
      setPanelClosing(false);
    }, PANEL_CLOSE_MS);
  };
  const panelShown = panelOpen && !panelClosing;
  const togglePanelTab = (t: SidePanelTab, focusSearch = false) => {
    if (panelShown && panelTab === t && !focusSearch) closePanel();
    else openPanel(t, focusSearch);
  };

  // The keyboard handler below is installed once; it reads the latest state through this ref.
  const live = useRef({ togglePanelTab, panelShown, panelTab });
  live.current = { togglePanelTab, panelShown, panelTab };

  // ---------------------------------------------------------------------------------------- widgets

  const openSettings = useCallback((inst: WidgetInstance) => {
    const t = activeTab();
    if (t) setSettingsFor({ tabId: t.id, id: inst.id });
  }, []);

  const revealWidget = (id: string) =>
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => document.querySelector(`[data-widget-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: scrollBehavior() })),
    );

  /** Adds a widget type at the first free spot (gallery click, Enter). */
  const addWidgetOfType = (type: string) => {
    const t = activeTab();
    if (!t || !ensureUnlocked('add widgets')) return;
    if (type === LIST_LAYOUT_TYPE) {
      const inst = addWidgetAuto(t.id, makeListLayout());
      notify('List layout added. Drop widgets or topics onto it to stack them.', 'ok', { timeoutMs: 2600 });
      revealWidget(inst.id);
      return;
    }
    const def = widgetDef(type) ?? allWidgets.find((w) => w.type === type);
    if (!def) return;
    const inst = addWidgetAuto(t.id, makeInstance(def));
    revealWidget(inst.id);
    // Most widgets need a topic: open their settings right away.
    if (def.settings) setSettingsFor({ tabId: t.id, id: inst.id });
    else notify(`${def.name} added.`, 'ok', { timeoutMs: 1600 });
  };

  /** A widget was dropped from the Widgets tab onto the grid. */
  const onWidgetCreated = useCallback((inst: WidgetInstance) => {
    const t = activeTab();
    if (t && inst.type !== LIST_LAYOUT_TYPE && widgetDef(inst.type)?.settings) setSettingsFor({ tabId: t.id, id: inst.id });
  }, []);

  const widgetMenu = useCallback(
    (at: MenuAnchor, inst: WidgetInstance) => {
      const t = activeTab();
      if (!t) return;
      const st = useLayout.getState();
      const isLocked = st.locked;
      const ids = st.selection.includes(inst.id) ? st.selection : [inst.id];
      const many = ids.length > 1;
      const topics = widgetTopics(inst);
      const showAs = inst.type !== LIST_LAYOUT_TYPE && topics[0] ? fittingWidgets(topicInfoFor(topics[0])).filter((c) => c.def.type !== inst.type) : [];
      const others = st.layout.tabs.filter((x) => x.id !== t.id);
      const items: MenuEntry[] = [
        { kind: 'title', label: many ? `${ids.length} widgets` : inst.title || widgetDef(inst.type)?.name || inst.type },
        { label: 'Settings…', icon: <DashIcon name="gear" />, shortcut: 'Enter', disabled: many, onSelect: () => openSettings(inst) },
        { label: 'Duplicate', icon: <DashIcon name="duplicate" />, disabled: isLocked, onSelect: () => duplicateWidgets(t.id, ids) },
        { label: 'Copy', icon: <DashIcon name="copy" />, shortcut: 'Ctrl+C', onSelect: () => copyWidgets(t.id, ids) },
        ...(showAs.length && !many && !isLocked
          ? [
              { kind: 'title' as const, label: 'Show as' },
              ...showAs.slice(0, 8).map((c) => ({
                label: c.def.name,
                icon: <span aria-hidden>{c.def.icon ?? ''}</span>,
                onSelect: () => {
                  // Grows only when the new type needs more room, and only into free cells (one undo step).
                  const fresh = makeInstance(c.def, topicInfoFor(topics[0]));
                  const min = minCellsOf(c.def.type);
                  resizeWidget(t.id, inst.id, Math.max(inst.w, min.w), Math.max(inst.h, min.h), { type: c.def.type, config: fresh.config });
                },
              })),
            ]
          : []),
        ...(others.length && !isLocked
          ? [
              { kind: 'title' as const, label: 'Move to tab' },
              ...others.map((o) => ({ label: o.name, icon: <DashIcon name="moveRight" />, onSelect: () => moveWidgetsToTab(t.id, ids, o.id) })),
            ]
          : []),
        { kind: 'sep' },
        ...(isLocked
          ? [{ label: 'Unlock the layout to move or remove', icon: <DashIcon name="unlock" />, shortcut: 'L', onSelect: () => setLocked(false) }]
          : [
              {
                label: many ? `Remove ${ids.length} widgets` : 'Remove',
                icon: <DashIcon name="trash" />,
                danger: true,
                shortcut: 'Delete',
                onSelect: () => removeKeepingFocus(t.id, ids),
              },
            ]),
      ];
      setMenu({ x: at.clientX, y: at.clientY, items, label: 'Widget actions' });
    },
    [openSettings],
  );

  // ---------------------------------------------------------------------------------------- layout actions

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
      message:
        'Your tabs are replaced by the default Setup, Autonomous, TeleOp, Testing, and Tuning tabs, sized for this window. They have cards for what the connected robot sends, and Kinetic adds cards when the robot sends more (a camera, choosers, a shooter, or a Limelight). Ctrl+Z undoes it.',
      okLabel: 'Reset layout',
      danger: true,
    });
    if (ok) applyDefaultLayout();
  };

  /**
   * Replaces the tabs with the default layout (one undo step).  makeDefaultLayout() picks the cards for what the
   * connected robot sends and remembers the result as untouched, so cards for mechanisms the robot sends later are
   * added by themselves (widgetFactory.adaptLayoutToRobot).
   */
  const applyDefaultLayout = () => replaceLayout(makeDefaultLayout());

  const clearCurrentTab = async () => {
    const t = activeTab();
    if (!t) return;
    if (!t.widgets.length) {
      notify('This tab is already empty.', 'info', { timeoutMs: 1800 });
      return;
    }
    if (!ensureUnlocked('clear the tab')) return;
    const ok = await askConfirm({
      title: `Clear the tab "${t.name}"?`,
      message: `Its ${t.widgets.length} widget${t.widgets.length === 1 ? ' is' : 's are'} removed. The tab itself stays. Ctrl+Z undoes it.`,
      okLabel: 'Clear tab',
      danger: true,
    });
    if (ok) clearTab(t.id);
  };

  const newTab = async () => {
    const name = await askText({
      title: 'New tab',
      label: 'Tab name',
      initial: `Tab ${useLayout.getState().layout.tabs.length + 1}`,
      okLabel: 'Add tab',
      validate: (v) => (v.trim() ? null : 'Type a name.'),
    });
    if (name) addTab(name.trim());
  };

  const paste = () => {
    const t = activeTab();
    if (t && ensureUnlocked('paste widgets')) pasteWidgets(t.id);
  };

  const toggleLock = () => {
    const next = !useLayout.getState().locked;
    setLocked(next);
    notify(next ? 'Layout locked. Widgets stay where they are; controls still work.' : 'Layout unlocked. Drag title bars to move, edges to resize.', 'info', {
      timeoutMs: 2200,
    });
  };

  // ---------------------------------------------------------------------------------------- menus

  const menus: MenuDef[] = [
    {
      id: 'layout',
      label: 'Layout',
      items: () => [
        { kind: 'title', label: `Layout "${layoutName}"` },
        { label: 'Open from a file…', icon: <DashIcon name="folder" />, shortcut: 'Ctrl+O', desc: 'A layout JSON file on this laptop', onSelect: () => void openLayoutFile() },
        { label: 'Save now', icon: <DashIcon name="save" />, shortcut: 'Ctrl+S', desc: 'Layouts also save by themselves', onSelect: () => void saveNow(false) },
        { label: 'Save a copy as a file…', icon: <DashIcon name="export" />, shortcut: 'Ctrl+Shift+S', onSelect: () => void exportLayoutFile() },
        { kind: 'sep' },
        {
          label: 'Download from robot…',
          icon: <DashIcon name="fromRobot" />,
          shortcut: 'Ctrl+D',
          desc: 'Overwrite matching tabs, merge, or full reload',
          onSelect: () => setLoadRobot(true),
        },
        { label: 'Upload to robot', icon: <DashIcon name="toRobot" />, desc: 'Other laptops can then download it', onSelect: () => void saveLayoutToRobot() },
        { kind: 'sep' },
        { label: 'Import tabs from a file…', icon: <DashIcon name="import" />, onSelect: () => void importTabs() },
        { label: 'Manage layouts…', icon: <DashIcon name="list" />, desc: 'Named layouts, in Settings', onSelect: () => navigate('settings', { section: 'layouts', tab: 'layouts' }) },
        { kind: 'sep' },
        { label: 'Reset to the default layout…', icon: <DashIcon name="reset" />, danger: true, onSelect: () => void resetDefault() },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: () => [
        { label: 'Undo', icon: <DashIcon name="undo" />, shortcut: 'Ctrl+Z', disabled: !canUndo, onSelect: undo },
        { label: 'Redo', icon: <DashIcon name="redo" />, shortcut: 'Ctrl+Y', disabled: !canRedo, onSelect: redo },
        { kind: 'sep' },
        {
          label: 'Copy selected widgets',
          icon: <DashIcon name="copy" />,
          shortcut: 'Ctrl+C',
          disabled: !selection.length,
          onSelect: () => tab && copyWidgets(tab.id, selection),
        },
        { label: 'Paste widgets', icon: <DashIcon name="duplicate" />, shortcut: 'Ctrl+V', disabled: !hasClipboard, onSelect: paste },
        {
          label: 'Select all widgets',
          icon: <DashIcon name="selectAll" />,
          shortcut: 'Ctrl+A',
          disabled: locked || !tab?.widgets.length,
          onSelect: () => tab && setSelection(tab.widgets.map((w) => w.id)),
        },
        { kind: 'sep' },
        { label: 'Lock layout', text: 'Lock layout', shortcut: 'L', desc: 'No moving or resizing; widgets keep working', checked: locked, onSelect: toggleLock },
        { kind: 'sep' },
        { label: 'New tab…', icon: <DashIcon name="plus" />, onSelect: () => void newTab() },
        { label: 'Clear this tab…', icon: <DashIcon name="trash" />, danger: true, disabled: !tab?.widgets.length, onSelect: () => void clearCurrentTab() },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: () => [
        { kind: 'title', label: 'Side panel' },
        { label: 'Topics', text: 'Topics', shortcut: 'T', checked: panelShown && panelTab === 'topics', onSelect: () => togglePanelTab('topics') },
        { label: 'Widgets', text: 'Widgets', shortcut: 'A', checked: panelShown && panelTab === 'widgets', onSelect: () => togglePanelTab('widgets') },
        { kind: 'sep' },
        { label: 'Show grid', text: 'Show grid', checked: showGrid, onSelect: () => setShowGrid(!showGrid) },
        { kind: 'title', label: 'Grid size' },
        ...GRID_SIZES.map((px) => ({
          label: `${GRID_SIZE_LABELS[px]} · ${px} px`,
          text: GRID_SIZE_LABELS[px],
          checked: gridSize === px,
          onSelect: () => setGridSize(px),
        })),
        { kind: 'sep' },
        {
          label: 'Auto tabs',
          text: 'Auto tabs',
          desc: 'Tabs follow the robot: Setup, Autonomous, TeleOp, or Testing opens with the OpMode',
          checked: autoSwitch,
          onSelect: () => setAutoSwitch(!autoSwitch),
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: () => [
        { label: 'Keyboard shortcuts', icon: <DashIcon name="keyboard" />, shortcut: '?', onSelect: () => setShowShortcuts(true) },
        { label: 'Dashboard guide', icon: <DashIcon name="book" />, desc: 'Tabs, cards, layouts, and the robot', onSelect: () => void openGuide('dashboard.md') },
        { label: 'Widget reference', icon: <DashIcon name="widgets" />, desc: 'What every widget shows and needs', onSelect: () => void openGuide('widgets.md') },
        { label: 'Show the getting-started tip', icon: <DashIcon name="help" />, desc: 'Move, resize, and bind a widget', onSelect: showGettingStartedTip },
        { kind: 'sep' },
        { label: 'About Kinetic', icon: <DashIcon name="info" />, onSelect: () => setShowAbout(true) },
      ],
    },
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
      } else if (ctrl && k === 'c' && st.selection.length && t && !hasTextSelection()) {
        // Highlighted text (in a Log or Telemetry widget, say) is copied by the browser as usual.
        e.preventDefault();
        copyWidgets(t.id, st.selection);
      } else if (ctrl && k === 'v' && t) {
        e.preventDefault();
        if (ensureUnlocked('paste widgets')) pasteWidgets(t.id);
      } else if (ctrl && k === 'a' && !st.locked && t && !hasTextSelection()) {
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
      } else if (k === 'e' || k === 'l') {
        e.preventDefault();
        const next = !st.locked;
        setLocked(next);
        notify(next ? 'Layout locked. Press L to unlock it.' : 'Layout unlocked. Drag title bars to move, edges to resize.', 'info', { timeoutMs: 1800 });
      } else if (k === 't') {
        e.preventDefault();
        live.current.togglePanelTab('topics');
      } else if (k === 'a') {
        e.preventDefault();
        live.current.togglePanelTab('widgets', true);
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !st.locked && st.selection.length && t) {
        e.preventDefault();
        removeKeepingFocus(t.id, st.selection);
      } else if (e.key === 'Escape') {
        if (st.selection.length) setSelection([]);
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
    ? 'Off: tabs change only when you pick one.'
    : pausedKey
      ? 'Paused: you picked a tab by hand. Tabs follow the robot again when the next OpMode starts or stops.'
      : autoTarget
        ? `On: the "${autoTarget.name}" tab opens for the current robot state.`
        : 'On: right-click a tab to choose when it opens (Autonomous, TeleOp, Testing, or Setup).';
  const autoPaused = !!pausedKey && autoSwitch;

  if (!loaded) {
    return (
      <div className="dash">
        <div className="dash-loading" role="status">
          <span className="spinner lg" />
          <div>Loading the dashboard layout…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="dash">
      <div className="dash-menubar">
        <MenuBar menus={menus} />
        <span className="dash-sep" aria-hidden />
        <button
          className="dash-layout-chip"
          onClick={() => navigate('settings', { section: 'layouts', tab: 'layouts' })}
          title={`Layout "${layoutName}". Click to manage named layouts in Settings.`}
        >
          <DashIcon name="layout" size={14} />
          <span className="truncate">{layoutName}</span>
        </button>
        <span className={`dash-save${dirty ? ' saving' : ''}`} aria-live="polite" title={dirty ? 'Saving your changes' : 'Every change is saved on this laptop'}>
          {dirty ? <span className="spinner" /> : <DashIcon name="check" size={13} />}
          <span className="dash-save-text">{dirty ? 'Saving…' : 'Saved'}</span>
        </span>
        <span className="spacer" />
        <div className="dash-tools" role="group" aria-label="Dashboard tools">
          <span className={`dash-auto${autoPaused ? ' paused' : ''}`}>
            <Switch
              checked={autoSwitch}
              onChange={setAutoSwitch}
              // The name starts with the visible label and keeps working when the label is hidden (narrow windows).
              ariaLabel={autoPaused ? 'Auto tabs, paused' : 'Auto tabs'}
              title={`Tabs follow the robot. ${autoTitle}`}
              label={
                <>
                  {autoPaused && (
                    // Stays visible below 1320 px, so "paused" is never shown by the amber color alone.
                    <span className="dash-auto-pause" aria-hidden>
                      <DashIcon name="pause" size={12} />
                    </span>
                  )}
                  <span className="dash-tool-label" aria-hidden>
                    Auto tabs{autoPaused ? <span className="dash-auto-paused"> · paused</span> : null}
                  </span>
                </>
              }
            />
          </span>
          <button
            className={`btn small dash-lock${locked ? ' is-locked' : ''}`}
            aria-pressed={locked}
            onClick={toggleLock}
            title={locked ? 'The layout is locked: widgets cannot be moved or resized. Click to unlock (L).' : 'Lock the layout so nothing moves by accident (L)'}
          >
            <DashIcon name={locked ? 'lock' : 'unlock'} />
            <span className="dash-tool-label">{locked ? 'Locked' : 'Lock layout'}</span>
          </button>
          <button className="btn small ghost icon" onClick={() => navigate('settings')} aria-label="Settings" title="Settings">
            <DashIcon name="gear" />
          </button>
          <button className="btn small primary dash-add" onClick={() => openPanel('widgets', true)} title="Add a widget to this tab (A)">
            <DashIcon name="plus" />
            <span>Add widget</span>
          </button>
          <button
            className={`btn small ghost icon dash-panel-toggle${panelShown ? ' active' : ''}`}
            aria-pressed={panelShown}
            aria-label={panelShown ? 'Hide the side panel' : 'Show the side panel'}
            title={panelShown ? 'Hide the side panel (T)' : 'Show the side panel: Topics and Widgets (T)'}
            onClick={() => (panelShown ? closePanel() : openPanel(panelTab))}
          >
            <DashIcon name="panel" />
          </button>
        </div>
      </div>

      <div className="dash-body">
        <div className={`dash-canvas${locked ? ' locked' : ''}`}>
          <TabBar />
          {tab ? (
            <div className="dash-grid-area" key={tab.id} id={DASH_GRID_PANEL_ID} role="tabpanel" aria-labelledby={dashTabId(tab.id)}>
              <Grid
                tab={tab}
                locked={locked}
                onSettings={openSettings}
                onContextMenu={widgetMenu}
                transformScale={cssZoom}
                onAddWidget={() => openPanel('widgets', true)}
                onShowTopics={() => openPanel('topics', true)}
                onWidgetCreated={onWidgetCreated}
              />
              {!locked && selection.length > 0 && (
                <div className="dash-selection" role="group" aria-label="Selected widgets">
                  <span className="dash-selection-count">
                    {selection.length} selected
                  </span>
                  <button className="btn small ghost" onClick={() => duplicateWidgets(tab.id, selection)} title="Duplicate the selected widgets">
                    <DashIcon name="duplicate" /> Duplicate
                  </button>
                  <button className="btn small ghost" onClick={() => copyWidgets(tab.id, selection)} title="Copy the selected widgets (Ctrl+C)">
                    <DashIcon name="copy" /> Copy
                  </button>
                  <button className="btn small ghost dash-selection-remove" onClick={() => removeKeepingFocus(tab.id, selection)} title="Remove the selected widgets (Delete)">
                    <DashIcon name="trash" /> Remove
                  </button>
                  <button className="btn small ghost icon" onClick={() => setSelection([])} aria-label="Clear the selection" title="Clear the selection (Esc)">
                    <DashIcon name="close" size={14} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="dash-grid-area">
              <div className="empty dash-no-tabs">
                <div className="empty-icon" aria-hidden>
                  <DashIcon name="layout" size={26} />
                </div>
                <div className="empty-title">This layout has no tabs</div>
                <p className="empty-hint">Add a tab to start a dashboard, or bring back the default Setup, Autonomous, TeleOp, Testing, and Tuning tabs.</p>
                <div className="empty-actions">
                  <button className="btn primary" onClick={() => void newTab()}>
                    <DashIcon name="plus" /> Add a tab
                  </button>
                  <button className="btn" onClick={applyDefaultLayout}>
                    <DashIcon name="reset" /> Use the default layout
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        {panelOpen && (
          <SidePanel
            tab={panelTab}
            onTab={setPanelTab}
            width={panelWidth}
            onWidth={setPanelWidth}
            closing={panelClosing}
            onClose={closePanel}
            onAddWidget={addWidgetOfType}
            focusKey={focusKey}
          />
        )}
      </div>

      {settingsFor && <WidgetSettingsModal tabId={settingsFor.tabId} widgetId={settingsFor.id} onClose={() => setSettingsFor(null)} />}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} minWidth={250} />}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
      {showAbout && <AboutModal onClose={() => setShowAbout(false)} />}
      {loadRobot && <LoadFromRobotModal onClose={() => setLoadRobot(false)} />}
    </div>
  );
}
