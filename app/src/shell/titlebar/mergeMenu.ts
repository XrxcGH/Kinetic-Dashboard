// How a title bar menu combines the active page's items with the app-wide ones (TITLEBAR-SPEC section 4.1).  Pure
// (type-only imports), so `node --test` loads it.
//   1. Page items, when there are any: a title with the page heading, the page items, then a separator.
//   2. A "Kinetic" title (only when page items came first), then the app-wide items.
//   3. Leading, trailing, and repeated separators go, and so does a title with no items under it.
// A menu that ends up with no enabled item is still shown (the bar does not jump); the caller adds a disabled note.
import type { MenuEntry } from '../../components/Menu';

const kindOf = (e: MenuEntry) => e.kind ?? 'item';

/** Drops separators at the ends and in a row, and titles that are not followed right away by an item. */
export function tidyMenu(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const e = items[i];
    const k = kindOf(e);
    if (k === 'sep') {
      if (!out.length || kindOf(out[out.length - 1]) === 'sep') continue;
      out.push(e);
    } else if (k === 'title') {
      // Keep it only when an item comes right after it (not another title, a separator, or the end).
      const next = items[i + 1];
      if (!next || kindOf(next) !== 'item') continue;
      out.push(e);
    } else out.push(e);
  }
  while (out.length && kindOf(out[out.length - 1]) === 'sep') out.pop();
  return out;
}

/** The merged list of one menu: the page's items under its heading, then the app-wide items under "Kinetic". */
export function mergeMenu(appItems: MenuEntry[], pageItems?: MenuEntry[] | null, heading?: string | null): MenuEntry[] {
  const page = tidyMenu(pageItems ?? []);
  if (!page.length) return tidyMenu(appItems);
  const head: MenuEntry[] = heading && heading.trim() ? [{ kind: 'title', label: heading.trim() }] : [];
  return tidyMenu([...head, ...page, { kind: 'sep' }, { kind: 'title', label: 'Kinetic' }, ...appItems]);
}

/** True when the list has an item the user can pick. */
export function hasEnabledItem(items: MenuEntry[]): boolean {
  return items.some((e) => kindOf(e) === 'item' && !(e as { disabled?: boolean }).disabled);
}
