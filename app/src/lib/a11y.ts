// Small accessibility helpers: the reduced-motion preference (read at the moment it is needed, so a change in the
// system setting applies without a restart), one polite live region for the dashboard grid's announcements (keyboard
// moves and resizes), which the Grid renders once and keeps mounted, and roving focus for radio groups and tab lists.
import type { KeyboardEvent } from 'react';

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

const ROVING_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End']);

/**
 * Keyboard for a radiogroup (WAI-ARIA radio pattern): Left / Up pick the previous option, Right / Down the next one
 * (wrapping), Home / End the first / last; disabled options are skipped and focus follows the choice.  Put it on the
 * role="radiogroup" element; its role="radio" children must be in the same order as `values`.  Give the checked radio
 * tabIndex 0 and the others -1 (see rovingTabIndex) so the whole group is one Tab stop.  For a tablist, pass
 * itemRole 'tab' (the selected tab moves with the arrows the same way).
 */
export function rovingKeyDown<T>(
  e: KeyboardEvent<HTMLElement>,
  values: readonly T[],
  current: T,
  onChange: (v: T) => void,
  isDisabled?: (v: T, index: number) => boolean,
  itemRole: 'radio' | 'tab' = 'radio',
): void {
  if (!ROVING_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const enabled = values.map((_, i) => i).filter((i) => !isDisabled?.(values[i], i));
  if (!enabled.length) return;
  e.preventDefault();
  const pos = enabled.indexOf(values.indexOf(current));
  let next: number;
  if (e.key === 'Home') next = enabled[0];
  else if (e.key === 'End') next = enabled[enabled.length - 1];
  else {
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    next = pos < 0 ? enabled[dir > 0 ? 0 : enabled.length - 1] : enabled[(pos + dir + enabled.length) % enabled.length];
  }
  if (values[next] !== current) onChange(values[next]);
  e.currentTarget.querySelectorAll<HTMLElement>(`[role="${itemRole}"]`)[next]?.focus();
}

/** tabIndex for option `index` of a radiogroup: the checked option, or the first enabled one when none is checked. */
export function rovingTabIndex<T>(values: readonly T[], current: T, index: number, isDisabled?: (v: T, index: number) => boolean): 0 | -1 {
  const sel = values.indexOf(current);
  if (sel >= 0 && !isDisabled?.(values[sel], sel)) return index === sel ? 0 : -1;
  const first = values.findIndex((v, i) => !isDisabled?.(v, i));
  return index === first ? 0 : -1;
}
