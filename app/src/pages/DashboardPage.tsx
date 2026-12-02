// Dashboard page: tabs of cards (widgets) bound to live robot topics.  Cards move by their title bar and resize from
// any edge while the layout is unlocked.  Page structure:
//   menu bar   Layout / Edit / View / Help menus, the layout name and save state, then the tools: Auto tabs, Lock
//              layout, Settings, Add widget, and the side panel toggle
//   canvas     the purple tab strip on top of the widget grid
//   side panel Topics and Widgets tabs (hideable, resizable)
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WidgetInstance } from '../dashboard/types';
import { widgetDef } from '../dashboard/registry';
import {
  LIST_LAYOUT_TYPE,
  activeTab,
  addWidgetAuto,
  clearTab,
  copyWidgets,
  duplicateWidgets,
  ensureLayoutLoaded,
  ensureUnlocked,
  importTabsJson,
  moveWidgetsToTab,
  pasteWidgets,
  removeWidgetsAnimated,
  replaceLayout,
  resizeWidget,
  selectTab,
  setAutoSwitch,
  setLocked,
  setSelection,
  useGridSizeSetting,
  useLayout,
  useLayoutLocked,
  useShowGrid,
} from '../dashboard/layoutStore';
import { Grid } from '../dashboard/Grid';
import { DASH_GRID_PANEL_ID, TabBar, dashTabId, promptNewTab } from '../dashboard/TabBar';
import { scrollBehavior } from '../lib/a11y';
import { SidePanel } from '../dashboard/SidePanel';
import { MenuBar } from '../dashboard/MenuBar';
import { DashIcon } from '../dashboard/icons';
import type { MenuAnchor } from '../dashboard/WidgetFrame';
import { AboutModal, LoadFromRobotModal, ShortcutsModal, WidgetSettingsModal } from '../dashboard/dialogs';
import { fittingWidgets, makeDefaultLayout, makeInstance, makeListLayout, showAsConfig, topicInfoFor, widgetTopics } from '../dashboard/widgetFactory';
import { modeForOpMode } from '../dashboard/robotEvents';
import { buildDashMenus } from '../dashboard/dashMenus';
import { useDashShortcuts, type DashShortcutActions } from '../dashboard/useDashShortcuts';
import { useSidePanelState } from '../dashboard/useSidePanelState';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { Switch } from '../components/Switch';
import { askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { openTextFile } from '../lib/files';
import { useUiScale } from '../lib/uiScale';
import { useRobot } from '../robot/store';
import { navigate } from '../lib/nav';
import { readLS, writeLS } from '../lib/storage';
import '../dashboard/dashboard.css';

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

  const { panelOpen, panelClosing, panelShown, panelTab, panelWidth, focusKey, setPanelTab, setPanelWidth, openPanel, closePanel, togglePanelTab } =
    useSidePanelState();
  const [settingsFor, setSettingsFor] = useState<{ tabId: string; id: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [loadRobot, setLoadRobot] = useState(false);

  useEffect(() => {
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  // First use: one short tip on moving, resizing, and binding widgets (only while the layout can be changed).
  useEffect(() => {
    if (loaded && !locked && readLS(DASH_TIP_KEY) !== '1') showGettingStartedTip();
  }, [loaded, locked]);

  // If the stored active tab vanished, show the first one.
  useEffect(() => {
    if (loaded && tabs.length && !tabs.some((t) => t.id === activeId)) selectTab(tabs[0].id, false);
  }, [loaded, tabs, activeId]);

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
    const def = widgetDef(type);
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
                  const next = showAsConfig(c.def, topicInfoFor(topics[0]), inst);
                  resizeWidget(t.id, inst.id, next.w, next.h, { type: c.def.type, config: next.config });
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

  const menus = buildDashMenus({
    layoutName,
    tab,
    selection,
    canUndo,
    canRedo,
    hasClipboard,
    locked,
    panelShown,
    panelTab,
    showGrid,
    gridSize,
    autoSwitch,
    togglePanelTab,
    setShowGrid,
    setGridSize,
    paste,
    toggleLock,
    importTabs,
    resetDefault,
    clearCurrentTab,
    openLoadRobot: () => setLoadRobot(true),
    openShortcuts: () => setShowShortcuts(true),
    openAbout: () => setShowAbout(true),
    showGettingStartedTip,
  });

  // ---------------------------------------------------------------------------------------- shortcuts
  // The keyboard handler is installed once; it reads the latest page through this ref.
  const live = useRef<DashShortcutActions>(null!);
  live.current = {
    togglePanelTab,
    openLoadRobot: () => setLoadRobot(true),
    openShortcuts: () => setShowShortcuts(true),
    paste,
    removeWidgets: removeKeepingFocus,
  };
  useDashShortcuts(live);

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
                  <button className="btn primary" onClick={() => void promptNewTab()}>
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
