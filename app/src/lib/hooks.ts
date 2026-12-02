// Small React hooks shared by widgets and pages.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppInfo } from '@shared/ipc';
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
