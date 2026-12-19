// Pure helpers behind the Robot health cards (DIAGNOSTICS-SPEC §4.2) and the fault watcher (robot/diagWatch.ts): the
// topics a hub table reads, which readings are new since the last look (the fault detector must see each reading
// once), the Loop card's numbers, the bulk-read summary, the versions line, the per-hub firmware notes, and the version
// warnings (§4.9: hub firmware below the SDK's floor or different between hubs, and the season pack's minVersions rows
// with its source).  Pure (only .ts-suffixed runtime imports), so node tests can load it.
import { DIAG_TOPICS, hubTopic, type DeviceInfo, type HelloMsg, type HubTopicProp } from '../../../shared/protocol.ts';
import { sourceLine, type SeasonPack } from '../../../shared/season.ts';
import { HUB_FIRMWARE_FLOOR } from '../../robot/powerLimits.ts';
import {
  compareFirmware,
  hubDevices,
  hubFirmwareStatus,
  hubRows,
  oneDecimal,
  parseFirmware,
  type HealthSample,
  type HubFirmwareStatus,
  type HubRow,
  type TopicValues,
} from '../../robot/hubs.ts';
import { listText } from '../../lib/text.ts';

/** Every hub reading, in the order the tables use them. */
export const HUB_PROPS: readonly HubTopicProp[] = ['inputV', 'minInputV', 'currentA', 'auxV', 'gpioA', 'i2cA', 'tempC', 'notResponding', 'bulkMode'];

/**
 * How long hub readings must have been arriving before a reading no hub reports counts as not reported by this SDK
 * (the slow readings come on every 4th hub pass, so never in the first seconds).
 */
export const NOT_REPORTED_AFTER_MS = 6000;

/** The words for a reading the robot's SDK does not report. */
export const NOT_REPORTED_TEXT = 'Not reported by this SDK';

/** The HW/<hub>/<prop> topics of every hub in a device list. */
export function hubTopicNames(devices: readonly DeviceInfo[] | null | undefined): string[] {
  const out: string[] = [];
  for (const d of hubDevices(devices)) for (const p of HUB_PROPS) out.push(hubTopic(d.name, p));
  return out;
}

/** The HW/<motor>/current topics of every DC motor in a device list. */
export function motorCurrentTopics(devices: readonly DeviceInfo[] | null | undefined): string[] {
  return (devices ?? []).filter((d) => d.type === 'DcMotor').map((d) => `HW/${d.name}/current`);
}

/** A record of topic -> value from parallel name and value lists (what useTopicValues returns). */
export function valuesOf(names: readonly string[], values: readonly unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  names.forEach((n, i) => {
    if (values[i] !== undefined) out[n] = values[i];
  });
  return out;
}

// ------------------------------------------------------------------------------------------------ fresh samples

/** The key under which freshHealthSample remembers when it last counted a motor's current (wall ms). */
const countedKey = (topic: string) => `@${topic}`;

/**
 * The readings that arrived since the last look, as one HealthSample for robot/hubs.ts detectFaults, or null when
 * none did.  `seen` maps each topic to the robot time of the value already looked at; a topic counts as new when its
 * time differs (a robot that restarts its clock goes backward, which is also new).  Only hubs with at least one new
 * reading and motors with a new current are in the sample, so a value the store merely kept is never counted twice.
 *
 * The robot sends a value only when it changes, so a motor that keeps reading the same current sends nothing more.
 * `motorRepeatMs` (the monitor's period while it reads every motor's current; null otherwise) counts such a kept
 * current as one more reading each period.
 */
export function freshHealthSample(
  devices: readonly DeviceInfo[] | null | undefined,
  values: TopicValues,
  valueTs: Readonly<Record<string, number>>,
  seen: Readonly<Record<string, number>>,
  at: number,
  motorRepeatMs: number | null = null,
): { sample: HealthSample | null; seen: Record<string, number> } {
  const next: Record<string, number> = { ...seen };
  const isNew = (topic: string) => {
    const ts = valueTs[topic];
    if (ts === undefined || values[topic] === undefined) return false;
    const fresh = seen[topic] !== ts;
    next[topic] = ts;
    return fresh;
  };
  const isNewMotor = (topic: string) => {
    let fresh = isNew(topic);
    if (!fresh && motorRepeatMs != null && motorRepeatMs > 0 && values[topic] !== undefined) {
      const last = seen[countedKey(topic)];
      fresh = last === undefined || at - last >= motorRepeatMs;
    }
    if (fresh) next[countedKey(topic)] = at;
    return fresh;
  };
  const hubs: HubRow[] = [];
  for (const row of hubRows(devices, values)) {
    let fresh = false;
    for (const p of HUB_PROPS) if (isNew(hubTopic(row.name, p))) fresh = true;
    if (fresh) hubs.push(row);
  }
  const motors: { name: string; amps: number | null }[] = [];
  for (const d of devices ?? []) {
    if (d.type !== 'DcMotor') continue;
    const topic = `HW/${d.name}/current`;
    if (!isNewMotor(topic)) continue;
    const v = values[topic];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    motors.push({ name: d.name, amps: Number.isFinite(n) ? n : null });
  }
  if (!hubs.length && !motors.length) return { sample: null, seen: next };
  return { sample: { at, hubs, motors }, seen: next };
}

// ------------------------------------------------------------------------------------------------ Loop card

export interface LoopReadings {
  loopMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  hz: number | null;
  monitorMs: number | null;
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** The Loop card's topics, in the order loopReadings reads them. */
export const LOOP_TOPICS: readonly string[] = [
  DIAG_TOPICS.loopMs,
  DIAG_TOPICS.loopMsP95,
  DIAG_TOPICS.loopMsMax,
  DIAG_TOPICS.loopHz,
  DIAG_TOPICS.monitorMs,
];

export function loopReadings(values: TopicValues): LoopReadings {
  return {
    loopMs: num(values[DIAG_TOPICS.loopMs]),
    p95Ms: num(values[DIAG_TOPICS.loopMsP95]),
    maxMs: num(values[DIAG_TOPICS.loopMsMax]),
    hz: num(values[DIAG_TOPICS.loopHz]),
    monitorMs: num(values[DIAG_TOPICS.monitorMs]),
  };
}

/** Milliseconds for the Loop card: one decimal under 100 ms, whole numbers above, "Under 0.1 ms", or "—" for none. */
export function msText(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 0.05) return 'Under 0.1 ms';
  return ms >= 100 ? `${Math.round(ms)} ms` : `${oneDecimal(ms)} ms`;
}

/** Loops per second ("—" for none). */
export function hzText(hz: number | null | undefined): string {
  if (hz == null || !Number.isFinite(hz)) return '—';
  return hz >= 100 ? `${Math.round(hz)} Hz` : `${oneDecimal(hz)} Hz`;
}

/** "Kinetic's monitor: 1.4 ms per tick at 1 Hz" (null without a reading). */
export function monitorText(monitorMs: number | null, hz: number | null | undefined): string | null {
  if (monitorMs == null) return null;
  const rate = hz != null && hz > 0 ? ` at ${hz} Hz` : '';
  return `Kinetic's monitor: ${msText(monitorMs).replace(/^Under /, 'under ')} per tick${rate}`;
}

/**
 * The per-hub bulk read modes in one line ("AUTO on Control Hub; OFF on Expansion Hub 2"), hubs grouped by mode in
 * hub order; null when no hub reported its mode.
 */
export function bulkSummary(rows: readonly HubRow[]): string | null {
  const byMode = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.bulkMode) continue;
    const list = byMode.get(r.bulkMode) ?? [];
    list.push(r.name);
    byMode.set(r.bulkMode, list);
  }
  if (!byMode.size) return null;
  return [...byMode.entries()].map(([mode, hubs]) => `${mode} on ${listText(hubs)}`).join('; ');
}

// ------------------------------------------------------------------------------------------------ Hubs card header

/** 'Configuration "Robot1" · SDK 10.1 · RC app 10.1': the parts the robot reported, in that order ([] for none). */
export function versionParts(hello: Pick<HelloMsg, 'robot'> | null | undefined, configName: string | null | undefined): string[] {
  const parts: string[] = [];
  if (configName) parts.push(`Configuration "${configName}"`);
  if (hello?.robot?.sdk) parts.push(`SDK ${hello.robot.sdk}`);
  if (hello?.robot?.rcApp) parts.push(`RC app ${hello.robot.rcApp}`);
  return parts;
}

/**
 * The firmware note of one hub: below the SDK's floor, or older than the newest version another hub runs (the hubs on
 * the newest version get no note, so one old hub is flagged once, not every other hub).
 */
export interface FirmwareNote {
  tone: 'warn';
  icon: string;
  text: string;
}

export function firmwareNote(status: HubFirmwareStatus, hub: string): FirmwareNote | null {
  const me = status.hubs.find((h) => h.name === hub);
  if (!me || !me.version) return null;
  if (me.belowFloor) return { tone: 'warn', icon: '!', text: `Older than ${HUB_FIRMWARE_FLOOR}` };
  if (!status.mismatch) return null;
  const newer = status.hubs.filter((h) => h.name !== hub && h.version && compareFirmware(h.version, me.version!) > 0);
  if (!newer.length) return null;
  const newest = newer.reduce((a, b) => (compareFirmware(b.version!, a.version!) > 0 ? b : a)).version!;
  const onNewest = newer.filter((h) => compareFirmware(h.version!, newest) === 0).map((h) => h.name);
  return { tone: 'warn', icon: '!', text: `Differs from ${listText(onNewest)} (${newest.text})` };
}

/**
 * Whether the hubs' bulk read mode means anything now: an OpMode is in INIT or running.  Each OpMode sets its own mode
 * (gm0's bulk reads), and with no OpMode the SDK leaves the hubs OFF, which is normal.
 */
export function bulkModeActive(opModeActive: boolean): boolean {
  return opModeActive;
}

/** The Bulk reads value with no OpMode in INIT or running (in place of the hub's mode, which no OpMode chose yet). */
export const BULK_SET_BY_OPMODE = 'Set by the OpMode';

/** The hubs whose bulk reads are OFF while an OpMode is in INIT or running (for the gm0 hint under the table). */
export function bulkOffHubs(rows: readonly HubRow[], opModeActive: boolean): string[] {
  if (!bulkModeActive(opModeActive)) return [];
  return rows.filter((r) => r.bulkMode === 'OFF').map((r) => r.name);
}

// ------------------------------------------------------------------------------------------------ version warnings (§4.9)

/** One version line: an icon and words (never color alone). */
export interface VersionNote {
  tone: 'ok' | 'warn' | 'unknown';
  icon: string;
  text: string;
}

const OK_ICON = '✓';
const WARN_ICON = '!';
const UNKNOWN_ICON = '?';

/** "Expansion Hub 2 (1.8.0)" for each hub, in hub order. */
function hubsWithVersions(hubs: HubFirmwareStatus['hubs']): string[] {
  return hubs.map((h) => (h.version ? `${h.name} (${h.version.text})` : h.name));
}

/**
 * The hub firmware warnings for the Hubs card and the Hub health widget, in this order: hubs older than the SDK's own
 * warning floor (1.8.2), then hubs on different versions.  Both show when both are true (an old hub next to a current
 * one).  [] when the firmware is fine or not reported.
 */
export function firmwareWarnings(status: HubFirmwareStatus): VersionNote[] {
  const out: VersionNote[] = [];
  const old = status.hubs.filter((h) => h.belowFloor);
  if (old.length) out.push({ tone: 'warn', icon: WARN_ICON, text: `Firmware older than ${HUB_FIRMWARE_FLOOR} on ${listText(hubsWithVersions(old))}` });
  if (status.mismatch) {
    out.push({ tone: 'warn', icon: WARN_ICON, text: `The hubs run different firmware: ${listText(hubsWithVersions(status.hubs.filter((h) => h.version)))}` });
  }
  return out;
}

/** The numbers of a version ("10.1", "v9.2 (build 3)" -> [10, 1], [9, 2]); null without one (as testday/autoChecks.ts). */
function versionNumbers(text: string | null | undefined): number[] | null {
  const m = /\d+(?:\.\d+)*/.exec(text ?? '');
  return m ? m[0].split('.').map(Number) : null;
}

/** Negative when a is older than b, 0 when equal (missing parts count as 0), positive when newer; null when either has no version. */
function compareVersions(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = versionNumbers(a);
  const y = versionNumbers(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** One season-minimum row of the Hubs card header. */
export interface PackMinimumRow extends VersionNote {
  id: 'sdk' | 'rcApp' | 'hubFirmware';
}

/** The season pack's minimum versions, compared with what the robot reported. */
export interface PackMinimums {
  rows: PackMinimumRow[];
  /** The rule that requires them (the pack's minVersions.rule), or null. */
  rule: string | null;
  /** The pack's source line ("Rules from Competition Manual TU11 (checked 2026-12-02)"), or null without a source. */
  source: string | null;
  /** The SDK or the RC app is below its minimum (the fix is a new SDK in the team's project). */
  sdkBelow: boolean;
  /** A hub's firmware is below the minimum (the fix is REV Hardware Client 2). */
  firmwareBelow: boolean;
}

/**
 * The season minimum rows (§4.9, PRACTICE-MATCH-SPEC §4.1 minVersions): one row for each of the SDK, the RC app, and
 * the hub firmware that the loaded pack names, each at or above (pass), below (warning), or not comparable (unknown).
 * null when no pack is loaded, the pack has no minVersions, or it names no version: Kinetic has no built-in season
 * minimum (the only built-in floor is the hub firmware's 1.8.2, firmwareWarnings).
 */
export function packMinimums(
  pack: Pick<SeasonPack, 'minVersions' | 'source'> | null | undefined,
  robot: { sdk?: string; rcApp?: string } | null | undefined,
  devices: readonly DeviceInfo[] | null | undefined,
): PackMinimums | null {
  const min = pack?.minVersions;
  if (!min || !(min.sdk || min.rcApp || min.hubFirmware)) return null;
  const rows: PackMinimumRow[] = [];
  let sdkBelow = false;
  let firmwareBelow = false;
  const appRow = (id: 'sdk' | 'rcApp', label: string, have: string | undefined, need: string) => {
    const v = have?.trim() || null;
    if (!v) return rows.push({ id, tone: 'unknown', icon: UNKNOWN_ICON, text: `${label} not reported (season minimum ${need})` });
    const d = compareVersions(v, need);
    if (d == null) return rows.push({ id, tone: 'unknown', icon: UNKNOWN_ICON, text: `${label} ${v}: cannot compare with the season minimum (${need})` });
    if (d < 0) {
      sdkBelow = true;
      return rows.push({ id, tone: 'warn', icon: WARN_ICON, text: `${label} ${v}: below the season minimum (${need})` });
    }
    return rows.push({ id, tone: 'ok', icon: OK_ICON, text: `${label} ${v}: at or above the season minimum (${need})` });
  };
  if (min.sdk) appRow('sdk', 'SDK', robot?.sdk, min.sdk);
  if (min.rcApp) appRow('rcApp', 'RC app', robot?.rcApp, min.rcApp);
  if (min.hubFirmware) {
    const id = 'hubFirmware';
    const need = parseFirmware(min.hubFirmware);
    const hubs = hubFirmwareStatus(devices).hubs;
    const below = need ? hubs.filter((h) => h.version && compareFirmware(h.version, need) < 0) : [];
    const unread = hubs.filter((h) => !h.version);
    if (!need) rows.push({ id, tone: 'unknown', icon: UNKNOWN_ICON, text: `Hub firmware: cannot read the season minimum (${min.hubFirmware})` });
    else if (below.length) {
      firmwareBelow = true;
      rows.push({ id, tone: 'warn', icon: WARN_ICON, text: `Hub firmware below the season minimum (${need.text}) on ${listText(hubsWithVersions(below))}` });
    } else if (!hubs.length) rows.push({ id, tone: 'unknown', icon: UNKNOWN_ICON, text: `Hub firmware not reported (season minimum ${need.text})` });
    else if (unread.length) {
      rows.push({ id, tone: 'unknown', icon: UNKNOWN_ICON, text: `Hub firmware not reported by ${listText(unread.map((h) => h.name))} (season minimum ${need.text})` });
    } else rows.push({ id, tone: 'ok', icon: OK_ICON, text: `Hub firmware at or above the season minimum (${need.text}) on every hub` });
  }
  return {
    rows,
    rule: min.rule?.trim() || null,
    source: pack?.source ? sourceLine(pack as SeasonPack) : null,
    sdkBelow,
    firmwareBelow,
  };
}

/** "Season minimums from rule R710. Rules from Competition Manual TU11 (checked 2026-12-02)" (the parts the pack has). */
export function packMinimumSource(m: Pick<PackMinimums, 'rule' | 'source'>): string {
  const parts = [m.rule ? `Season minimums from rule ${m.rule}` : 'Season minimums from the season pack'];
  if (m.source) parts.push(m.source);
  return parts.join('. ');
}

/** The badge class and word for each version line tone (an icon and a word, never color alone). */
export const VERSION_BADGE: Readonly<Record<VersionNote['tone'], { cls: string; word: string }>> = Object.freeze({
  ok: { cls: 'ok', word: 'Pass' },
  warn: { cls: 'warn', word: 'Below' },
  unknown: { cls: 'info', word: 'Unknown' },
});

/** The FTC SDK's releases (the "Update the SDK in your project" link; Kinetic does not edit Gradle files here). */
export const FTC_SDK_RELEASES_URL = 'https://github.com/FIRST-Tech-Challenge/FtcRobotController/releases';
