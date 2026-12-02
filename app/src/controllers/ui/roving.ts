// Roving focus for the controller diagram's callouts and the compact list (CONTROLLERS-SPEC section 4.2): one Tab stop
// per set, the same keys as lib/a11y.ts rovingKeyDown (Left / Up = previous, Right / Down = next, wrapping; Home / End =
// first / last), plus Enter and Space to open the editor.  rovingKeyDown only focuses role="radio" or role="tab"
// children; these items are role="button" (SVG <g> callouts and list buttons), marked with data-roving-item, so this
// small handler moves the focus itself.  The tab stop itself comes from rovingTabIndex (lib/a11y.ts).
import type { KeyboardEvent } from 'react';

export const ROVING_ITEM = 'data-roving-item';

const MOVE_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End']);

/** The index the key moves to from `current` among `count` items, or null when the key does not move. */
export function rovingTarget(key: string, current: number, count: number): number | null {
  if (!MOVE_KEYS.has(key) || count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const dir = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  if (current < 0) return dir > 0 ? 0 : count - 1;
  return (current + dir + count) % count;
}

/**
 * Keyboard for a roving set: put it on the container.  current = the index of the item that holds the tab stop;
 * onMove(i) makes item i the tab stop (the handler focuses it); onActivate(i) runs on Enter or Space.
 */
export function rovingKeys(e: KeyboardEvent<Element>, count: number, current: number, onMove: (i: number) => void, onActivate: (i: number) => void): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement | SVGElement>(`[${ROVING_ITEM}]`)];
  const at = items.indexOf(e.target as HTMLElement);
  const from = at >= 0 ? at : current;
  if (e.key === 'Enter' || e.key === ' ') {
    if (from < 0) return;
    e.preventDefault();
    onActivate(from);
    return;
  }
  const next = rovingTarget(e.key, from, Math.min(count, items.length));
  if (next == null) return;
  e.preventDefault();
  onMove(next);
  (items[next] as HTMLElement | undefined)?.focus();
}
