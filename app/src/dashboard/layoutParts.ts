// Finding, copying, and changing one tab or card of the layout.
import type { DashboardLayout, DashboardTab, WidgetInstance } from './types';
import { OPMODE_PICK_KEY, readLS, writeLS } from '../lib/storage';
import { uid } from './layoutPersistence';
import { get, set } from './layoutState';
import { commit } from './layoutSaving';

/** Deep copy with fresh ids (paste, duplicate, import). */
export function cloneWidget(w: WidgetInstance): WidgetInstance {
  return {
    ...w,
    id: uid(),
    config: JSON.parse(JSON.stringify(w.config ?? {})),
    children: w.children?.map(cloneWidget),
  };
}

export function cloneTab(t: DashboardTab, name?: string): DashboardTab {
  return { ...t, id: uid('tab'), name: name ?? t.name, widgets: t.widgets.map(cloneWidget) };
}

/** The layout with new ids for its tabs and cards; `ids`: old to new, for more versions of the same layout. */
export function withNewIds(l: DashboardLayout, ids = new Map<string, string>()): DashboardLayout {
  const own = (id: string, prefix?: string) => {
    if (!ids.has(id)) ids.set(id, uid(prefix));
    return ids.get(id)!;
  };
  const card = (w: WidgetInstance): WidgetInstance => ({ ...w, id: own(w.id), ...(w.children ? { children: w.children.map(card) } : {}) });
  return { ...l, tabs: l.tabs.map((t) => ({ ...t, id: own(t.id, 'tab'), widgets: t.widgets.map(card) })) };
}

/** The OpMode picks of the cards that got new ids (withNewIds) start as they are in the original. */
export function copyPicks(ids: Map<string, string>) {
  for (const [from, to] of ids) {
    const pick = readLS(OPMODE_PICK_KEY + from);
    if (pick != null) writeLS(OPMODE_PICK_KEY + to, pick);
  }
}

/** The tab with this id in the current layout. */
export function tabById(id: string): DashboardTab | undefined {
  return get().layout.tabs.find((t) => t.id === id);
}

/** Applies fn to one tab; no undo step when fn returns the tab unchanged. */
export function mapTab(tabId: string, fn: (t: DashboardTab) => DashboardTab) {
  commit((l) => {
    let changed = false;
    const tabs = l.tabs.map((t) => {
      if (t.id !== tabId) return t;
      const n = fn(t);
      if (n !== t) changed = true;
      return n;
    });
    return changed ? { ...l, tabs } : l;
  });
}

/** The list layout that holds widget `id`, if it is a list child. */
export function parentOf(tab: DashboardTab | undefined, id: string): WidgetInstance | undefined {
  return tab?.widgets.find((w) => w.children?.some((c) => c.id === id));
}

/** Applies fn to the widget with `id` wherever it is (top level or inside a list layout). */
export function mapWidgetIn(widgets: WidgetInstance[], id: string, fn: (w: WidgetInstance) => WidgetInstance | null): WidgetInstance[] {
  const out: WidgetInstance[] = [];
  for (const w of widgets) {
    if (w.id === id) {
      const r = fn(w);
      if (r) out.push(r);
    } else if (w.children?.length) {
      out.push({ ...w, children: mapWidgetIn(w.children, id, fn) });
    } else out.push(w);
  }
  return out;
}

export function findWidget(tab: DashboardTab | undefined, id: string): WidgetInstance | undefined {
  if (!tab) return undefined;
  for (const w of tab.widgets) {
    if (w.id === id) return w;
    const c = w.children?.find((x) => x.id === id);
    if (c) return c;
  }
  return undefined;
}

export function activeTab(): DashboardTab | undefined {
  const { layout, activeTabId } = get();
  return layout.tabs.find((t) => t.id === activeTabId) ?? layout.tabs[0];
}

export function markFresh(ids: string[]) {
  if (!ids.length) return;
  set((s) => ({ fresh: [...s.fresh, ...ids] }));
  window.setTimeout(() => set((s) => ({ fresh: s.fresh.filter((f) => !ids.includes(f)) })), 900);
}
