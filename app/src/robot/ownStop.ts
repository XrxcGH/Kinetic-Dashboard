// A STOP of its own for a menu that lies over the STOP button in use.  Apart from StopButton.tsx, because uiScale.ts needs
// a page as soon as it loads, and code that runs without one (the robot store) reaches StopButton through the dialogs.
import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';
import { useEscStops } from './autoStop';
import { visibleBox } from './StopButton';
import { cssZoomFactor } from '../lib/uiScale';

/** The box of a menu at its full size: its pop-in starts smaller, from the corner at its opener. */
const menuBox = (el: HTMLElement) => {
  const r = visibleBox(el);
  if (!r) return null;
  const z = cssZoomFactor();
  const h = Math.max(r.height, el.offsetHeight * z);
  const up = el.classList.contains('menu-up');
  return { left: r.left, right: r.left + Math.max(r.width, el.offsetWidth * z), top: up ? r.bottom - h : r.top, bottom: up ? r.bottom : r.top + h };
};

/** Whether `el` lies over the STOP button in use: the open dialog's, or the connection bar's. */
function coversStop(el: HTMLElement): boolean {
  const r = menuBox(el);
  const s = visibleBox([...document.querySelectorAll('.modal-stop')].at(-1) ?? document.querySelector('.connbar-stop'));
  return !!r && !!s && r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom;
}

/**
 * For a popup menu or list that can lie over STOP: whether it needs a STOP of its own.  `check` is for the popup's
 * placing effect; once true it stays true while the popup is open, so the popup does not jump.
 */
export function useOwnStop(ref: RefObject<HTMLElement | null>): { needed: boolean; check(): void } {
  const running = useEscStops();
  const [covers, setCovers] = useState(false);
  const check = useCallback(() => {
    if (ref.current && coversStop(ref.current)) setCovers(true);
  }, [ref]);
  useLayoutEffect(() => {
    if (running) check();
  }, [running, check]);
  return { needed: running && covers, check };
}
