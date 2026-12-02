// JSON values saved in localStorage, and React state that persists there.
import { useCallback, useState } from 'react';

export function readJSON<T>(key: string, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    if (s == null) return fallback;
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
export function writeJSON(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore (private mode, quota) */
  }
}

/** useState saved in localStorage. */
export function usePersistentState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readJSON(key, initial));
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        writeJSON(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, set];
}

/** A widget-like config object saved in localStorage, merged over defaults (used by the ready-made pages). */
export function usePersistentConfig<C extends object>(key: string, defaults: C): [C, (patch: Partial<C>) => void] {
  const [value, setValue] = useState<C>(() => ({ ...defaults, ...readJSON<Partial<C>>(key, {}) }));
  const setConfig = useCallback(
    (patch: Partial<C>) => {
      setValue((prev) => {
        const next = { ...prev, ...patch };
        writeJSON(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, setConfig];
}
