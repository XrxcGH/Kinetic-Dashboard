// The app-wide STOP as a button: in the connection bar, and in whatever covers it (dialogs, menus, the end of a run view).
// It shows while Esc sends STOP (autoStop.ts useEscStops), so the two never disagree.  It goes away as soon as the robot
// has stopped, so for a moment its place takes no clicks: the second click of a double click presses nothing else.
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { escStopsNow, useEscStops } from './autoStop';
import { sendStop } from './stopOpMode';

/** STOP while an OpMode may be running, or nothing.  It also stays until a press on it is over. */
export function StopButton(props: { className?: string; role?: 'menuitem' }) {
  const stops = useEscStops();
  const held = useStopHeld();
  const shown = useRef(false);
  shown.current = stops || (held && shown.current);
  return shown.current ? <Stop {...props} /> : null;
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
    if (!escStopsNow()) return; // the OpMode ended during the press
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

/**
 * The press on a STOP (class op-stop) that is not over yet.  Another laptop or the Driver Station can initialize or start
 * an OpMode during it, and the browser sends no click when the button was drawn again or moved away under the pointer.
 * Then the end of the press sends STOP.  `clicked`: the click came, so the button itself did it.
 */
let press: { clicked: boolean; box: DOMRect | null } | null = null;
const pressWatchers = new Set<() => void>();
const setPress = (p: typeof press) => {
  press = p;
  for (const f of pressWatchers) f();
};
/** Whether a press on a STOP is going on. */
export const useStopHeld = (): boolean =>
  useSyncExternalStore(
    (f) => {
      pressWatchers.add(f);
      return () => void pressWatchers.delete(f);
    },
    () => press !== null,
  );
/** With a finger, the click comes a moment after the pointer is up. */
const TOUCH_CLICK_MS = 100;

function endPress(waitMs: number): void {
  const p = press;
  if (!p) return;
  setTimeout(() => {
    if (press !== p) return;
    setPress(null);
    if (p.clicked || !escStopsNow()) return;
    if (p.box) keepPlace(p.box);
    void sendStop();
  }, waitMs);
}

function watchPress(e: Event): void {
  const stop = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('.op-stop') : null;
  const space = (e as KeyboardEvent).key === ' ';
  if (e.type === 'pointerdown' || (e.type === 'keydown' && space && !(e as KeyboardEvent).repeat)) {
    const on = stop && !stop.disabled && !((e as PointerEvent).button > 0);
    if (on || press) setPress(on ? { clicked: false, box: visibleBox(stop) } : null);
  } else if (e.type === 'click') {
    if (stop && press) press.clicked = true;
  } else if (e.type === 'pointerup') endPress((e as PointerEvent).pointerType === 'mouse' ? 0 : TOUCH_CLICK_MS);
  else if (e.type === 'keyup') space && endPress(0);
  else if (press && (e.type === 'pointercancel' || e.target === window)) setPress(null); // a scroll, or another window
}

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
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'keydown', 'keyup', 'blur']) window.addEventListener(type, watchPress, true);
}
