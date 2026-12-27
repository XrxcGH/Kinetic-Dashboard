// Removing cards without losing the keyboard focus (the page's Delete key and menus, and a card's own remove button).
import { removeWidgetsAnimated } from './layoutStore';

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
