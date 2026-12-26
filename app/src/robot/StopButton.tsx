// The app-wide STOP as a button: in the connection bar, and in whatever covers it (dialogs, menus, the end of a run view).
// It shows while Esc sends STOP (autoStop.ts useEscStops), so the two never disagree.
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
/**
 * A press on a dialog's backdrop where the connection bar's STOP shows through it means STOP: sends it, leaves the focus
 * where it is, and returns true (the dialog stays open).
 */
export function stopBehind(e: MouseEvent): boolean {
  const r = escStopsNow() ? visibleBox(document.querySelector('.connbar-stop')) : null;
  if (!r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return false;
  e.preventDefault();
  void sendStop();
  return true;
}
