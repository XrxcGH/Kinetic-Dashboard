// setInterval for work that must be on time while the window is hidden.  Chromium slows a hidden page's own timers, to
// one a minute after five minutes; the main process's timers keep their pace, so in the desktop app they wake the page
// too.  Not `backgroundThrottling: false` on the window: the page would then never count as hidden, so runs would no
// longer end when the window is minimized, and it would go on drawing 60 frames a second.
import { isElectron, native } from './ipc';

/** How often the main process wakes the page. */
export const WAKE_MS = 250;

/** Calls `fn` about every `ms`, also while the window is minimized (then about every WAKE_MS).  Returns the stop. */
export function steadyInterval(fn: () => void, ms: number): () => void {
  let on = true;
  const id = setInterval(fn, ms);
  (id as unknown as { unref?: () => void }).unref?.();
  const wake = () => {
    native.window.wait(WAKE_MS).then(
      () => {
        if (!on) return;
        wake();
        fn();
      },
      () => undefined, // the interval alone
    );
  };
  if (isElectron) wake();
  return () => {
    on = false;
    clearInterval(id);
  };
}