// App settings stored by the Electron main process (native.app.getSettings / setSettings), with a localStorage
// fallback in a plain browser.  Known keys: projectDir (FTC project folder), recentHosts (string[]).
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
        useSettingsStore.setState({ values: { ...readLocal(), ...(v ?? {}) }, loaded: true });
        return;
      } catch {
        /* fall back */
      }
    }
    useSettingsStore.setState({ values: readLocal(), loaded: true });
  })();
  return loading;
}

export async function getAppSetting<T = unknown>(key: string): Promise<T | undefined> {
  await loadAppSettings();
  return useSettingsStore.getState().values[key] as T | undefined;
}

export async function setAppSetting(key: string, value: unknown): Promise<void> {
  const values = { ...useSettingsStore.getState().values, [key]: value };
  useSettingsStore.setState({ values });
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(values));
  } catch {
    /* ignore */
  }
  if (isElectron) {
    try {
      await native.app.setSettings({ [key]: value });
    } catch {
      /* the main process may not implement it yet */
    }
  }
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
