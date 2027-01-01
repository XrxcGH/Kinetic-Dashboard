// The app-wide STOP as a button: in the connection bar, and in whatever covers it (dialogs, menus, the end of a run view).
// It shows while Esc sends STOP (autoStop.ts useEscStops), so the two never disagree.  It goes away as soon as the robot
// has stopped, so for a moment its place takes no clicks: the second click of a double click presses nothing else.
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { escActsNow, escStopsNow, useEscStops } from './autoStop';
import { sendStop } from './stopOpMode';
import { useRobot } from './store';
import { notify } from '../components/toast';

/** STOP while an OpMode may be running, else `off` (or nothing).  It also stays until a press on it is over. */
export function StopButton({ off = null, ...props }: { className?: string; role?: 'menuitem'; off?: ReactNode }) {
  const stops = useEscStops();
  const held = useStopHeld();
  const shown = useRef(false);
  shown.current = stops || (held && shown.current);
  return shown.current ? <Stop {...props} /> : off;
}

/** The connection bar's STOP while it can stop nothing.  `lost`: without a connection, nobody knows what runs. */
export function StopOff({ lost }: { lost: boolean }) {
  return (
    <button type="button" className="btn stop small connbar-stop-off" disabled title={lost ? 'Not connected: use the Driver Station to stop the robot' : 'No OpMode is running'}>
      <span aria-hidden>■</span> STOP
    </button>
  );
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
    if (!escActsNow()) return; // the OpMode ended during the press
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

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export const visibleBox = (el: Element | null | undefined) => {
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
};

/** The part of a STOP that no scrolling area cuts off, or null: one that was scrolled away was not there to press. */
function shownBox(el: Element) {
  const r = visibleBox(el);
  if (!r) return null;
  let { left, top, right, bottom } = r;
  for (let a: Element | null = el; a; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (a !== el && [s.overflow, s.overflowX, s.overflowY].some((v) => v && v !== 'visible')) {
      const c = a.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, c.left), Math.max(top, c.top), Math.min(right, c.right), Math.min(bottom, c.bottom)];
    }
    if (s.position === 'fixed') break; // no ancestor cuts it
  }
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

/** A press on a backdrop this close (px) to the bar's STOP was meant for it: nothing else is there to press. */
const NEAR_PX = 8;
const inBox = (r: Box, e: { clientX: number; clientY: number }, near = 0) =>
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

/** How long after the page changed by itself a press where its STOP was means STOP. */
export const STOP_GONE_MS = 2000;
let gone: { boxes: Box[]; until: number } | null = null;
/** The press going on was on such a place, so nothing under it is pressed. */
let onGone = false;
/**
 * Before the Dashboard changes its tab by itself, as at START: a person can be on the way to STOP on a card of the old
 * tab.  The next press, where that STOP was, sends STOP while an OpMode may run.
 */
export function keepStopPlaces(): void {
  if (typeof document === 'undefined') return;
  const boxes = [...document.querySelectorAll('.page-wrap .op-stop:not(:disabled)')].map(shownBox).filter((r) => r != null);
  gone = boxes.length ? { boxes, until: performance.now() + STOP_GONE_MS } : null;
}

/**
 * The press on a STOP (class op-stop) that is not over yet.  Another laptop or the Driver Station can initialize or start
 * an OpMode during it, and the browser sends no click when the button was drawn again or moved away under the pointer.
 * Then the end of the press sends STOP.  `clicked`: the click came, so the button itself did it.  `own`: a STOP that ends
 * a test of its own first (data-own-stop, the name of what it ends): the end of the press clicks it.  If it is gone or
 * off and the link is down, the end of the press says that STOP cannot go out.
 */
let press: { clicked: boolean; box: DOMRect | null; own?: string } | null = null;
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
    if (p.own) {
      if (p.clicked) return;
      const own = document.querySelector<HTMLButtonElement>(`[data-own-stop="${p.own}"]`);
      if (own && !own.disabled) own.click();
      else if (useRobot.getState().status !== 'connected') void sendStop(); // says that it cannot send
      return;
    }
    if (p.clicked || !escActsNow()) return;
    if (p.box) keepPlace(p.box);
    void sendStop();
  }, waitMs);
}

function watchPress(e: Event): void {
  const stop = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('.op-stop, [data-own-stop]') : null;
  const space = (e as KeyboardEvent).key === ' ';
  if (e.type === 'pointerdown' || (e.type === 'keydown' && space && !(e as KeyboardEvent).repeat)) {
    const on = stop && !stop.disabled && !((e as PointerEvent).button > 0);
    if (on || press) setPress(on ? { clicked: false, box: visibleBox(stop), own: stop.dataset.ownStop } : null);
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
  if (e.type === 'pointerdown') {
    onGone = !stop && !e.button && !!gone && performance.now() < gone.until && gone.boxes.some((r) => inBox(r, e)) && !document.querySelector('.modal-backdrop') && escStopsNow();
    if (!onGone) gone = null;
    else void sendStop().then((ok) => ok && notify('STOP sent: you clicked where STOP was before the tab changed.', 'info', { once: true }));
  }
  if (e.type === 'click' && e.detail === 0) return; // by the keyboard
  if (onGone) swallow = true;
  else if (e.type === 'pointerdown' || e.type === 'mousedown') {
    const near = at?.matches('.modal-backdrop, .ed-quick-backdrop') ? NEAR_PX : 0;
    swallow = !stop && !!place && performance.now() < place.until && inBox(place.box, e, near) && !escStopsNow();
    if (swallow) keepPlace(place!.box); // more clicks in a row
  }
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
