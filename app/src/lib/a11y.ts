// Small accessibility helpers for the dashboard: the reduced-motion preference (read at the moment it is needed, so
// a change in the system setting applies without a restart) and one polite live region for grid announcements
// (keyboard moves and resizes), which the Grid renders once and keeps mounted.

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

/** 'smooth' unless the user asked the system for reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

type Listener = (msg: string) => void;
const listeners = new Set<Listener>();

/** Says `msg` through the grid's live region (screen readers read it politely; nothing shows on screen). */
export function announceGrid(msg: string) {
  for (const fn of listeners) fn(msg);
}

/** Used by the Grid's live region.  Returns the unsubscribe function. */
export function onGridAnnounce(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Id of the hidden element that tells how to move, resize, and edit a focused card with the keyboard. */
export const CARD_KEYS_HINT_ID = 'dash-card-keys-hint';
