// Layouts and tabs as JSON, and merging a layout from elsewhere.
import type { DashboardLayout, DashboardTab } from './types';
import { findFreeSpot, fitLayout, isFree } from './layoutGeometry';
import { parseLayoutJson, validateLayout } from './layoutPersistence';
import { get, getVisibleCols } from './layoutState';
import { commit, noteGrown } from './layoutSaving';
import { cloneTab, cloneWidget, tabById } from './layoutParts';
import { replaceLayout, selectTab } from './layoutTabs';

export function exportLayoutJson(): string {
  return JSON.stringify(get().layout, null, 2);
}

export function exportTabJson(tabId: string): string | null {
  const tab = tabById(tabId);
  if (!tab) return null;
  return JSON.stringify({ kind: 'kinetic-tab', version: 1, tab }, null, 2);
}

/** Imports a tab JSON (or a full layout: every tab is added). Returns the number of tabs added. */
export function importTabsJson(text: string): number {
  const data = parseLayoutJson(text) as { kind?: unknown; tab?: unknown } | null;
  const parsed = data && data.kind === 'kinetic-tab' && data.tab ? validateLayout({ tabs: [data.tab] }) : validateLayout(data);
  const fit = fitLayout(parsed);
  const tabs: DashboardTab[] = fit.layout.tabs;
  noteGrown(fit.grown, fit.moved, false);
  const names = new Set(get().layout.tabs.map((t) => t.name));
  const added = tabs.map((t) => {
    let name = t.name;
    for (let i = 2; names.has(name); i++) name = `${t.name} (${i})`;
    names.add(name);
    const c = cloneTab(t, name);
    // Keep the imported mode only when no tab has it yet.
    if (c.mode && get().layout.tabs.some((x) => x.mode === c.mode)) delete c.mode;
    return c;
  });
  commit((l) => ({ ...l, tabs: [...l.tabs, ...added] }));
  if (added[0]) selectTab(added[0].id, false);
  return added.length;
}

export type MergeMode = 'overwrite' | 'merge' | 'full';

/**
 * Applies a layout from elsewhere (robot, file):
 *   overwrite = tabs with the same name are replaced, others added;  merge = widgets go into free spots of the
 *   same-named tab;  full = the whole layout is replaced.
 */
export function mergeLayout(incoming: DashboardLayout, mode: MergeMode) {
  if (mode === 'full') {
    replaceLayout(incoming);
    return;
  }
  const fit = fitLayout(validateLayout(incoming));
  const inc = fit.layout;
  noteGrown(fit.grown, fit.moved, false);
  commit((l) => {
    const tabs = l.tabs.slice();
    for (const t of inc.tabs) {
      const idx = tabs.findIndex((x) => x.name.toLowerCase() === t.name.toLowerCase());
      if (idx < 0) {
        const c = cloneTab(t);
        if (c.mode && tabs.some((x) => x.mode === c.mode)) delete c.mode;
        tabs.push(c);
      } else if (mode === 'overwrite') {
        // The replaced tab owns its mode (a mode selects one tab), so clear it from the other tabs.
        const m = t.mode ?? tabs[idx].mode;
        tabs[idx] = { ...cloneTab(t), id: tabs[idx].id, mode: m };
        if (m) for (let j = 0; j < tabs.length; j++) if (j !== idx && tabs[j].mode === m) tabs[j] = { ...tabs[j], mode: undefined };
      } else {
        let widgets = tabs[idx].widgets.slice();
        for (const w of t.widgets) {
          const c = cloneWidget(w);
          const spot = isFree(widgets, c) ? { x: c.x, y: c.y } : findFreeSpot(widgets, c.w, c.h, getVisibleCols());
          widgets = [...widgets, { ...c, ...spot }];
        }
        tabs[idx] = { ...tabs[idx], widgets };
      }
    }
    return { ...l, tabs };
  });
}
