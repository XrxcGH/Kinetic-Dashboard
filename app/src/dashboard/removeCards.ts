// Removing cards without losing the keyboard focus (the page's Delete key and menus, and a card's own remove button).
import { notify } from '../components/toast';
import { plural } from '../lib/text';
import { findWidget, removeWidgetsAnimated, undo, useLayout } from './layoutStore';
import { widgetDef } from './registry';

/** Says what was removed once it is gone, with an Undo for as long as that is the last change. */
function sayRemoved(tabId: string, ids: string[]) {
  const tab = useLayout.getState().layout.tabs.find((t) => t.id === tabId);
  const cards = tab ? ids.flatMap((id) => findWidget(tab, id) ?? []) : [];
  if (!cards.length) return;
  const name = cards.length > 1 ? plural(cards.length, 'card') : cards[0].title || widgetDef(cards[0].type)?.name || 'Card';
  const off = useLayout.subscribe((s) => {
    const now = s.layout.tabs.find((t) => t.id === tabId);
    if (now && findWidget(now, cards[0].id)) return;
    off();
    if (!now) return;
    const closeWhen = new Promise<void>((done) => {
      const stop = useLayout.subscribe((next) => {
        if (next.undoStack === s.undoStack) return;
        stop();
        done();
      });
    });
    notify(`${name} removed.`, 'info', { action: { label: 'Undo', onClick: () => undo() }, closeWhen });
  });
}

/**
 * Removes widgets (with the fade-out) and keeps the keyboard focus on the grid: when the focus was on a removed card,
 * it moves to the next remaining card in reading order, else the previous one, else the empty tab's first button.
 */
export function removeKeepingFocus(tabId: string, ids: string[]) {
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
  sayRemoved(tabId, ids);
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
