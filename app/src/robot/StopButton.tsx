// The app-wide STOP as a button: in the connection bar, and in whatever covers it (dialogs, menus, the end of a run view).
// It shows while Esc sends STOP (autoStop.ts useEscStops), so the two never disagree.  It goes away as soon as the robot
// has stopped, so for a moment its place takes no clicks: the second click of a double click presses nothing else.
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { escStopsNow, useEscStops } from './autoStop';
import { sendStop } from './stopOpMode';

/** STOP while an OpMode may be running, or nothing. */
export function StopButton(props: { className?: string; role?: 'menuitem' }) {
  return useEscStops() ? <Stop {...props} /> : null;
}

function Stop({ className = '', role }: { className?: string; role?: 'menuitem' }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  // It goes away once the OpMode has stopped: a dialog keeps the keyboard focus that was on it.
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el && el === document.activeElement) el.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]')?.focus({ preventScroll: true });
    };
  }, []);
  const stop = async () => {
    setBusy(true);
    await sendStop(); // never throws
    setBusy(false);
  };
  return (
    <button
      ref={ref}
      type="button"
      role={role}
      className={`btn stop small op-stop ${className} ${busy ? 'busy' : ''}`}
      onMouseDown={keepFocus}
      onClick={() => void stop()}
      title="Stop the OpMode now (Esc)"
    >
      <span aria-hidden>■</span> STOP
    </button>
  );
}

/** A click on STOP leaves the focus where it is: in the field being typed in, or in the message that Esc closes. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

export const visibleBox = (el: Element | null | undefined) => {
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
};
/** A press on a backdrop this close (px) to the bar's STOP was meant for it: nothing else is there to press. */
const NEAR_PX = 8;
const inBox = (r: DOMRect, e: { clientX: number; clientY: number }, near = 0) =>
  e.clientX >= r.left - near && e.clientX <= r.right + near && e.clientY >= r.top - near && e.clientY <= r.bottom + near;

/**
 * A press on a dialog's backdrop where the connection bar's STOP shows through it, or just beside it, means STOP: sends
 * it, leaves the focus where it is, and returns true (the dialog stays open).
 */
export function stopBehind(e: MouseEvent): boolean {
  const r = escStopsNow() ? visibleBox(document.querySelector('.connbar-stop')) : null;
  if (!r || !inBox(r, e, NEAR_PX)) return false;
  e.preventDefault();
  keepPlace(r);
  void sendStop();
  return true;
}

/** How long after a click on STOP its place takes no other click. */
export const STOP_PLACE_MS = 1000;
let place: { box: DOMRect; until: number } | null = null;
const keepPlace = (box: DOMRect) => void (place = { box, until: performance.now() + STOP_PLACE_MS });
let swallow = false;

/** Swallows a press where a STOP was just clicked, unless there is a STOP or an OpMode may still run: that one stops. */
function guardPlace(e: globalThis.MouseEvent): void {
  const at = e.target instanceof Element ? e.target : null;
  const stop = at?.closest('.op-stop');
  if (e.type === 'pointerdown' || e.type === 'mousedown') {
    const near = at?.matches('.modal-backdrop, .ed-quick-backdrop') ? NEAR_PX : 0;
    swallow = !stop && !!place && performance.now() < place.until && inBox(place.box, e, near) && !escStopsNow();
    if (swallow) keepPlace(place!.box); // more clicks in a row
  } else if (e.type === 'click' && e.detail === 0) return; // by the keyboard
  if (swallow) {
    e.preventDefault();
    e.stopImmediatePropagation();
  } else if (stop && e.type === 'click') {
    const box = visibleBox(stop);
    if (box) keepPlace(box);
  }
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // At load, so it comes before the listeners of the menus and the run view.
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const) window.addEventListener(type, guardPlace, true);
}
