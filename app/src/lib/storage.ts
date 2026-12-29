// Values saved in localStorage (raw strings and JSON), and React state that persists there.  Every helper swallows the
// errors localStorage throws in private mode, when storage is blocked, or when the quota is full.
import { useCallback, useState } from 'react';

// ------------------------------------------------------------------------------------------------ shared keys
// localStorage keys read in more than one file.  They live here (not in their owner) so lib/ and the dashboard can
// share them without importing a React component.

/** '1' = the left navigation menu is collapsed (App.tsx; the default layout generator reads it too). */
export const NAV_COLLAPSED_KEY = 'kinetic.navCollapsed';
/** JSON string[]: open folders in the dashboard's Topics tree. */
export const TOPIC_TREE_OPEN_KEY = 'kinetic.topicTreeOpen';
/** The UI scale factor (lib/uiScale.ts). */
export const UI_SCALE_KEY = 'kinetic.uiScale';
/** '1' = a dropped topic always gets the best-fit widget (no pick menu). */
export const DROP_PICK_BEST_KEY = 'kinetic.dropPickBest';
/** Then a card's id: the OpMode picked on that OpMode control card. */
export const OPMODE_PICK_KEY = 'kinetic.opmode.selected.';
/** Id of the page shown (lib/nav.ts). */
export const PAGE_KEY = 'kinetic.page';
/** JSON string[]: robot addresses that announced competition mode (robot/store.ts; list helpers in robot/competitionStatus.ts). */
export const COMPETITION_HOSTS_KEY = 'kinetic.competitionHosts';

// ------------------------------------------------------------------------------------------------ raw strings

/** The stored string, or `fallback` when the key is missing or storage throws. */
export function readLS(key: string): string | null;
export function readLS(key: string, fallback: string): string;
export function readLS(key: string, fallback: string | null = null): string | null {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
/** False when it was not stored (private mode, or the storage is full). */
export function writeLS(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
export function removeLS(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------------------------------------ JSON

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
