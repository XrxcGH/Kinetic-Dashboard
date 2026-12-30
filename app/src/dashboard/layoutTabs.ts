// The tabs: selecting, adding, renaming, moving, and deleting them.
import type { DashboardLayout, DashboardTab, TabMode, WidgetInstance } from './types';
import { writeLS } from '../lib/storage';
import { fitLayout } from './layoutGeometry';
import { ACTIVE_TAB_KEY } from './layoutSettings';
import { uid, validateLayout } from './layoutPersistence';
import { get, LS_AUTOSWITCH, set } from './layoutState';
import { commit, noteGrown } from './layoutSaving';
import { cloneTab, copyPicks, mapTab, markFresh, tabById, withNewIds } from './layoutParts';
import { markSettingUp } from './layoutLock';

/**
 * Replaces every tab (undoable).  Widgets below today's minimum size are enlarged, with a note.  The cards get ids of
 * their own: another layout may have been saved from the same file, and an OpMode pick belongs to one card.
 */
export function replaceLayout(layout: DashboardLayout) {
  const ids = new Map<string, string>();
  const fit = fitLayout(withNewIds(validateLayout(layout), ids));
  copyPicks(ids);
  commit(() => fit.layout);
  const tabs = get().layout.tabs;
  const open = ids.get(get().activeTabId);
  selectTab(tabs.some((t) => t.id === open) ? open! : (tabs[0]?.id ?? ''), false);
  noteGrown(fit.grown, fit.moved, false);
}

export function selectTab(id: string, manual = true, opModeKey: string | null = null) {
  writeLS(ACTIVE_TAB_KEY, id);
  set((s) => ({
    activeTabId: id,
    selection: [],
    // A manual pick while an OpMode is active pauses auto switching until the OpMode changes.
    autoSwitchPausedKey: manual ? opModeKey : s.autoSwitchPausedKey,
  }));
}

export function setAutoSwitch(on: boolean) {
  writeLS(LS_AUTOSWITCH, on ? '1' : '0');
  set({ autoSwitch: on, autoSwitchPausedKey: null });
}

export function addTab(name: string, widgets: WidgetInstance[] = [], mode?: TabMode): string {
  const tab: DashboardTab = { id: uid('tab'), name, widgets };
  if (mode && mode !== 'none') tab.mode = mode;
  // The first tab of a layout with no tabs starts a layout from blank (the faint grid helps until it is locked).
  if (!get().layout.tabs.length) markSettingUp();
  commit((l) => ({ ...l, tabs: [...l.tabs, tab] }));
  selectTab(tab.id, false);
  markFresh(widgets.map((w) => w.id));
  return tab.id;
}

export function renameTab(id: string, name: string) {
  mapTab(id, (t) => ({ ...t, name }));
}

export function setTabMode(id: string, mode: TabMode) {
  commit((l) => {
    const cur = l.tabs.find((t) => t.id === id);
    // Modes are unique per tab, so when this tab already has the mode no other tab needs clearing.
    if (!cur || (cur.mode ?? 'none') === mode) return l;
    return {
      ...l,
      // A mode selects one tab: clear it from any other tab.
      tabs: l.tabs.map((t) => {
        if (t.id === id) return { ...t, mode: mode === 'none' ? undefined : mode };
        if (mode !== 'none' && t.mode === mode) return { ...t, mode: undefined };
        return t;
      }),
    };
  });
}

export function deleteTab(id: string) {
  const tabs = get().layout.tabs;
  const idx = tabs.findIndex((t) => t.id === id);
  commit((l) => ({ ...l, tabs: l.tabs.filter((t) => t.id !== id) }));
  if (get().activeTabId === id) {
    const remaining = get().layout.tabs;
    selectTab(remaining[Math.max(0, idx - 1)]?.id ?? '', false);
  }
}

export function moveTab(id: string, toIndex: number) {
  commit((l) => {
    const from = l.tabs.findIndex((t) => t.id === id);
    const to = Math.max(0, Math.min(l.tabs.length - 1, toIndex));
    if (from < 0 || from === to) return l;
    const tabs = l.tabs.slice();
    const [t] = tabs.splice(from, 1);
    tabs.splice(to, 0, t);
    return { ...l, tabs };
  });
}

export function duplicateTab(id: string) {
  const tab = tabById(id);
  if (!tab) return;
  const copy = cloneTab(tab, `${tab.name} copy`);
  delete copy.mode;
  commit((l) => ({ ...l, tabs: [...l.tabs, copy] }));
  selectTab(copy.id, false);
}
