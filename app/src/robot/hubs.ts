// Robot health from the hub readings (DIAGNOSTICS-SPEC §4.2, §4.3, §4.9): one row per REV hub from the `devices`
// message plus the HW/<hub>/* topics, the input-voltage verdicts, hub firmware parsing and checks, the voltage gap
// between hubs, the LED address blink text, the motor current bars, and the app-side fault detector.  Pure: the only
// runtime imports are shared/protocol.ts, powerLimits.ts, and lib/format.ts (with their .ts suffix, so node tests can
// load this file).  The fault store is robot/diagFaults.ts; the toasts and the latching subscription live elsewhere.
import { hubTopic, type DeviceInfo, type HubTopicProp } from '../../shared/protocol.ts';
import {
  BATTERY_LOW,
  BATTERY_TEXT,
  BATTERY_WARN,
  BROWNOUT_V,
  HUB_FIRMWARE_FLOOR,
  HUB_GAP_V,
  HUB_LED_ORANGE_V,
  HUB_MIN_INPUT_V,
  MOTOR_BAR_MAX_A,
  NO_BATTERY_V,
  type DiagSettings,
} from './powerLimits.ts';
import { formatNumber } from '../lib/format.ts';
import { plural } from '../lib/text.ts';

/** Topic values, as the robot store keeps them. */
export type TopicValues = Readonly<Record<string, unknown>>;

// ------------------------------------------------------------------------------------------------ value helpers

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

/** Volts or amps with one decimal: 8.7 -> "8.7", 9 -> "9.0". */
export function oneDecimal(v: number): string {
  return formatNumber(Math.round(v * 10) / 10, 1);
}

/** A whole-volt limit without decimals (9 -> "9"), else one decimal. */
function limitText(v: number): string {
  return Number.isInteger(v) ? String(v) : oneDecimal(v);
}

/** Local clock time "14:02" for a Date.now()-style ms value. */
export function clockHM(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ------------------------------------------------------------------------------------------------ hub rows

export type BulkMode = 'OFF' | 'AUTO' | 'MANUAL';

/** One REV hub: identity from `devices` (null when the library did not report it) and its live readings (null = none). */
export interface HubRow {
  name: string;
  address: number | null;
  /** true = the hub the Robot Controller talks to directly; false = a child on RS485; null = not reported. */
  parent: boolean | null;
  firmware: string | null;
  serial: string | null;
  /** The Control Hub's built-in module (libraries after 1.8.2; older ones send the serial "(embedded)"). */
  embedded: boolean;
  /** A child on RS485: its parent hub's name (libraries after 1.8.2), else null. */
  via: string | null;
  inputV: number | null;
  minInputV: number | null;
  currentA: number | null;
  auxV: number | null;
  gpioA: number | null;
  i2cA: number | null;
  tempC: number | null;
  notResponding: boolean | null;
  /** OFF, AUTO, or MANUAL; any other text is kept as the robot sent it. */
  bulkMode: string | null;
}

/** The LynxModule entries of a device list, parents first, then by address, then by name. */
export function hubDevices(devices: readonly DeviceInfo[] | null | undefined): DeviceInfo[] {
  return (devices ?? [])
    .filter((d) => d.type === 'LynxModule')
    .sort((a, b) => {
      const pa = a.hub?.parent ? 0 : 1;
      const pb = b.hub?.parent ? 0 : 1;
      const aa = a.hub?.address ?? Number.MAX_SAFE_INTEGER;
      const ab = b.hub?.address ?? Number.MAX_SAFE_INTEGER;
      return pa - pb || aa - ab || a.name.localeCompare(b.name);
    });
}

/** Hub rows from the device list and the current topic values. */
export function hubRows(devices: readonly DeviceInfo[] | null | undefined, values: TopicValues): HubRow[] {
  return hubDevices(devices).map((d) => {
    const v = (p: HubTopicProp) => values[hubTopic(d.name, p)];
    const bulk = v('bulkMode');
    return {
      name: d.name,
      address: d.hub && Number.isInteger(d.hub.address) ? d.hub.address : null,
      parent: d.hub ? !!d.hub.parent : null,
      firmware: d.hub?.firmware ?? null,
      serial: d.hub?.serial ?? null,
      embedded: !!d.hub?.embedded,
      via: d.hub?.via ?? null,
      inputV: num(v('inputV')),
      minInputV: num(v('minInputV')),
      currentA: num(v('currentA')),
      auxV: num(v('auxV')),
      gpioA: num(v('gpioA')),
      i2cA: num(v('i2cA')),
      tempC: num(v('tempC')),
      notResponding: bool(v('notResponding')),
      bulkMode: typeof bulk === 'string' && bulk.trim() ? bulk.trim().toUpperCase() : null,
    };
  });
}

/** true when at least one hub reported a live reading (false: sampling off, or a library without hub readings). */
export function hasHubReadings(rows: readonly HubRow[]): boolean {
  return rows.some((r) => r.inputV != null || r.currentA != null || r.notResponding != null || r.bulkMode != null);
}

// ------------------------------------------------------------------------------------------------ verdicts (§4.3)

export type VerdictId =
  | 'good'
  | 'gettingLow'
  | 'low'
  | 'brownout'
  | 'belowMin'
  | 'ledOrange'
  | 'notResponding'
  | 'noBattery'
  | 'underLoad'
  | 'noReading'
  | 'gap';

/** A verdict is always an icon and words, never color alone; tone is the badge class (ok, warn, err, off). */
export interface HubVerdict {
  id: VerdictId;
  icon: string;
  text: string;
  tone: 'ok' | 'warn' | 'err' | 'off';
}

/** A minimum reading that is a brownout sign: at or below 9 V, but above the no-battery floor (USB power only). */
export function isBrownoutMin(volts: number | null | undefined): boolean {
  return volts != null && Number.isFinite(volts) && volts > NO_BATTERY_V && volts <= BROWNOUT_V;
}

/**
 * The input-voltage verdict of one hub (§4.3), worst first: not responding; no battery (a reading at or below 0.5 V,
 * USB power only, like PowerGuard's noBattery); below 7 V (the LED blinks orange); below
 * 8 V (the hub's minimum input); minimum since INIT at or below 9 V (possible brownout, with its time when the fault
 * was latched); then, only while no OpMode runs, the battery's resting levels (below 12.0 V low, below 12.6 V getting
 * low, else good).  While an OpMode runs the input sags under load, so the resting levels do not apply ("Under load").
 */
export function hubVerdict(row: HubRow, opRunning: boolean, brownoutAt?: number | null): HubVerdict {
  if (row.notResponding) return { id: 'notResponding', icon: '✕', text: 'Not responding', tone: 'err' };
  const v = row.inputV;
  if (v != null && v <= NO_BATTERY_V) return { id: 'noBattery', icon: '✕', text: 'No 12 V battery reading', tone: 'err' };
  if (v != null && v < HUB_LED_ORANGE_V) {
    return { id: 'ledOrange', icon: '✕', text: `The hub LED blinks orange below ${limitText(HUB_LED_ORANGE_V)} V`, tone: 'err' };
  }
  if (v != null && v < HUB_MIN_INPUT_V) {
    return { id: 'belowMin', icon: '✕', text: `Below the hub's minimum input (${limitText(HUB_MIN_INPUT_V)} V)`, tone: 'err' };
  }
  if (isBrownoutMin(row.minInputV)) {
    const at = brownoutAt != null && Number.isFinite(brownoutAt) ? ` at ${clockHM(brownoutAt)}` : '';
    return { id: 'brownout', icon: '✕', text: `Possible brownout${at}`, tone: 'err' };
  }
  if (v == null) return { id: 'noReading', icon: '–', text: 'No reading', tone: 'off' };
  // The words of BATTERY_TEXT; a hub verdict stays raw (no hysteresis), with its input printed to two decimals.
  const t = (id: HubVerdict['id'], k: keyof typeof BATTERY_TEXT): HubVerdict => ({ id, icon: BATTERY_TEXT[k].icon, text: BATTERY_TEXT[k].word, tone: BATTERY_TEXT[k].tone });
  if (opRunning) return t('underLoad', 'load');
  if (v < BATTERY_LOW) return t('low', 'low');
  if (v < BATTERY_WARN) return t('gettingLow', 'warn');
  return t('good', 'good');
}

/** The input-voltage gap between hubs: lowest and highest responding hub with a reading; null with fewer than two. */
export interface VoltageGap {
  gapV: number;
  lowHub: string;
  highHub: string;
  /** More than HUB_GAP_V apart. */
  over: boolean;
}

export function voltageGap(rows: readonly HubRow[]): VoltageGap | null {
  const live = rows.filter((r) => r.inputV != null && !r.notResponding) as (HubRow & { inputV: number })[];
  if (live.length < 2) return null;
  let low = live[0];
  let high = live[0];
  for (const r of live) {
    if (r.inputV < low.inputV) low = r;
    if (r.inputV > high.inputV) high = r;
  }
  const gapV = Math.round((high.inputV - low.inputV) * 1000) / 1000;
  return { gapV, lowHub: low.name, highHub: high.name, over: gapV > HUB_GAP_V };
}

/** The gap warning (§4.3): two hubs more than 0.5 V apart while no OpMode runs; null otherwise. */
export function gapVerdict(rows: readonly HubRow[], opRunning: boolean): HubVerdict | null {
  const g = voltageGap(rows);
  if (!g || !g.over || opRunning) return null;
  return { id: 'gap', icon: '!', text: `Check the XT30 plug and cable on ${g.lowHub}`, tone: 'warn' };
}

// ------------------------------------------------------------------------------------------------ LED address blinks

/** The Control Hub's built-in hub address. */
const CONTROL_HUB_ADDRESS = 173;

/**
 * "LED: 2 blue blinks": an Expansion Hub (firmware 1.7.0 or newer) blinks its address in blue about every 5 s.  null
 * for an unknown or invalid address and for the Control Hub's built-in hub (address 173, unless the library says it is
 * a child).
 */
export function blinkText(address: number | null | undefined, parent: boolean | null | undefined): string | null {
  if (address == null || !Number.isInteger(address) || address < 1 || address > 254) return null;
  if (address === CONTROL_HUB_ADDRESS && parent !== false) return null;
  return `LED: ${plural(address, 'blue blink')}`;
}

// ------------------------------------------------------------------------------------------------ firmware (§4.9)

export interface FirmwareVersion {
  major: number;
  minor: number;
  eng: number;
  /** "1.8.2" */
  text: string;
}

function version(major: number, minor: number, eng: number): FirmwareVersion {
  return { major, minor, eng, text: `${major}.${minor}.${eng}` };
}

/**
 * Parses a hub firmware string: the "Maj: 1, Min: 8, Eng: 2" form (any order, any separators) or a dotted "1.8.2"
 * anywhere in the text.  null for anything else (the exact SDK string is unverified, so unknown text is never guessed).
 */
export function parseFirmware(raw: string | null | undefined): FirmwareVersion | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const field = (name: string) => {
    const m = new RegExp(`\\b${name}\\w*\\s*[:=]?\\s*(\\d+)`, 'i').exec(raw);
    return m ? Number(m[1]) : null;
  };
  const maj = field('maj');
  const min = field('min');
  const eng = field('eng');
  if (maj != null && min != null && eng != null) return version(maj, min, eng);
  const d = /(?:^|[^\d.])(\d+)\.(\d+)\.(\d+)(?![\d.])/.exec(raw);
  return d ? version(Number(d[1]), Number(d[2]), Number(d[3])) : null;
}

/** Negative when a is older than b, 0 when equal, positive when newer. */
export function compareFirmware(a: FirmwareVersion, b: FirmwareVersion): number {
  return a.major - b.major || a.minor - b.minor || a.eng - b.eng;
}

const FLOOR = parseFirmware(HUB_FIRMWARE_FLOOR) as FirmwareVersion;

export interface HubFirmware {
  name: string;
  /** The firmware text the robot sent; null when not reported. */
  raw: string | null;
  version: FirmwareVersion | null;
  /** Older than 1.8.2 (the SDK's own warning floor). */
  belowFloor: boolean;
}

export interface HubFirmwareStatus {
  hubs: HubFirmware[];
  /** At least two hubs report different parsed versions. */
  mismatch: boolean;
  /**
   * The overall result: old (a hub is below 1.8.2), mismatch, unknown (no hubs, or a hub's firmware is missing or
   * unparsed), or ok (every hub on the same parsed version, 1.8.2 or newer).
   */
  worst: 'ok' | 'old' | 'mismatch' | 'unknown';
}

/** The hub firmware check (Hubs card, Test Day `hub-firmware`, and Drive Tuning's Setup step before Road Runner tests). */
export function hubFirmwareStatus(devices: readonly DeviceInfo[] | null | undefined): HubFirmwareStatus {
  const hubs = hubDevices(devices).map((d): HubFirmware => {
    const raw = d.hub?.firmware ?? null;
    const v = parseFirmware(raw);
    return { name: d.name, raw, version: v, belowFloor: v != null && compareFirmware(v, FLOOR) < 0 };
  });
  const versions = new Set(hubs.filter((h) => h.version).map((h) => (h.version as FirmwareVersion).text));
  const mismatch = versions.size > 1;
  const worst: HubFirmwareStatus['worst'] = hubs.some((h) => h.belowFloor)
    ? 'old'
    : mismatch
      ? 'mismatch'
      : hubs.length === 0 || hubs.some((h) => !h.version)
        ? 'unknown'
        : 'ok';
  return { hubs, mismatch, worst };
}

// ------------------------------------------------------------------------------------------------ motor current bars

export interface MotorBar {
  name: string;
  port: number | null;
  /** HW/<motor>/current in amps; null when not reported (monitor off, or scope hubs). */
  amps: number | null;
  /** amps on the bar's 0 to 10 A scale, clamped to 0..1. */
  frac: number;
  /** Above the warning setting right now (the Over-current chip needs two readings in a row: detectFaults). */
  above: boolean;
}

export interface MotorBarGroup {
  /** The hub's configuration name; null when the library did not say which hub the motor is on. */
  hub: string | null;
  bars: MotorBar[];
}

/** amps as a fraction of the bar's full scale (0 to 10 A), clamped to 0..1. */
export function barFrac(amps: number | null | undefined): number {
  if (amps == null || !Number.isFinite(amps)) return 0;
  return Math.min(1, Math.max(0, amps / MOTOR_BAR_MAX_A));
}

/**
 * The hub of a device: DeviceInfo.hubName; else the hub its connection text names, either by name at the start (the
 * simulator's "Control Hub, port 2" or "Control Hub, I2C bus 1") or by the SDK's module address ("USB DQ12AB; module 2;
 * port 0", when exactly one listed hub has that address); else null.
 */
export function deviceHub(d: DeviceInfo, hubs: readonly DeviceInfo[]): string | null {
  if (d.hubName) return d.hubName;
  const conn = d.connection ?? '';
  const byName = /^([^,;]+),/.exec(conn);
  if (byName && hubs.some((h) => h.name === byName[1].trim())) return byName[1].trim();
  const byModule = /\bmodule\s+(\d+)\b/i.exec(conn);
  if (byModule) {
    const same = hubs.filter((h) => h.hub?.address === Number(byModule[1]));
    if (same.length === 1) return same[0].name;
  }
  return null;
}

/** One bar per DC motor, grouped by hub (in hub order, unknown hub last) and sorted by port. */
export function motorCurrentBars(
  devices: readonly DeviceInfo[] | null | undefined,
  values: TopicValues,
  warnAmps: number,
): MotorBarGroup[] {
  const hubs = hubDevices(devices);
  const hubNames = hubs.map((h) => h.name);
  const groups = new Map<string | null, MotorBar[]>();
  for (const d of devices ?? []) {
    if (d.type !== 'DcMotor') continue;
    const hub = deviceHub(d, hubs);
    const amps = num(values[`HW/${d.name}/current`]);
    const bar: MotorBar = {
      name: d.name,
      port: d.port != null && Number.isFinite(d.port) ? d.port : null,
      amps,
      frac: barFrac(amps),
      above: amps != null && amps > warnAmps,
    };
    const list = groups.get(hub) ?? [];
    list.push(bar);
    groups.set(hub, list);
  }
  const order = (h: string | null) => (h == null ? Number.MAX_SAFE_INTEGER : hubNames.includes(h) ? hubNames.indexOf(h) : hubNames.length);
  return [...groups.entries()]
    .sort(([a], [b]) => order(a) - order(b) || (a ?? '').localeCompare(b ?? ''))
    .map(([hub, bars]) => ({
      hub,
      bars: bars.sort((a, b) => (a.port ?? 99) - (b.port ?? 99) || a.name.localeCompare(b.name)),
    }));
}

// ------------------------------------------------------------------------------------------------ app-side faults

/** brownout, overCurrent, and hubUnresponsive come from detectFaults; testFault mirrors the Device Tester's Tester/Fault. */
export type DiagFaultKind = 'brownout' | 'overCurrent' | 'hubUnresponsive' | 'testFault';

/** One latched fault (robot/diagFaults.ts keeps them until the user clears them). */
export interface DiagFault {
  id: string;
  kind: DiagFaultKind;
  /** Date.now() when it was seen. */
  at: number;
  /** The hub or motor name ("" when none). */
  what: string;
  /** The volts or amps that tripped it (0 when there is none). */
  value: number;
  /** One plain-language sentence that ends with what to check and "then press Clear." */
  message: string;
}

/**
 * The one name of each fault kind, used everywhere a fault is named: the Hubs card's fault list, the status bar's fault
 * chip, and the recording's `diag` marks ("Possible brownout: Control Hub").
 */
export const FAULT_LABEL: Readonly<Record<DiagFaultKind, string>> = Object.freeze({
  brownout: 'Possible brownout',
  overCurrent: 'Over-current',
  hubUnresponsive: 'Hub not responding',
  testFault: 'Test stopped',
});

export function faultId(kind: DiagFaultKind, what: string, at: number): string {
  return `${kind}:${what}:${at}`;
}

/**
 * What the fault detector reads each time: the hub rows and the motor currents, at one moment.  Build one only when
 * new readings arrived: the robot store keeps a topic's last value, so one stale value passed twice would count as two
 * readings in a row.
 */
export interface HealthSample {
  /** Date.now() */
  at: number;
  hubs: readonly HubRow[];
  motors: readonly { name: string; amps: number | null }[];
}

/** What detectFaults remembers between samples (pass back the returned state; null at the start). */
export interface FaultScanState {
  /** Hubs whose minimum was at or below 9 V last time. */
  brownout: Readonly<Record<string, boolean>>;
  /** Hubs that were not responding last time. */
  unresponsive: Readonly<Record<string, boolean>>;
  /** Readings in a row above the warning setting, per motor. */
  overCount: Readonly<Record<string, number>>;
}

/** The motor currents of a device list, for a HealthSample. */
export function motorAmps(devices: readonly DeviceInfo[] | null | undefined, values: TopicValues): { name: string; amps: number | null }[] {
  return (devices ?? []).filter((d) => d.type === 'DcMotor').map((d) => ({ name: d.name, amps: num(values[`HW/${d.name}/current`]) }));
}

/**
 * New app-side faults in one sample, with no side effects: a hub's minimum input falls to 9 V or lower (possible
 * brownout); a hub stops responding; a motor reads above the warning setting on two readings in a row.  Each fault is
 * reported once, when its condition starts; it can come again only after the condition ends (a new OpMode INIT resets
 * the minimum, the hub answers again, the current falls).  A missing reading never starts or ends a condition.
 */
export function detectFaults(
  prev: FaultScanState | null,
  sample: HealthSample,
  settings: Pick<DiagSettings, 'motorWarnAmps'>,
): { faults: DiagFault[]; state: FaultScanState } {
  const faults: DiagFault[] = [];
  const brownout: Record<string, boolean> = { ...(prev?.brownout ?? {}) };
  const unresponsive: Record<string, boolean> = { ...(prev?.unresponsive ?? {}) };
  const overCount: Record<string, number> = { ...(prev?.overCount ?? {}) };
  const add = (kind: DiagFaultKind, what: string, value: number, message: string) =>
    faults.push({ id: faultId(kind, what, sample.at), kind, at: sample.at, what, value, message });

  for (const h of sample.hubs) {
    if (h.minInputV != null) {
      const low = isBrownoutMin(h.minInputV);
      if (low && !brownout[h.name]) {
        add(
          'brownout',
          h.name,
          h.minInputV,
          `Possible brownout: ${h.name} input fell to ${oneDecimal(h.minInputV)} V (${limitText(BROWNOUT_V)} V or lower is a ` +
            'brownout sign). Check the battery charge and the XT30 plugs, then press Clear.',
        );
      }
      brownout[h.name] = low;
    }
    if (h.notResponding != null) {
      if (h.notResponding && !unresponsive[h.name]) {
        add(
          'hubUnresponsive',
          h.name,
          0,
          `${h.name} stopped responding. Check its power and cable, and the hub LED (Hub LED codes on the Hardware page), then press Clear.`,
        );
      }
      unresponsive[h.name] = h.notResponding;
    }
  }

  const warn = settings.motorWarnAmps;
  for (const m of sample.motors) {
    if (m.amps == null || !Number.isFinite(m.amps)) continue;
    const n = m.amps > warn ? (overCount[m.name] ?? 0) + 1 : 0;
    if (n === 2) {
      add(
        'overCurrent',
        m.name,
        m.amps,
        `${m.name} drew ${oneDecimal(m.amps)} A, above the ${oneDecimal(warn)} A warning level on two readings in a row. ` +
          'Check for binding or a stall, then press Clear.',
      );
    }
    overCount[m.name] = Math.min(n, 2);
  }
  return { faults, state: { brownout, unresponsive, overCount } };
}
