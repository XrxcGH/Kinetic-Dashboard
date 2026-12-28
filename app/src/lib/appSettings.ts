// App settings stored by the Electron main process (native.app.getSettings / setSettings), with a localStorage
// fallback in a plain browser.  Known keys: projectDir (FTC project folder), recentHosts (string[]), fieldDefaults
// (FieldAppDefaults: the field preset, frame, and robot size new Field widgets and the Autos page follow),
// teamIdentity (TeamIdentity: the team number and name shown in the status bar and on exported images), and the Robot
// health keys in DIAG_SETTINGS (diag.motorWarnAmps, diag.testerLimitAmps, and diag.autoHubSampling).  Theme colors:
// themeColors (lib/themeModel.ts ThemeColorsSetting; the old accentColor is only read, never rewritten) and themePaint
// (the first-paint colors main reads at launch, written by lib/themeColors.ts).  autoStopAuto: the app-wide Autonomous
// auto-stop (robot/autoStop.ts; on unless false).
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { isElectron, native } from './ipc';
import type { FieldAppDefaults } from './fieldDefaults';
import { TEAM_IDENTITY_KEY, normalizeTeamIdentity, type TeamIdentity } from './teamIdentity';
import { normalizeDiagSettings, type DiagSettings } from '../robot/powerLimits';
import { readLS, removeLS } from './storage';
import { checkSettingTypes } from '@shared/settingsTypes';

const LS_KEY = 'kinetic.appSettings';

function readLocal(): Record<string, unknown> {
  try {
    return checkSettingTypes(JSON.parse(localStorage.getItem(LS_KEY) || '{}') ?? {}).values;
  } catch {
    return {};
  }
}

/** Keeps the page's copy current: a damaged settings file gets its values back from it. */
function writeLocal() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(useSettingsStore.getState().values));
  } catch {
    /* ignore */
  }
}

interface SettingsState {
  loaded: boolean;
  values: Record<string, unknown>;
}

const useSettingsStore = create<SettingsState>(() => ({ loaded: false, values: readLocal() }));
let loading: Promise<void> | null = null;

// Writes are batched: the store updates at once (live previews such as the corner radius slider stay instant; a theme color picker previews without writing), and the
// changed keys go to localStorage and the settings file at most every FLUSH_MS, not on every input event.
const FLUSH_MS = 250;
let pending: Record<string, unknown> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let waiters: (() => void)[] = [];

export function loadAppSettings(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    if (isElectron) {
      try {
        const copy = readLocal();
        let v = (await native.app.getSettings()) ?? {};
        v = (await native.app.restoreSettings(copy)) ?? v; // always: a damaged or missing file waits for this answer
        useSettingsStore.setState({ values: { ...copy, ...v, ...(pending ?? {}) }, loaded: true });
        writeLocal();
        return;
      } catch {
        /* fall back */
      }
    }
    useSettingsStore.setState({ values: { ...readLocal(), ...(pending ?? {}) }, loaded: true });
  })();
  return loading;
}

/** The value the store has now, without waiting for the settings file (before it loads: the localStorage copy). */
export function peekAppSetting<T = unknown>(key: string): T | undefined {
  return useSettingsStore.getState().values[key] as T | undefined;
}

export async function getAppSetting<T = unknown>(key: string): Promise<T | undefined> {
  await loadAppSettings();
  return useSettingsStore.getState().values[key] as T | undefined;
}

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
  writeLocal();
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

/** Takes over settings that the main process already wrote to the settings file (the update options). */
export function noteSavedSettings(saved: Record<string, unknown>): void {
  useSettingsStore.setState({ values: { ...useSettingsStore.getState().values, ...saved } });
  writeLocal();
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

// FieldFrameSetting, FieldAppDefaults, and DEFAULT_ROBOT_SIZE_IN live in the pure lib/fieldDefaults.ts (node-tested
// modules import them from there); they are re-exported here.
export { DEFAULT_ROBOT_SIZE_IN } from './fieldDefaults';
export type { FieldAppDefaults, FieldFrameSetting } from './fieldDefaults';

export const FIELD_DEFAULTS_KEY = 'fieldDefaults';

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
  const value = useMemo(() => normalizeFieldDefaults(raw), [raw]);
  const set = (patch: Partial<FieldAppDefaults>) => {
    const cur = normalizeFieldDefaults(useSettingsStore.getState().values[FIELD_DEFAULTS_KEY]);
    void setAppSetting(FIELD_DEFAULTS_KEY, normalizeFieldDefaults({ ...cur, ...patch }));
  };
  return [value, set];
}

// ------------------------------------------------------------------------------------------------ team identity

/**
 * React hook: the team number and name (Settings > Network; the status bar and PNG exports read it) and a setter that
 * merges a patch.  Normalized on read and on write (digits only, at most 6; the name trimmed, at most 60 characters).
 */
export function useTeamIdentity(): [TeamIdentity, (patch: Partial<TeamIdentity>) => void] {
  const raw = useSettingsStore((s) => s.values[TEAM_IDENTITY_KEY]);
  useEffect(() => {
    void loadAppSettings();
  }, []);
  const value = normalizeTeamIdentity(raw);
  const set = (patch: Partial<TeamIdentity>) => {
    const cur = normalizeTeamIdentity(useSettingsStore.getState().values[TEAM_IDENTITY_KEY]);
    void setAppSetting(TEAM_IDENTITY_KEY, normalizeTeamIdentity({ ...cur, ...patch }));
  };
  return [value, set];
}

// ------------------------------------------------------------------------------------------------ robot health

// DiagSettings, its defaults, ranges, and normalizeDiagSettings live in the pure robot/powerLimits.ts (node-tested
// modules import them from there); they are re-exported here.
export { DIAG_SETTING_DEFAULTS, MOTOR_WARN_AMPS_RANGE, TESTER_LIMIT_AMPS_RANGE, normalizeDiagSettings } from '../robot/powerLimits';
export type { DiagSettings } from '../robot/powerLimits';

/**
 * The Robot health settings' keys (Settings > Network, "Robot health"): diag.motorWarnAmps (default 8 A, the Motor
 * current marker and the app-side over-current fault), diag.testerLimitAmps (default 8 A, the Device Tester's current
 * limit at start), and diag.autoHubSampling (default on: hub-only readings at 1 Hz while a Hubs card or Hub health
 * widget is visible).
 */
export const DIAG_SETTINGS: { readonly [K in keyof DiagSettings]: string } = {
  motorWarnAmps: 'diag.motorWarnAmps',
  testerLimitAmps: 'diag.testerLimitAmps',
  autoHubSampling: 'diag.autoHubSampling',
};

const DIAG_NAMES = Object.keys(DIAG_SETTINGS) as (keyof DiagSettings)[];

function diagFrom(values: Record<string, unknown>): DiagSettings {
  const raw: Partial<Record<keyof DiagSettings, unknown>> = {};
  for (const k of DIAG_NAMES) raw[k] = values[DIAG_SETTINGS[k]];
  return normalizeDiagSettings(raw);
}

/** The Robot health settings now, normalized (outside React; before the settings file loads: the localStorage copy). */
export function peekDiagSettings(): DiagSettings {
  return diagFrom(useSettingsStore.getState().values);
}

/** Sets one Robot health setting (normalized: amps clamped to their range). */
export function setDiagSetting<K extends keyof DiagSettings>(name: K, value: DiagSettings[K]): Promise<void> {
  return setAppSetting(DIAG_SETTINGS[name], normalizeDiagSettings({ [name]: value })[name]);
}

/** React hook: the Robot health settings, normalized (loads on first use). */
export function useDiagSettings(): DiagSettings {
  const motorWarnAmps = useSettingsStore((s) => s.values[DIAG_SETTINGS.motorWarnAmps]);
  const testerLimitAmps = useSettingsStore((s) => s.values[DIAG_SETTINGS.testerLimitAmps]);
  const autoHubSampling = useSettingsStore((s) => s.values[DIAG_SETTINGS.autoHubSampling]);
  useEffect(() => {
    void loadAppSettings();
  }, []);
  return normalizeDiagSettings({ motorWarnAmps, testerLimitAmps, autoHubSampling });
}

// ------------------------------------------------------------------------------------------------ Autonomous auto-stop

/**
 * The app setting for the Autonomous auto-stop (robot/autoStop.ts): STOP an AUTONOMOUS OpMode when the season's AUTO
 * period ends, on every page.  On unless it is false.  OpMode Control's switch and the Autos & Field checkbox show it.
 */
export const AUTO_STOP_AUTO_KEY = 'autoStopAuto';
/** The two local copies it replaces: OpMode Control's switch ('0' = off) and the Autos & Field checkbox (JSON false). */
export const OLD_AUTO_STOP_KEYS = { driver: 'kinetic.driver.autoStop', autos: 'kinetic.autos.opmode.stopAtZero' } as const;

/** The old values as the new setting: off in either one means off; undefined when neither was ever saved. */
export function migratedAutoStop(driverRaw: string | null, autosRaw: string | null): boolean | undefined {
  if (driverRaw == null && autosRaw == null) return undefined;
  return !(driverRaw === '0' || autosRaw === 'false');
}

/** The auto-stop setting now (outside React; before the settings file loads: the localStorage copy). */
export function peekAutoStopAuto(): boolean {
  return useSettingsStore.getState().values[AUTO_STOP_AUTO_KEY] !== false;
}

/** React hook: the auto-stop setting and its setter (loads on first use). */
export function useAutoStopAuto(): [boolean, (on: boolean) => void] {
  const raw = useSettingsStore((s) => s.values[AUTO_STOP_AUTO_KEY]);
  useEffect(() => {
    void loadAppSettings();
  }, []);
  return [raw !== false, (on: boolean) => void setAppSetting(AUTO_STOP_AUTO_KEY, !!on)];
}

/** Once: moves the two old local copies into the setting (when it was never set), then removes them. */
export async function migrateAutoStopSetting(): Promise<void> {
  await loadAppSettings();
  if (useSettingsStore.getState().values[AUTO_STOP_AUTO_KEY] !== undefined) return;
  const on = migratedAutoStop(readLS(OLD_AUTO_STOP_KEYS.driver), readLS(OLD_AUTO_STOP_KEYS.autos));
  if (on === undefined) return;
  await setAppSetting(AUTO_STOP_AUTO_KEY, on);
  removeLS(OLD_AUTO_STOP_KEYS.driver);
  removeLS(OLD_AUTO_STOP_KEYS.autos);
}
