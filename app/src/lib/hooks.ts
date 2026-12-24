// Small React hooks shared by widgets and pages.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { AppInfo } from '@shared/ipc';
import { focusIsLost, restoreFocus } from './focus';
import { isElectron, native } from './ipc';

/** Calls cb about every `ms` while mounted (setInterval with the latest callback). */
export function useInterval(cb: () => void, ms: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (ms == null) return;
    const id = window.setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/** The time (Date.now()), refreshed every `intervalMs` while `enabled`. */
export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
  return now;
}

/** Keeps a stable callback identity for memoized frames. */
export function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  return useCallback(((...args) => ref.current(...args)) as T, []);
}

/**
 * For a row with a button that starts some work (aria-disabled, not `disabled`, while `busy`) and may be gone after it:
 * the keyboard focus it had then goes to `next` in the row, or to the row's first button.
 */
export function useFocusAfterWork(row: RefObject<HTMLElement | null>, busy: boolean, next: string) {
  const held = useRef(false);
  useEffect(() => {
    const el = row.current;
    if (busy) {
      const a = document.activeElement;
      held.current = !!el?.contains(a) && a?.getAttribute('aria-disabled') === 'true';
    } else if (held.current) {
      held.current = false;
      if (el && focusIsLost()) restoreFocus(el.querySelector<HTMLElement>(next), () => el.querySelector<HTMLElement>('button:not(:disabled)'));
    }
  }, [row, busy, next]);
}

/**
 * Focus requests for one panel's search box.  The parent raises a counter (`focusKey`) to ask; the hook this returns
 * runs `focus` once per request, also when the request arrives together with the panel opening.  Call it once per
 * panel at module level, so the last handled request survives the panel closing and opening again.
 */
export function createFocusRequest(): (focusKey: number, focus: () => void) => void {
  let handled = 0;
  return function useFocusRequest(focusKey: number, focus: () => void) {
    useEffect(() => {
      if (focusKey > handled) {
        handled = focusKey;
        focus();
      }
    }, [focusKey]);
  };
}

/** The desktop app's info (version, folders), or null in a plain browser and until it arrives. */
export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    native.app
      .info()
      .then((i) => {
        if (alive) setInfo(i);
      })
      .catch(() => {
        /* The info is a nicety; callers work without it. */
      });
    return () => {
      alive = false;
    };
  }, []);
  return info;
}
