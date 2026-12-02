// App settings stored by the Electron main process (native.app.getSettings / setSettings), with a localStorage
// fallback in a plain browser.  Known keys: projectDir (FTC project folder), recentHosts (string[]), fieldDefaults
// (FieldAppDefaults: the field preset, frame, and robot size new Field widgets and the Autos page follow).
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { isElectron, native } from '../lib/ipc';

const LS_KEY = 'kinetic.appSettings';

function readLocal(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}') ?? {};
  } catch {
    return {};
  }
}

interface SettingsState {
  loaded: boolean;
  values: Record<string, unknown>;
}

const useSettingsStore = create<SettingsState>(() => ({ loaded: false, values: readLocal() }));
let loading: Promise<void> | null = null;

export function loadAppSettings(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    if (isElectron) {
      try {
        const v = await native.app.getSettings();
        useSettingsStore.setState({ values: { ...readLocal(), ...(v ?? {}), ...(pending ?? {}) }, loaded: true });
        return;
      } catch {
        /* fall back */
      }
    }
    useSettingsStore.setState({ values: { ...readLocal(), ...(pending ?? {}) }, loaded: true });
  })();
  return loading;
}

export async function getAppSetting<T = unknown>(key: string): Promise<T | undefined> {
  await loadAppSettings();
  return useSettingsStore.getState().values[key] as T | undefined;
}

// Writes are batched: the store updates at once (live previews such as the team color picker stay instant), and the
// changed keys go to localStorage and the settings file at most every FLUSH_MS, not on every input event.
const FLUSH_MS = 250;
let pending: Record<string, unknown> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let waiters: (() => void)[] = [];

/** Writes the batched setting changes now.  Called on a timer, and when the window is closing. */
export function flushAppSettings(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const patch = pending;
  const done = waiters;
  pending = null;
  waiters = [];
  if (!patch) {
    done.forEach((w) => w());
    return Promise.resolve();
  }
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(useSettingsStore.getState().values));
  } catch {
    /* ignore */
  }
  let write: Promise<unknown> = Promise.resolve();
  if (isElectron) {
    try {
      write = native.app.setSettings(patch);
    } catch {
      /* the main process may not implement it yet */
    }
  }
  return write.then(
    () => done.forEach((w) => w()),
    () => done.forEach((w) => w()),
  );
}

if (typeof window !== 'undefined') {
  const flushNow = () => void flushAppSettings();
  window.addEventListener('pagehide', flushNow);
  window.addEventListener('beforeunload', flushNow);
}

/** Sets one app setting.  The store (and every hook) changes at once; the promise resolves once it is written. */
export function setAppSetting(key: string, value: unknown): Promise<void> {
  const values = { ...useSettingsStore.getState().values, [key]: value };
  useSettingsStore.setState({ values });
  pending = { ...(pending ?? {}), [key]: value };
  if (!flushTimer) flushTimer = setTimeout(() => void flushAppSettings(), FLUSH_MS);
  return new Promise<void>((resolve) => waiters.push(resolve));
}

/** React hook: [value, setValue] for one app setting (loads on first use). */
export function useAppSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const value = useSettingsStore((s) => s.values[key]) as T | undefined;
  useEffect(() => {
    void loadAppSettings();
  }, []);
  return [value === undefined ? fallback : value, (v: T) => void setAppSetting(key, v)];
}

/** The FTC project folder chosen by the user ('' when none). */
export function useProjectDir(): [string, (dir: string) => void] {
  return useAppSetting<string>('projectDir', '');
}

/** Asks the user for the project folder (desktop app only). Returns the folder or null. */
export async function chooseProjectDir(current?: string): Promise<string | null> {
  if (!isElectron) return null;
  const dir = await native.dialog.openFolder('Choose your FTC project folder (the one with TeamCode)', current || undefined);
  if (dir) await setAppSetting('projectDir', dir);
  return dir;
}

// ------------------------------------------------------------------------------------------------ field and robot

/** 'auto': the frame the robot code names (Kinetic.setFieldFrame), else Pedro. */
export type FieldFrameSetting = 'auto' | 'pedro' | 'ftc';

/**
 * App-wide defaults of the Field widgets and the Autos page (Settings > Project > Field and robot).  A field stores its
 * own value only when the user overrides it in its settings; unset keys follow these.  Unset here: the built-in
 * season field, 'auto', and the size the robot code publishes (else 18 x 18 in, the FTC maximum).
 */
export interface FieldAppDefaults {
  preset?: string;
  frame?: FieldFrameSetting;
  robotW?: number;
  robotL?: number;
}

export const FIELD_DEFAULTS_KEY = 'fieldDefaults';
/** Robot footprint (in) when neither the widget, the robot code, nor the app setting gives one: the FTC size limit. */
export const DEFAULT_ROBOT_SIZE_IN = 18;

const posNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** Cleans a stored value (unknown keys and bad values are dropped; a robot size needs both sides). */
export function normalizeFieldDefaults(v: unknown): FieldAppDefaults {
  const out: FieldAppDefaults = {};
  if (!v || typeof v !== 'object') return out;
  const r = v as Record<string, unknown>;
  if (typeof r.preset === 'string' && r.preset) out.preset = r.preset;
  if (r.frame === 'auto' || r.frame === 'pedro' || r.frame === 'ftc') out.frame = r.frame;
  const w = posNum(r.robotW);
  const l = posNum(r.robotL);
  if (w != null && l != null) {
    out.robotW = w;
    out.robotL = l;
  }
  return out;
}

/** React hook: the app-wide field defaults and a setter that merges a patch (undefined removes a key). */
export function useFieldAppDefaults(): [FieldAppDefaults, (patch: Partial<FieldAppDefaults>) => void] {
  const raw = useSettingsStore((s) => s.values[FIELD_DEFAULTS_KEY]);
  useEffect(() => {
    void loadAppSettings();
  }, []);
  const value = normalizeFieldDefaults(raw);
  const set = (patch: Partial<FieldAppDefaults>) => {
    const cur = normalizeFieldDefaults(useSettingsStore.getState().values[FIELD_DEFAULTS_KEY]);
    void setAppSetting(FIELD_DEFAULTS_KEY, normalizeFieldDefaults({ ...cur, ...patch }));
  };
  return [value, set];
}

/** Small helper so components can wait for a promise once without boilerplate. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: unknown; loading: boolean; reload(): void } {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState({ data: undefined, error, loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}
