// Focus helpers shared by dialogs, popup menus, and toasts: where the keyboard focus goes back to when the thing
// that held it closes, so a keyboard user never lands on <body> and has to Tab from the top of the window.

/** Popup menu element -> the element that had the focus when the menu opened (set by components/Menu.tsx). */
export const menuOpeners = new WeakMap<Element, HTMLElement>();

/**
 * The element to give the focus back to later, read NOW (call it during render, before children autofocus).
 * When the focus is inside a popup menu, the menu's own opener is used, since the menu is about to close.
 */
export function captureReturnFocus(): HTMLElement | null {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body) return null;
  const menu = a.closest('.menu');
  if (menu) return menuOpeners.get(menu) ?? null;
  return a;
}

/** Focusable right now: still in the document, rendered, and not disabled. */
export function canFocus(el: HTMLElement | null | undefined): el is HTMLElement {
  return !!el && el.isConnected && el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled;
}

/** Focuses the page content (<main>, which has tabIndex -1), the last-resort target. */
export function focusMainContent() {
  document.querySelector<HTMLElement>('main.page')?.focus({ preventScroll: true });
}

/**
 * Gives the focus back: to `target` when it can still take it, else to `fallback()`, else to the page content.
 * Callers check focusIsLost() first, so a focus that already moved somewhere deliberate is left alone.
 */
export function restoreFocus(target: HTMLElement | null, fallback?: () => HTMLElement | null | undefined) {
  if (canFocus(target)) {
    target.focus({ preventScroll: true });
    return;
  }
  const alt = fallback?.();
  if (canFocus(alt)) {
    alt.focus({ preventScroll: true });
    return;
  }
  focusMainContent();
}

/** True when the focus is nowhere useful (on <body>, or inside `inside`, which is closing). */
export function focusIsLost(inside?: Element | null): boolean {
  const a = document.activeElement;
  return !a || a === document.body || (!!inside && inside.contains(a));
}
