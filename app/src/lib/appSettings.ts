// App settings stored by the Electron main process (native.app.getSettings / setSettings), with a localStorage
// fallback in a plain browser.  Known keys: projectDir (FTC project folder), recentHosts (string[]), fieldDefaults
// (FieldAppDefaults: the field preset, frame, and robot size new Field widgets and the Autos page follow),
// teamIdentity (TeamIdentity: the team number and name shown in the status bar and on exported images), and the Robot
// health keys in DIAG_SETTINGS (diag.motorWarnAmps, diag.testerLimitAmps, and diag.autoHubSampling).  Theme colors:
// themeColors (lib/themeModel.ts ThemeColorsSetting; the old accentColor is only read, never rewritten) and themePaint
// (the first-paint colors main reads at launch, written by lib/themeColors.ts).
import { useEffect } from 'react';
import { create } from 'zustand';
import { isElectron, native } from './ipc';
import type { FieldAppDefaults } from './fieldDefaults';
import { TEAM_IDENTITY_KEY, normalizeTeamIdentity, type TeamIdentity } from './teamIdentity';
import { normalizeDiagSettings, type DiagSettings } from '../robot/powerLimits';
import { DEFAULT_PLATFORM, DEFAULT_PROGRAM, type PlatformId, type ProgramId } from '@shared/program/types';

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

// ------------------------------------------------------------------------------------------------ scoped keys

// The reserved settings `program` and `platform` (plan P9) are PROGRAM_SETTING_KEY and PLATFORM_SETTING_KEY in
// shared/program/types.ts; nothing writes them in 1.x.
export { PLATFORM_SETTING_KEY, PROGRAM_SETTING_KEY } from '@shared/program/types';

/**
 * Keys that belong to the program (FRC-SPEC §2.4, plan P5): each program keeps its own value.  App settings and
 * localStorage keys alike; the owner of each key is named beside it (tests/scopedKeys.test.mjs checks that each one
 * still exists).  Keys that are not on this branch yet join this list when they arrive: the FRC event mode (S11), the
 * scouting event, API key names in use, and the laptop role.
 */
export const PROGRAM_SCOPED_KEYS: readonly string[] = [
  'projectDir', // this file
  'recentHosts', // shell/ConnectionBar.tsx: recent robot addresses
  'fieldDefaults', // FIELD_DEFAULTS_KEY, this file
  'teamIdentity', // TEAM_IDENTITY_KEY, lib/teamIdentity.ts
  'diag.motorWarnAmps', // DIAG_SETTINGS, this file
  'diag.testerLimitAmps',
  'diag.autoHubSampling',
  'competitionMode', // COMPETITION_SETTING_KEY, shared/protocol.ts
  'season.active', // SEASON_CHOICE_KEY, lib/season.ts
  'testingPatterns', // TESTING_PATTERNS_KEY, dashboard/robotEvents.ts (Developer test patterns)
  'controls', // CONTROLS_KEY, controllers/bindingsModel.ts (Controllers profiles)
  'controlsRemoved', // CONTROLS_REMOVED_KEY, controllers/bindingsModel.ts
  'kinetic.layouts', // the named layouts' index, dashboard/layoutPersistence.ts (localStorage)
  'kinetic.testday.file', // the Test Day checklist path, pages/TestDayPage.tsx (localStorage)
  'showGrid', // SHOW_GRID_KEY, dashboard/layoutSettings.ts
  'matchAlliance', // the alliance chip choice, robot/alliance.ts
  'tests.run', // RUN_SETTINGS_KEY, tuning/runSettings.ts (Run options)
  'practice.sounds', // SOUNDS_SETTING_KEY, practice/soundCues.ts (sound settings and per-cue custom files)
  'kinetic.field3d.renderMode', // RENDER_MODE_KEY, pages/field3d/RenderModeRow.tsx (localStorage)
  'kinetic.field3d.views', // VIEWS_KEY, pages/field3d/Field3dView.tsx: saved 3D views (localStorage)
  'field3d.simRun', // SIM_SETTING_KEY, pages/field3d/sourceModel.ts: each project's sim command and log folder
];

/** Key prefixes that belong to the program: one key per layout name (dashboard/layoutPersistence.ts, localStorage). */
export const PROGRAM_SCOPED_PREFIXES: readonly string[] = ['kinetic.layout.', 'kinetic.layoutPending.', 'kinetic.layoutAuto.'];

/**
 * Keys that follow the robot controller rather than the game (FRC-SPEC §2.4, plan P5): the connection preset and Connect
 * over (robot/store.ts, localStorage), the port overrides (ROBOT_PORTS_KEY, robot/portProbe.ts, localStorage), and the
 * deploy target (pages/code/DeployTab.tsx).
 */
export const PLATFORM_SCOPED_KEYS: readonly string[] = ['kinetic.connection', 'kinetic.robotPorts', 'deployTarget', 'deployWifiAddress'];

/** true for a key each program keeps on its own (PROGRAM_SCOPED_KEYS and PROGRAM_SCOPED_PREFIXES). */
export function isProgramScopedKey(key: string): boolean {
  return PROGRAM_SCOPED_KEYS.includes(key) || PROGRAM_SCOPED_PREFIXES.some((p) => key.startsWith(p) && key.length > p.length);
}

/** true for a key each platform keeps on its own (PLATFORM_SCOPED_KEYS). */
export function isPlatformScopedKey(key: string): boolean {
  return PLATFORM_SCOPED_KEYS.includes(key);
}

/**
 * The stored key of a setting for `program`: "<program>:<key>" for a program-scoped key, the key itself for a shared
 * one.  On FTC (the only program in 1.x) it is the key itself, so every FTC setting keeps its stored name; the first
 * 2.0.0 launch's migration (plan S2) decides when FTC moves to "ftc:<key>".
 */
export function programKey(key: string, program: ProgramId = DEFAULT_PROGRAM): string {
  return program === DEFAULT_PROGRAM || !isProgramScopedKey(key) ? key : `${program}:${key}`;
}

/** platformKey: as programKey, for keys that follow the robot controller ("<platform>:<key>"); the key itself on ftc-rc. */
export function platformKey(key: string, platform: PlatformId = DEFAULT_PLATFORM): string {
  return platform === DEFAULT_PLATFORM || !isPlatformScopedKey(key) ? key : `${platform}:${key}`;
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
  const value = normalizeFieldDefaults(raw);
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
