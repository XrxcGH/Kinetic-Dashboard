// Battery and hub power limits shared by the status bar, the battery widgets, the Robot health cards, and the
// diagnostics helpers (robot/hubs.ts), plus the Robot health settings' values and defaults.  Pure (only the pure
// shared/program and shared/platform constants, item 12 plan P3), so node tests and other pure modules can use it;
// robot/selectors.ts re-exports the power limits and lib/appSettings.ts the settings (with their storage keys) for the
// React side.
import { FTC_RC_DIAG_DEFAULTS, FTC_RC_POWER } from '../../shared/platform/ftc-rc.ts';
import { FTC_BATTERY } from '../../shared/program/ftc.ts';

/** Below this many volts the battery is low (red). */
export const BATTERY_LOW = FTC_BATTERY.low;
/** Below this many volts the battery is getting low (amber). */
export const BATTERY_WARN = FTC_BATTERY.warn;

export type BatteryLevel = 'low' | 'warn' | 'good';

export function batteryLevel(volts: number): BatteryLevel {
  return volts < BATTERY_LOW ? 'low' : volts < BATTERY_WARN ? 'warn' : 'good';
}

/** A hub input at or below this many volts while code runs is a brownout sign (REV Control Hub troubleshooting). */
export const BROWNOUT_V = FTC_RC_POWER.brownoutV;
/** The lowest input voltage a REV hub is rated for (REV Control Hub basics). */
export const HUB_MIN_INPUT_V = FTC_RC_POWER.hubMinInputV;
/** Below this many volts the hub LED blinks orange (REV LED codes). */
export const HUB_LED_ORANGE_V = FTC_RC_POWER.hubLedOrangeV;
/**
 * Two hubs on one battery that differ by more than this at rest point at a plug or cable (Kinetic proposal from the
 * research runs; confirmed or changed by the on-robot measurement, DIAGNOSTICS T10).
 */
export const HUB_GAP_V = FTC_RC_POWER.hubGapV;
/** The full scale of a motor current bar, in amps (REV's continuous motor port rating). */
export const MOTOR_BAR_MAX_A = FTC_RC_POWER.motorBarMaxA;
/** The hub firmware the SDK itself warns below. */
export const HUB_FIRMWARE_FLOOR = FTC_RC_POWER.hubFirmwareFloor;
/** A hub reading at or below this many volts means no battery (USB power only), not a brownout (as PowerGuard). */
export const NO_BATTERY_V = FTC_RC_POWER.noBatteryV;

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
export const DIAG_SETTING_DEFAULTS: Readonly<DiagSettings> = { ...FTC_RC_DIAG_DEFAULTS };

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
