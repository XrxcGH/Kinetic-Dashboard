// Battery and hub power limits shared by the status bar, the battery widgets, the Robot health cards, and the
// diagnostics helpers (robot/hubs.ts), plus the Robot health settings' values and defaults.  Pure (no imports), so
// node tests and other pure modules can use it; robot/selectors.ts re-exports the power limits and lib/appSettings.ts
// the settings (with their storage keys) for the React side.

/** Below this many volts the battery is low (red). */
export const BATTERY_LOW = 12;
/** Below this many volts the battery is getting low (amber). */
export const BATTERY_WARN = 12.6;

export type BatteryLevel = 'low' | 'warn' | 'good';

/**
 * The battery level of a reading.  With `prev` (the level shown last) a level gets worse at once but better only once
 * the reading clears the limit it crossed by BATTERY_HYSTERESIS_V, so a battery wandering around a limit does not flip
 * the badge back and forth.  `limits` are a card's own Low and Getting low limits (absent: BATTERY_LIMITS).
 */
export function batteryLevel(volts: number, prev?: BatteryLevel | null, limits: BatteryLimits = BATTERY_LIMITS): BatteryLevel {
  const raw: BatteryLevel = volts < limits.errBelow ? 'low' : volts < limits.warnBelow ? 'warn' : 'good';
  if (!prev || LEVEL_RANK[raw] <= LEVEL_RANK[prev]) return raw;
  const clears = (limit: number) => volts >= limit + BATTERY_HYSTERESIS_V - 1e-9;
  if (prev === 'low' && !clears(limits.errBelow)) return 'low';
  return clears(limits.warnBelow) ? 'good' : 'warn';
}

/** A hub input at or below this many volts while code runs is a brownout sign (REV Control Hub troubleshooting). */
export const BROWNOUT_V = 9;
/** The lowest input voltage a REV hub is rated for (REV Control Hub basics). */
export const HUB_MIN_INPUT_V = 8;
/** Below this many volts the hub LED blinks orange (REV LED codes). */
export const HUB_LED_ORANGE_V = 7;
/**
 * Two hubs on one battery that differ by more than this at rest point at a plug or cable (Kinetic proposal from the
 * research runs; confirmed or changed by the on-robot measurement, DIAGNOSTICS T10).
 */
export const HUB_GAP_V = 0.5;
/** The full scale of a motor current bar, in amps (REV's continuous motor port rating). */
export const MOTOR_BAR_MAX_A = 10;
/** The hub firmware the SDK itself warns below. */
export const HUB_FIRMWARE_FLOOR = '1.8.2';
/** A hub reading at or below this many volts means no battery (USB power only), not a brownout (as PowerGuard). */
export const NO_BATTERY_V = 0.5;

// ------------------------------------------------------------------------------------------------ battery rule set

/** A level gets better only once the reading is this many volts past the limit it crossed (batteryLevel). */
export const BATTERY_HYSTERESIS_V = 0.05;

/** A battery card's limits: Getting low below warnBelow, Low below errBelow. */
export interface BatteryLimits {
  warnBelow: number;
  errBelow: number;
}

/** The app's battery limits (BATTERY_WARN and BATTERY_LOW). */
export const BATTERY_LIMITS: Readonly<BatteryLimits> = { warnBelow: BATTERY_WARN, errBelow: BATTERY_LOW };

const LEVEL_RANK: Record<BatteryLevel, number> = { low: 0, warn: 1, good: 2 };

/**
 * What a battery badge shows: the level at rest.  While an OpMode is in INIT or running (the battery sags under load, so
 * the resting limits do not apply) a battery that was good at rest shows 'load' (neutral), one that was getting low or
 * low keeps that word, and any battery shows 'brownout' at or below BROWNOUT_V.
 */
export type BatteryStatus = BatteryLevel | 'load' | 'brownout' | 'old';

/** One wording for every battery badge, card, and check: icon, word, and badge tone. */
export const BATTERY_TEXT: Readonly<Record<BatteryStatus, { icon: string; word: string; tone: 'ok' | 'warn' | 'err' | 'off' }>> = {
  good: { icon: '✓', word: 'Good', tone: 'ok' },
  warn: { icon: '!', word: 'Getting low', tone: 'warn' },
  low: { icon: '✕', word: 'Low: charge it', tone: 'err' },
  load: { icon: '•', word: 'Under load', tone: 'off' },
  brownout: { icon: '✕', word: 'Possible brownout', tone: 'err' },
  old: { icon: '•', word: 'Not live', tone: 'off' },
};

/** The status of a reading the robot no longer confirms: a warning stays, and anything else is only not live. */
export function oldBatteryStatus(status: BatteryStatus): BatteryStatus {
  return status === 'good' || status === 'load' ? 'old' : status;
}

/**
 * The badge status from the last level at rest (null: no reading at rest yet).  While an OpMode runs, 'brownout' at or
 * below BROWNOUT_V (or a card's own Low limit, when that is lower).
 */
export function batteryStatus(volts: number, opRunning: boolean, level: BatteryLevel | null, limits: BatteryLimits = BATTERY_LIMITS): BatteryStatus {
  if (opRunning && volts <= Math.min(BROWNOUT_V, limits.errBelow)) return 'brownout';
  if (level === null || (opRunning && level === 'good')) return 'load';
  return level;
}

/**
 * Keeps the last level of one battery reading for batteryLevel's hysteresis.  `level(volts)` moves it on; `peek()`
 * is the last level without a new reading (null before the first, and after `reset()`).
 */
export interface BatteryLevelTracker {
  level(volts: number): BatteryLevel;
  peek(): BatteryLevel | null;
  reset(): void;
}

export function batteryLevelTracker(limits: BatteryLimits = BATTERY_LIMITS): BatteryLevelTracker {
  let last: BatteryLevel | null = null;
  return {
    level(volts) {
      last = batteryLevel(volts, last, limits);
      return last;
    },
    peek: () => last,
    reset() {
      last = null;
    },
  };
}

/** true when `limits` are the app's own (a card with them shares the app's one battery level). */
export function isDefaultBatteryLimits(limits: BatteryLimits): boolean {
  return limits.warnBelow === BATTERY_WARN && limits.errBelow === BATTERY_LOW;
}

// ------------------------------------------------------------------------------------------------ Robot health settings

/**
 * The Robot health settings (Settings > Network, "Robot health"; stored under the lib/appSettings.ts DIAG_SETTINGS
 * keys).  motorWarnAmps: the Motor current marker and the app-side over-current fault.  testerLimitAmps: the Device
 * Tester's current limit at start (Off is a per-session choice in the tester, never stored).  autoHubSampling: turn on
 * hub-only readings at 1 Hz while a Hubs card or Hub health widget is visible.
 */
export interface DiagSettings {
  motorWarnAmps: number;
  testerLimitAmps: number;
  autoHubSampling: boolean;
}

/** Defaults: 8 A is Kinetic's proposal, below REV's 10 A continuous motor port rating (PowerGuard uses the same). */
export const DIAG_SETTING_DEFAULTS: Readonly<DiagSettings> = { motorWarnAmps: 8, testerLimitAmps: 8, autoHubSampling: true };

/** Allowed ranges, in amps.  The tester accepts down to 0.1 A only to check the guard on a free-spinning motor. */
export const MOTOR_WARN_AMPS_RANGE = { min: 1, max: 15 } as const;
export const TESTER_LIMIT_AMPS_RANGE = { min: 0.1, max: 15 } as const;

function amps(v: unknown, range: { min: number; max: number }, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(range.max, Math.max(range.min, n)) * 10) / 10;
}

/** Cleans stored values: numbers clamped to their range (one decimal), anything missing or invalid uses the default. */
export function normalizeDiagSettings(raw: Partial<Record<keyof DiagSettings, unknown>> | null | undefined): DiagSettings {
  const r = raw ?? {};
  return {
    motorWarnAmps: amps(r.motorWarnAmps, MOTOR_WARN_AMPS_RANGE, DIAG_SETTING_DEFAULTS.motorWarnAmps),
    testerLimitAmps: amps(r.testerLimitAmps, TESTER_LIMIT_AMPS_RANGE, DIAG_SETTING_DEFAULTS.testerLimitAmps),
    autoHubSampling: typeof r.autoHubSampling === 'boolean' ? r.autoHubSampling : DIAG_SETTING_DEFAULTS.autoHubSampling,
  };
}
