// Dashboard page: tabs of cards (widgets) bound to live robot topics.  Cards move by their title bar and resize from
// any edge while the layout is unlocked.  Page structure:
//   title bar  (the app's, shell/titlebar) the page's File / Edit / View / Help items, the layout name in the center,
//              and the Add widget quick action, all through useTitleBarContribution
//   canvas     the purple tab strip (tabs, then the tools: Auto tabs, Lock, Saved, and the side-panel toggle) on top
//              of the widget grid
//   side panel Topics and Widgets tabs (hideable, resizable)
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { WidgetInstance } from '../dashboard/types';
import { widgetDef } from '../dashboard/registry';
import {
  LIST_LAYOUT_TYPE,
  activeTab,
  addWidgetAuto,
  clearLayout,
  clearTab,
  copyWidgets,
  duplicateWidgets,
  ensureLayoutLoaded,
  ensureUnlocked,
  importTabsJson,
  layoutWidgetCount,
  moveWidgetsToTab,
  pasteWidgets,
  removeWidgetsAnimated,
  replaceLayout,
  resizeWidget,
  selectTab,
  setAutoSwitch,
  setLocked,
  setSelection,
  toggleLocked,
  useFitToWindow,
  useGridSizeSetting,
  useLayout,
  useLayoutLocked,
  useShowGrid,
} from '../dashboard/layoutStore';
import { Grid } from '../dashboard/Grid';
import { DASH_GRID_PANEL_ID, TabBar, dashTabId, promptNewTab, useDashToolsLevel } from '../dashboard/TabBar';
import { scrollBehavior } from '../lib/a11y';
import { SidePanel } from '../dashboard/SidePanel';
import { useTitleBarContribution } from '../shell/titlebar/titlebarStore';
import { Icon } from '../components/icons';
import { DashIcon } from '../dashboard/icons';
import type { MenuAnchor } from '../dashboard/WidgetFrame';
import { LoadFromRobotModal, ShortcutsModal, WidgetSettingsModal } from '../dashboard/dialogs';
import {
  currentLayoutLoadedUntouched,
  fittingWidgets,
  makeDefaultLayout,
  makeInstance,
  makeListLayout,
  showAsConfig,
  topicInfoFor,
  widgetTopics,
} from '../dashboard/widgetFactory';
import { carryRoles } from '../dashboard/roleBind';
import { autoTabMode, waitsForStart } from '../dashboard/robotEvents';
import { dashMenuContribution, saveStateText } from '../dashboard/dashMenus';
import { NewDefaultsOffer, openDefaultsAsNewLayout } from '../dashboard/NewDefaultsDialog';
import { ProjectLayoutOffer } from '../dashboard/ProjectLayoutOffer';
import { FirstRunCard } from '../dashboard/FirstRunCard';
import { useDashShortcuts, type DashShortcutActions } from '../dashboard/useDashShortcuts';
import { useSidePanelState } from '../dashboard/useSidePanelState';
import { PopupMenu, type MenuEntry } from '../components/Menu';
import { Switch } from '../components/Switch';
import { askConfirm } from '../components/Modal';
import { closePageToasts, dismissToast, notify, notifyError } from '../components/toast';
import { openTextFile } from '../lib/files';
import { shortcutLabel } from '../lib/platform';
import { useFirstRunCard } from '../lib/firstRun';
import { useNav } from '../lib/nav';
import { plural } from '../lib/text';
import { useUiScale } from '../lib/uiScale';
import { useRobot } from '../robot/store';
import { readLS, removeLS, writeLS } from '../lib/storage';
import { KineticLoader } from '../components/brand/KineticMark';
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
/** How long the tip stays on screen. */
const DASH_TIP_MS = 30000;
/** The tip on screen (its toast id and when it showed), so a layout from the robot or a file can take it away. */
let tipShown: { id: number; at: number } | null = null;

/** The one-time tip: how to move, resize, and bind a widget (the default layout is full, so no empty-tab hint shows). */
function showGettingStartedTip() {
  writeLS(DASH_TIP_KEY, '1');
  const id = notify(
    'Drag a title bar to move a card, or an edge or corner to resize it. The gear on a title bar picks its robot value. Press A for cards and T for topics.',
    'info',
    {
      title: 'Getting started',
      timeoutMs: DASH_TIP_MS,
      page: 'dashboard',
      action: {
        label: 'Got it',
        // Dismissed by the user: a layout from the robot or a file does not bring it back.
        onClick: () => {
          tipShown = null;
        },
      },
    },
  );
  tipShown = { id, at: Date.now() };
}

/**
 * The selected cards' actions (Duplicate, Copy, Remove, and clear), docked in the tab strip's tools while a selection
 * exists, so they never cover a card at any Fit to window scale (user 2026-12-18).  From fit level 2 the three actions
 * are icons, named by aria-label with the words they show at the other levels.
 */
function SelectionTools(p: { count: number; onDuplicate(): void; onCopy(): void; onRemove(): void; onClear(): void }) {
  const iconOnly = useDashToolsLevel() >= 2;
  const cls = `dash-stool${iconOnly ? ' icon-only' : ''}`;
  return (
    <div className="dash-selection" role="group" aria-label="Selected cards">
      <span className="dash-selection-count">{p.count} selected</span>
      <button type="button" className={cls} onClick={p.onDuplicate} aria-label={iconOnly ? 'Duplicate' : undefined} title="Duplicate the selected cards">
        <DashIcon name="duplicate" />
        {!iconOnly && 'Duplicate'}
      </button>
      <button type="button" className={cls} onClick={p.onCopy} aria-label={iconOnly ? 'Copy' : undefined} title={`Copy the selected cards (${shortcutLabel('Ctrl+C')})`}>
        <DashIcon name="copy" />
        {!iconOnly && 'Copy'}
      </button>
      <button type="button" className={cls} onClick={p.onRemove} aria-label={iconOnly ? 'Remove' : undefined} title="Remove the selected cards (Delete)">
        <DashIcon name="trash" />
        {!iconOnly && 'Remove'}
      </button>
      <button type="button" className="dash-stool icon-only" onClick={p.onClear} aria-label="Clear the selection" title="Clear the selection (Esc)">
        <DashIcon name="close" size={14} />
      </button>
    </div>
  );
}

/**
 * The tools at the right end of the tab strip: the selected cards' actions (while a selection exists), Auto tabs, Lock,
 * the save state, and the side-panel toggle.  They give way by the strip's fit level (TabBar, TITLEBAR-SPEC section
 * 4.3) instead of clipping: 1 makes Lock icon-only, 2 makes the save state and the selection's actions icons ("Not saved"
 * keeps its words at every level), and 3 drops the Auto tabs label (the switch and the pause mark stay).  While Auto tabs is paused (a tab picked by hand
 * during an OpMode) a Resume button beside it, at every level, turns it back on at once.
 */
function DashTools(p: {
  selection?: ReactNode;
  locked: boolean;
  dirty: boolean;
  saveFailed: boolean;
  notKept: boolean;
  changedElsewhere: boolean;
  autoSwitch: boolean;
  autoPaused: boolean;
  autoTitle: string;
  panelShown: boolean;
  onResumeAuto(): void;
  onToggleLock(): void;
  onTogglePanel(): void;
}) {
  const level = useDashToolsLevel();
  const lockIconOnly = level >= 1;
  const notSaved = p.dirty && p.saveFailed;
  const saveIconOnly = level >= 2 && !notSaved;
  const autoLabel = level < 3;
  const saveText = saveStateText(p.dirty, p.saveFailed);
  const autoRef = useRef<HTMLSpanElement>(null);
  const resume = () => {
    p.onResumeAuto();
    // The button leaves with the pause: the focus goes to the Auto tabs switch beside it, not to the page.
    autoRef.current?.querySelector('input')?.focus();
  };
  return (
    <>
      {p.selection}
      <span ref={autoRef} className={`dash-auto${p.autoPaused ? ' paused' : ''}`}>
        <Switch
          checked={p.autoSwitch}
          onChange={setAutoSwitch}
          // The name starts with the visible label; without the label it says what the switch is in full.
          ariaLabel={autoLabel ? (p.autoPaused ? 'Auto tabs, paused' : 'Auto tabs') : p.autoPaused ? 'Automatic tabs, paused' : 'Automatic tabs'}
          title={`Tabs follow the robot. ${p.autoTitle}`}
          label={
            p.autoPaused || autoLabel ? (
              <>
                {p.autoPaused && (
                  // Stays at every level, so "paused" is never shown by the amber color alone.
                  <span className="dash-auto-pause" aria-hidden>
                    <DashIcon name="pause" size={12} />
                  </span>
                )}
                {autoLabel && (
                  <span className="dash-tool-label" aria-hidden>
                    Auto tabs{p.autoPaused ? <span className="dash-auto-paused"> · Paused</span> : null}
                  </span>
                )}
              </>
            ) : undefined
          }
        />
      </span>
      {p.autoPaused && (
        <button type="button" className="dash-stool dash-auto-resume fade-in" aria-label="Resume automatic tabs" title="Tabs follow the robot again now" onClick={resume}>
          Resume
        </button>
      )}
      <button
        type="button"
        className={`dash-stool dash-lock${lockIconOnly ? ' icon-only' : ''}`}
        aria-pressed={p.locked}
        aria-label={lockIconOnly ? (p.locked ? 'Unlock the layout' : 'Lock the layout') : undefined}
        onClick={p.onToggleLock}
        title={p.locked ? 'The layout is locked: cards cannot be moved or resized. Click to unlock (L).' : 'Lock the layout so nothing moves by accident (L)'}
      >
        <DashIcon name={p.locked ? 'lock' : 'unlock'} />
        {!lockIconOnly && <span className="dash-tool-label">{p.locked ? 'Locked' : 'Lock layout'}</span>}
      </button>
      {/* Screen readers hear the save state from the page's own status line (DashboardPage), so this copy is hidden
          from them and, at level 2, has no text at all (a visually hidden word here would sit off-center in the row). */}
      <span
        className={`dash-save${notSaved ? ' failed' : ''}`}
        aria-hidden
        title={notSaved && p.changedElsewhere ? 'Another window changed this layout, so your changes here are not saved. Reload the page to get that version, or save yours under another name in Settings > Layouts.' : notSaved ? `Kinetic could not save your changes. ${p.notKept ? 'It tries again, but closing it before that works loses them.' : 'It keeps them on this laptop and tries again.'}` : p.dirty ? 'Saving your changes' : 'Every change is saved on this laptop'}
      >
        {notSaved ? <DashIcon name="warning" size={13} /> : p.dirty ? <span className="spinner" /> : <DashIcon name="check" size={13} />}
        {!saveIconOnly && <span className="dash-save-text">{saveText}</span>}
      </span>
      <button
        type="button"
        className="dash-stool icon-only dash-panel-toggle"
        aria-pressed={p.panelShown}
        aria-label={p.panelShown ? 'Hide the side panel' : 'Show the side panel'}
        title={p.panelShown ? 'Hide the side panel (T)' : 'Show the side panel: Topics and Cards (T)'}
        onClick={p.onTogglePanel}
      >
        <DashIcon name="panel" />
      </button>
    </>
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
  const saveFailed = useLayout((s) => s.saveFailed);
  const notKept = useLayout((s) => s.notKept);
  const changedElsewhere = useLayout((s) => s.changedElsewhere);
  const canUndo = useLayout((s) => s.undoStack.length > 0);
  const canRedo = useLayout((s) => s.redoStack.length > 0);
  const hasClipboard = useLayout((s) => !!s.clipboard?.length);
  const locked = useLayoutLocked();
  const [showGrid, setShowGrid] = useShowGrid();
  const [gridSize, setGridSize] = useGridSizeSetting();
  const [fitToWindow, setFitToWindow] = useFitToWindow();
  // The CSS zoom on <html> (1 in the desktop app, which zooms the whole page instead): what pointer math divides by.
  const cssZoom = useUiScale((s) => s.cssZoom);
  const tab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  const { panelOpen, panelClosing, panelShown, panelTab, panelWidth, focusKey, setPanelTab, setPanelWidth, openPanel, closePanel, togglePanelTab } =
    useSidePanelState();
  const [settingsFor, setSettingsFor] = useState<{ tabId: string; id: string; added?: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[]; label: string } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [loadRobot, setLoadRobot] = useState(false);

  useEffect(() => {
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  // First use: one short tip on moving, resizing, and binding widgets (only while the layout can be changed).  A layout
  // exactly as it came from the robot or a file gets no tip until the user edits it, and a tip still on screen when such
  // a layout arrives goes away (and comes back after the first edit).  Checked after every layout change: the
  // origin is recorded right after the layout is applied.
  // It waits while the setup card shows: one first-run hint at a time.
  const layoutNow = useLayout((s) => s.layout);
  const settingUp = useFirstRunCard();
  useEffect(() => {
    if (!loaded || settingUp) return;
    const onScreen = !!tipShown && Date.now() - tipShown.at < DASH_TIP_MS;
    const unseen = readLS(DASH_TIP_KEY) !== '1';
    if (!onScreen && !(unseen && !locked)) return;
    if (currentLayoutLoadedUntouched()) {
      if (onScreen && tipShown) {
        dismissToast(tipShown.id);
        removeLS(DASH_TIP_KEY);
      }
      tipShown = null;
      return;
    }
    if (unseen && !locked) showGettingStartedTip();
  }, [loaded, locked, layoutNow, settingUp]);

  // The Dashboard's tips stay on the Dashboard.  (Checked, because React's development mode also runs this cleanup once
  // while the page stays open.)
  useEffect(
    () => () => {
      if (useNav.getState().page === 'dashboard') return;
      closePageToasts('dashboard');
      tipShown = null;
    },
    [],
  );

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
    if (!t || !ensureUnlocked('add cards')) return;
    if (type === LIST_LAYOUT_TYPE) {
      const inst = addWidgetAuto(t.id, makeListLayout());
      notify('List layout added. Drop cards or topics onto it to stack them.', 'ok', { timeoutMs: 2600 });
      revealWidget(inst.id);
      return;
    }
    const def = widgetDef(type);
    if (!def) return;
    const inst = addWidgetAuto(t.id, makeInstance(def));
    revealWidget(inst.id);
    // Most widgets need a topic: open their settings right away.
    if (def.settings) setSettingsFor({ tabId: t.id, id: inst.id, added: true });
    else notify(`${def.name} added.`, 'ok', { timeoutMs: 1600 });
  };

  /** The settings of a card that was just added closed without Save: the card goes too (one undo step). */
  const cancelSettings = () => {
    if (settingsFor?.added) removeWidgetsAnimated(settingsFor.tabId, [settingsFor.id]);
    setSettingsFor(null);
  };

  /** A widget was dropped from the Widgets tab onto the grid. */
  const onWidgetCreated = useCallback((inst: WidgetInstance) => {
    const t = activeTab();
    if (t && inst.type !== LIST_LAYOUT_TYPE && widgetDef(inst.type)?.settings) setSettingsFor({ tabId: t.id, id: inst.id, added: true });
  }, []);

  const widgetMenu = useCallback(
    (at: MenuAnchor, inst: WidgetInstance) => {
      const t = activeTab();
      if (!t) return;
      const st = useLayout.getState();
      const isLocked = st.locked;
      const ids = st.selection.includes(inst.id) ? st.selection : [inst.id];
      const many = ids.length > 1;
      // Show as is listed from what the card shows (its automatic topics resolved), so a role-bound card offers it too.
      const topics = widgetTopics(inst, useRobot.getState().topics);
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
                icon: c.def.icon && <Icon name={c.def.icon} />,
                onSelect: () => {
                  // Grows only when the new type needs more room, and only into free cells (one undo step).
                  const next = showAsConfig(c.def, topicInfoFor(topics[0]), inst);
                  // The new card keeps finding its data by itself (its role binds move to the new type's keys).
                  resizeWidget(t.id, inst.id, next.w, next.h, { type: c.def.type, config: carryRoles(inst.config, next.config, c.def) });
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
      setMenu({ x: at.clientX, y: at.clientY, items, label: 'Card actions' });
    },
    [openSettings],
  );

  // ---------------------------------------------------------------------------------------- layout actions

  const importTabs = async () => {
    try {
      const f = await openTextFile([{ name: 'Tab or layout JSON', extensions: ['json'] }]);
      if (!f) return;
      const n = importTabsJson(f.text);
      notify(`Imported ${plural(n, 'tab')}.`, 'ok');
    } catch (e) {
      notifyError('Import failed', e);
    }
  };

  const resetDefault = async () => {
    const ok = await askConfirm({
      title: 'Reset to the default layout?',
      message:
        `Your tabs are replaced by the default Setup, Autonomous, TeleOp, Testing, and Tuning tabs, sized for this window. Each card finds its data by what it means, so it works with any robot, and a card with nothing to show says how to send it. ${shortcutLabel('Ctrl+Z')} undoes it.`,
      okLabel: 'Reset layout',
      danger: true,
    });
    if (ok) applyDefaultLayout();
  };

  /**
   * Replaces the tabs with the default layout (one undo step).  makeDefaultLayout() remembers the result as the
   * untouched current default, so the Tuning cards for what the robot sends later are added by themselves
   * (widgetFactory.adaptLayoutToRobot).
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
      message: `Its ${plural(t.widgets.length, 'card')} ${t.widgets.length === 1 ? 'is' : 'are'} removed. The tab itself stays. ${shortcutLabel('Ctrl+Z')} undoes it.`,
      okLabel: 'Clear tab',
      danger: true,
    });
    if (ok) clearTab(t.id);
  };

  const paste = () => {
    const t = activeTab();
    if (t && ensureUnlocked('paste cards')) pasteWidgets(t.id);
  };

  /** Empties every tab after a confirmation (one undo step; the tabs stay).  There is no shortcut. */
  const clearWholeLayout = async () => {
    if (!ensureUnlocked('clear the layout')) return;
    const { widgets: n, tabs: m } = layoutWidgetCount(useLayout.getState().layout);
    if (!n) {
      notify('The layout is already empty.', 'info', { timeoutMs: 1800 });
      return;
    }
    const ok = await askConfirm({
      title: 'Clear the whole layout?',
      message: `All ${plural(n, 'card')} on ${plural(m, 'tab')} ${n === 1 ? 'is' : 'are'} removed. The tabs stay. ${shortcutLabel('Ctrl+Z')} undoes it.`,
      okLabel: 'Clear layout',
      danger: true,
    });
    // The lock may have been switched on while the confirmation was open.
    if (ok && ensureUnlocked('clear the layout')) clearLayout();
  };

  const toggleLock = () => {
    const next = toggleLocked();
    notify(next ? 'Layout locked. Cards stay where they are; controls still work.' : 'Layout unlocked. Drag title bars to move, edges to resize.', 'info', {
      timeoutMs: 2200,
    });
  };

  // ---------------------------------------------------------------------------------------- title bar

  const layoutWidgets = useLayout((s) => layoutWidgetCount(s.layout).widgets);
  const menus = dashMenuContribution({
    layoutName,
    dirty,
    saveFailed,
    tab,
    layoutWidgets,
    selection,
    canUndo,
    canRedo,
    hasClipboard,
    locked,
    panelShown,
    panelTab,
    showGrid,
    gridSize,
    fitToWindow,
    autoSwitch,
    togglePanelTab,
    setShowGrid,
    setGridSize,
    setFitToWindow,
    paste,
    toggleLock,
    importTabs,
    resetDefault,
    openDefaultsAsNew: async () => {
      await openDefaultsAsNewLayout();
    },
    clearCurrentTab,
    clearWholeLayout,
    openLoadRobot: () => setLoadRobot(true),
    openShortcuts: () => setShowShortcuts(true),
    showGettingStartedTip,
  });
  // Registered while the page is mounted (also while the layout loads, so the menus do not jump).
  useTitleBarContribution('dashboard', { ...menus, addWidget: () => openPanel('widgets', true), context: layoutName });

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
  const wantMode = useRobot(autoTabMode);
  const inInit = useRobot(waitsForStart);
  const autoTarget = tabs.find((t) => t.mode === wantMode);
  const autoTitle = !autoSwitch
    ? 'Off: tabs change only when you pick one.'
    : pausedKey
      ? 'Paused: you picked a tab by hand. Tabs follow the robot again with Resume, or when the next OpMode starts or stops.'
      : inInit
        ? 'On: this tab stays open until the OpMode starts.'
      : wantMode == null
        ? 'On: this tab stays open until the robot reports its OpMode again.'
      : autoTarget
        ? `On: the "${autoTarget.name}" tab opens for the current robot state.`
        : 'On: right-click a tab to choose when it opens (Autonomous, TeleOp, Testing, or Setup).';
  const autoPaused = !!pausedKey && autoSwitch;
  // The selected cards' actions show in the tab strip while cards are selected (editing only).
  const showSelection = !locked && selection.length > 0;
  // Resume (the paused chip): Auto tabs follows the robot again at once and opens the tab for the robot's state now, as
  // robotEvents does when the next OpMode starts or stops.
  const resumeAutoTabs = () => {
    useLayout.setState({ autoSwitchPausedKey: null });
    const r = useRobot.getState();
    const l = useLayout.getState();
    const target = l.layout.tabs.find((t) => t.mode === autoTabMode(r));
    if (target && target.id !== l.activeTabId) selectTab(target.id, false);
  };

  if (!loaded) {
    return (
      <div className="dash">
        <div className="dash-loading" role="status">
          <KineticLoader size={32} />
          <div>Loading the dashboard layout…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="dash">
      {/* The save state for screen readers at every tools level (the strip's own copy is visual only). */}
      <span className="sr-only" role="status">
        {saveStateText(dirty, saveFailed)}
      </span>
      <div className="dash-body" style={panelShown ? ({ '--dash-panel-w': `${panelWidth}px` } as CSSProperties) : undefined}>
        <div className={`dash-canvas${locked ? ' locked' : ''}`}>
          <TabBar
            toolsKey={`${locked}|${dirty}|${saveFailed}|${autoSwitch}|${autoPaused}|${panelShown}|${showSelection ? selection.length : 0}`}
            tools={
              <DashTools
                selection={
                  showSelection && tab ? (
                    <SelectionTools
                      count={selection.length}
                      onDuplicate={() => duplicateWidgets(tab.id, selection)}
                      onCopy={() => copyWidgets(tab.id, selection)}
                      onRemove={() => removeKeepingFocus(tab.id, selection)}
                      onClear={() => setSelection([])}
                    />
                  ) : null
                }
                locked={locked}
                dirty={dirty}
                saveFailed={saveFailed}
                notKept={notKept}
                changedElsewhere={changedElsewhere}
                autoSwitch={autoSwitch}
                autoPaused={autoPaused}
                autoTitle={autoTitle}
                panelShown={panelShown}
                onResumeAuto={resumeAutoTabs}
                onToggleLock={toggleLock}
                onTogglePanel={() => (panelShown ? closePanel() : openPanel(panelTab))}
              />
            }
          />
          <FirstRunCard />
          <ProjectLayoutOffer />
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

      {/* The one-time "New default tabs" offer for a layout an older Kinetic made. */}
      <NewDefaultsOffer onReset={resetDefault} />
      {settingsFor && (
        <WidgetSettingsModal tabId={settingsFor.tabId} widgetId={settingsFor.id} onClose={() => setSettingsFor(null)} onCancel={cancelSettings} />
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onClose={() => setMenu(null)} minWidth={250} />}
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
      {loadRobot && <LoadFromRobotModal onClose={() => setLoadRobot(false)} />}
    </div>
  );
}
