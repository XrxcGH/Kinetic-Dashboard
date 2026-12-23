// Test Day auto-checks (DIAGNOSTICS-SPEC §4.8): the check ids a checklist step names with an indented
// "<!-- kinetic-check: <id> -->" line (parse.ts), the snapshot of live data they read (CheckInput), and one evaluator
// per id that suggests a verdict with a short reason and the evidence line Accept saves as a capture.  A suggestion
// never marks a step by itself: the page shows it, and the team clicks Accept (G9).  Pure: the only runtime imports are
// .ts-suffixed pure modules, so node tests can load this file.  The snapshot is built elsewhere (from the robot store,
// the season pack, the team identity setting, and robot/nameCheck.ts); every value in it may be missing, and a missing
// value gives "unknown", never a guess.
import type { DeviceInfo } from '../../../shared/protocol.ts';
import type { MinVersions } from '../../../shared/season.ts';
import { BATTERY_LOW, BATTERY_TEXT, BATTERY_WARN, HUB_FIRMWARE_FLOOR, NO_BATTERY_V, batteryLevel } from '../../robot/powerLimits.ts';
import { FAULT_LABEL, compareFirmware, hasHubReadings, hubFirmwareStatus, parseFirmware, voltageGap, type DiagFault, type HubRow } from '../../robot/hubs.ts';
import { normalizeWarnings } from '../../robot/hubWarnings.ts';
import { checkExpectedNames } from '../../robot/nameCheck.ts';
import { normalizeTeamNumber, type TeamIdentity } from '../../lib/teamIdentity.ts';
import { listText, plural } from '../../lib/text.ts';
import { bulkSummary } from '../../components/diag/diagSample.ts';
import { robotCheckSuggestion, type RobotCheckReport } from '../../robot/robotCheck.ts';

/** Every check id, in the §4.8 table's order. */
export const AUTO_CHECK_IDS = [
  'battery-rest',
  'versions',
  'rc-name',
  'config-name',
  'device-names',
  'hubs-responding',
  'hub-firmware',
  'hub-voltage-match',
  'hub-warnings',
  'bulk-caching',
  'no-faults',
  'robot-check',
] as const;

export type AutoCheckId = (typeof AUTO_CHECK_IDS)[number];

export function isAutoCheckId(id: string): id is AutoCheckId {
  return (AUTO_CHECK_IDS as readonly string[]).includes(id);
}

/** The name of each check, as the page shows it next to a suggestion. */
export const CHECK_LABEL: Readonly<Record<AutoCheckId, string>> = Object.freeze({
  'battery-rest': 'Battery at rest',
  versions: 'SDK and RC app versions',
  'rc-name': 'Robot Controller name',
  'config-name': 'Active configuration',
  'device-names': 'Device names',
  'hubs-responding': 'Hubs responding',
  'hub-firmware': 'Hub firmware',
  'hub-voltage-match': 'Hub voltages match',
  'hub-warnings': 'Hub warnings',
  'bulk-caching': 'Bulk reads',
  'no-faults': 'No faults',
  'robot-check': 'Robot check',
});

/** pass, warn, and fail suggest a status; unknown has nothing to suggest yet; info only shows what was found. */
export type CheckVerdict = 'pass' | 'warn' | 'fail' | 'unknown' | 'info';

export interface CheckResult {
  verdict: CheckVerdict;
  /** The short reason shown with the verdict ("12.71 V"), or what is missing for an unknown one. */
  text: string;
  /** One line Accept saves as the step's capture ('' when there is nothing to save). */
  evidence: string;
}

/** The live data the checks read, at one moment.  null or undefined means "not known". */
export interface CheckInput {
  /** Connected to a robot.  When false every check is unknown except no-faults (the session's faults stay). */
  connected: boolean;
  /** An OpMode is in INIT or running (the battery and the hub voltages are only compared at rest). */
  opModeRunning: boolean;
  /** Robot/Battery in volts. */
  batteryV?: number | null;
  /** The hello message's robot: the Robot Controller name and the SDK and RC app versions. */
  robot?: { name?: string; sdk?: string; rcApp?: string } | null;
  /** The teamIdentity setting (only the number is read). */
  team?: TeamIdentity | null;
  /** The loaded season pack's minVersions (PRACTICE-MATCH-SPEC §4.1), when it has the key. */
  minVersions?: MinVersions | null;
  /** The pack's source line (season.ts sourceLine), shown with a pack minimum. */
  minVersionsSource?: string | null;
  /** The devices message's device list; null before it arrives. */
  devices?: readonly DeviceInfo[] | null;
  /** The devices message's active configuration name. */
  configName?: string | null;
  /** The expected device names (robot/nameCheck.ts pickExpectedNames(...).expected). */
  expectedNames?: readonly string[] | null;
  /** The hub rows (robot/hubs.ts hubRows(devices, values)). */
  hubs?: readonly HubRow[] | null;
  /** The raw Robot/HubWarnings value; undefined when the robot never sent the topic. */
  hubWarnings?: unknown;
  /** The faults latched this session (robot/diagFaults.ts). */
  faults?: readonly DiagFault[] | null;
  /** The session's last Robot check report (robot/robotCheck.ts getRobotCheckReport); null or missing when none ran. */
  robotCheck?: RobotCheckReport | null;
}

const unknown = (text: string): CheckResult => ({ verdict: 'unknown', text, evidence: '' });

const NOT_CONNECTED = 'Not connected to a robot';

/** Volts with two decimals: 12.714 -> "12.71 V". */
function volts(v: number): string {
  return `${v.toFixed(2)} V`;
}

/** A limit in volts with one decimal: 12 -> "12.0 V". */
function limit(v: number): string {
  return `${v.toFixed(1)} V`;
}

/** The numbers of a version ("10.1", "10.1.0", "v9.2 (build 3)" -> [10, 1], [10, 1, 0], [9, 2]); null without one. */
export function versionNumbers(text: string | null | undefined): number[] | null {
  const m = /\d+(?:\.\d+)*/.exec(text ?? '');
  return m ? m[0].split('.').map(Number) : null;
}

/** Negative when a is older than b, 0 when equal (missing parts count as 0), positive when newer; null when either has no version. */
export function compareVersionText(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = versionNumbers(a);
  const y = versionNumbers(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------ the evaluators

function batteryRest(input: CheckInput): CheckResult {
  const v = input.batteryV;
  if (v == null || !Number.isFinite(v)) return unknown('No battery reading');
  if (input.opModeRunning) return unknown('Stop the OpMode to read the battery at rest');
  if (v <= NO_BATTERY_V) return { verdict: 'fail', text: 'No 12 V battery reading', evidence: `Battery at rest: ${volts(v)} (USB power only)` };
  const level = batteryLevel(v);
  // The words of the app's battery table (BATTERY_TEXT), lower case after the volts.
  const word = BATTERY_TEXT[level].word.toLowerCase();
  if (level === 'low') return { verdict: 'fail', text: `${volts(v)}, ${word}`, evidence: `Battery at rest: ${volts(v)} (below ${limit(BATTERY_LOW)})` };
  if (level === 'warn') return { verdict: 'warn', text: `${volts(v)}, ${word}`, evidence: `Battery at rest: ${volts(v)} (below ${limit(BATTERY_WARN)})` };
  return { verdict: 'pass', text: volts(v), evidence: `Battery at rest: ${volts(v)}` };
}

function versions(input: CheckInput): CheckResult {
  const sdk = input.robot?.sdk?.trim() || null;
  const rcApp = input.robot?.rcApp?.trim() || null;
  const parts = [sdk && `SDK ${sdk}`, rcApp && `RC app ${rcApp}`].filter((p): p is string => !!p);
  const min = input.minVersions ?? null;
  const below: string[] = [];
  // A minimum counts as met only when it was compared: a version either side cannot be read is never called "at or above".
  let allCompared = true;
  const under = (have: string | null, need: string | undefined) => {
    if (!need) return false;
    const d = have ? compareVersionText(have, need) : null;
    if (d == null) allCompared = false;
    return d != null && d < 0;
  };
  if (min) {
    if (under(sdk, min.sdk)) below.push(`SDK ${sdk} (needs ${min.sdk})`);
    if (under(rcApp, min.rcApp)) below.push(`RC app ${rcApp} (needs ${min.rcApp})`);
    if (min.hubFirmware) {
      const need = parseFirmware(min.hubFirmware);
      const hubs = hubFirmwareStatus(input.devices).hubs;
      if (!need || !hubs.length || hubs.some((h) => !h.version)) allCompared = false;
      for (const h of hubs) {
        if (need && h.version && compareFirmware(h.version, need) < 0) below.push(`${h.name} firmware ${h.version.text} (needs ${need.text})`);
      }
    }
  }
  // The source line has its own parentheses ("Rules from ... (checked ...)"), so it follows as its own sentence.
  const withSource = (s: string) => (input.minVersionsSource ? `${s}. ${input.minVersionsSource}` : s);
  if (below.length) {
    const text = `Below the season pack's minimum: ${listText(below)}`;
    return { verdict: 'warn', text, evidence: withSource(text) };
  }
  if (!sdk || !rcApp) return unknown('The robot did not report its SDK and RC app versions');
  const shown = parts.join(', ');
  const checked = !!min && !!(min.sdk || min.rcApp || min.hubFirmware) && allCompared;
  return { verdict: 'pass', text: shown, evidence: checked ? withSource(`${shown}; at or above the season pack's minimum`) : shown };
}

function rcName(input: CheckInput): CheckResult {
  const team = normalizeTeamNumber(input.team?.number);
  if (!team) return unknown('Set your team number in Settings > Network to check the name');
  const name = input.robot?.name?.trim() ?? '';
  if (!name) return unknown('The robot did not report its name');
  const expected = `${team}-RC`;
  if (name === expected) return { verdict: 'pass', text: `"${name}"`, evidence: `Robot Controller name "${name}" matches team ${team}` };
  // Every run of digits, leading zeros dropped (not normalizeTeamNumber, which would cut a longer number to 6 digits).
  const numbers = (name.match(/\d+/g) ?? []).map((d) => d.replace(/^0+(?=\d)/, ''));
  if (numbers.includes(team)) {
    return {
      verdict: 'warn',
      text: `"${name}": check the name format on Self-Inspect`,
      evidence: `Robot Controller name "${name}" has team ${team}, but not in the form "${expected}"`,
    };
  }
  return {
    verdict: 'fail',
    text: `"${name}": team number does not match`,
    evidence: `Robot Controller name "${name}" does not have team ${team} (expected "${expected}")`,
  };
}

function configName(input: CheckInput): CheckResult {
  const name = input.configName?.trim();
  if (!name) return unknown('No active configuration reported');
  return { verdict: 'pass', text: `"${name}"`, evidence: `Active configuration "${name}"` };
}

function deviceNames(input: CheckInput): CheckResult {
  const expected = input.expectedNames ?? [];
  if (!expected.length) return unknown('No expected names: add them on the Hardware page');
  if (!input.devices) return unknown('The robot has not sent its configuration yet');
  const check = checkExpectedNames(expected, input.devices.map((d) => d.name));
  if (!check.missing.length) {
    return { verdict: 'pass', text: `All ${expected.length} present`, evidence: `All ${plural(expected.length, 'expected device name')} are in the configuration` };
  }
  const detail = check.results
    .filter((r) => !r.present)
    .map((r) => (r.close && r.close.distance <= 4 ? `${r.name} (closest "${r.close.name}", ${r.close.hint})` : r.name));
  return {
    verdict: 'fail',
    text: `${check.missing.length} missing: ${listText(check.missing)}`,
    evidence: `Missing from the robot configuration: ${listText(detail)}`,
  };
}

function hubsResponding(input: CheckInput): CheckResult {
  const rows = input.hubs ?? [];
  if (!rows.length) return unknown('No hubs in the configuration yet');
  if (!hasHubReadings(rows)) return unknown('Hub sampling is off (Read now turns it on for 3 s)');
  const down = rows.filter((r) => r.notResponding).map((r) => r.name);
  // A hub with no reading at all while the others report (hasHubReadings's fields).
  const silent = rows.filter((r) => r.notResponding == null && r.inputV == null && r.currentA == null && r.bulkMode == null).map((r) => r.name);
  const bad = [...down, ...silent];
  if (bad.length) {
    const what = [down.length ? `${listText(down)} not responding` : '', silent.length ? `${listText(silent)} not reporting` : ''].filter(Boolean).join('; ');
    return { verdict: 'fail', text: what, evidence: `Hubs: ${what}` };
  }
  const names = rows.map((r) => r.name);
  return {
    verdict: 'pass',
    text: rows.length === 1 ? `${names[0]} responding` : `All ${rows.length} hubs responding`,
    evidence: `Responding: ${listText(names)}`,
  };
}

function hubFirmware(input: CheckInput): CheckResult {
  const status = hubFirmwareStatus(input.devices);
  const each = status.hubs.map((h) => `${h.name} ${h.version?.text ?? h.raw ?? 'not reported'}`);
  if (status.worst === 'old') {
    const old = status.hubs.filter((h) => h.belowFloor).map((h) => h.name);
    return {
      verdict: 'warn',
      text: `${listText(old)} older than ${HUB_FIRMWARE_FLOOR}: update with REV Hardware Client 2`,
      evidence: `Hub firmware: ${listText(each)} (the SDK warns below ${HUB_FIRMWARE_FLOOR})`,
    };
  }
  if (status.worst === 'mismatch') {
    return { verdict: 'warn', text: 'Hubs on different firmware: update with REV Hardware Client 2', evidence: `Hub firmware: ${listText(each)}` };
  }
  if (status.worst === 'unknown') {
    if (!status.hubs.length) return unknown('No hubs in the configuration yet');
    return unknown(status.hubs.some((h) => h.raw && !h.version) ? 'Hub firmware text not recognized' : 'Hub firmware not reported');
  }
  const version = status.hubs[0].version!.text;
  return { verdict: 'pass', text: status.hubs.length === 1 ? version : `All on ${version}`, evidence: `Hub firmware: ${listText(each)}` };
}

function hubVoltageMatch(input: CheckInput): CheckResult {
  if (input.opModeRunning) return unknown('Stop the OpMode to compare the hubs at rest');
  const gap = voltageGap(input.hubs ?? []);
  if (!gap) return unknown('Needs two hubs with a reading');
  const apart = `${volts(gap.gapV)} apart`;
  const evidence = `Hub inputs ${apart} (${gap.lowHub} lowest, ${gap.highHub} highest)`;
  if (gap.over) return { verdict: 'warn', text: `${apart}: check the XT30 plug and cable on ${gap.lowHub}`, evidence };
  return { verdict: 'pass', text: apart, evidence };
}

function hubWarnings(input: CheckInput): CheckResult {
  if (input.hubWarnings === undefined) return unknown('The robot does not send hub warnings');
  const list = normalizeWarnings(input.hubWarnings);
  if (!list.length) return { verdict: 'pass', text: 'None', evidence: 'No hub warnings' };
  return { verdict: 'warn', text: plural(list.length, 'warning'), evidence: `Hub warnings: ${list.join('; ')}` };
}

function bulkCaching(input: CheckInput): CheckResult {
  const summary = bulkSummary(input.hubs ?? []);
  if (!summary) return unknown('No hub reported its bulk read mode');
  return { verdict: 'info', text: summary, evidence: `Bulk reads: ${summary}` };
}

function noFaults(input: CheckInput): CheckResult {
  const faults = input.faults ?? [];
  if (!faults.length) return { verdict: 'pass', text: 'None this session', evidence: 'No faults this session' };
  const named = faults.map((f) => (f.what ? `${FAULT_LABEL[f.kind]}: ${f.what}` : FAULT_LABEL[f.kind]));
  return { verdict: 'warn', text: plural(faults.length, 'fault'), evidence: `Faults this session: ${named.join('; ')}` };
}

function robotCheck(input: CheckInput): CheckResult {
  // the Hardware page's Robot check card (§4.11) keeps the session's last report; none ran yet: nothing to suggest
  return robotCheckSuggestion(input.robotCheck) ?? unknown('Not run this session');
}

const EVALUATORS: Readonly<Record<AutoCheckId, (input: CheckInput) => CheckResult>> = {
  'battery-rest': batteryRest,
  versions,
  'rc-name': rcName,
  'config-name': configName,
  'device-names': deviceNames,
  'hubs-responding': hubsResponding,
  'hub-firmware': hubFirmware,
  'hub-voltage-match': hubVoltageMatch,
  'hub-warnings': hubWarnings,
  'bulk-caching': bulkCaching,
  'no-faults': noFaults,
  'robot-check': robotCheck,
};

/** The suggestion for one check id (an id Kinetic does not know is unknown, and the page flags it). */
export function evaluateCheck(id: string, input: CheckInput): CheckResult {
  if (!isAutoCheckId(id)) return unknown(`"${id}" is not a Kinetic check`);
  if (!input.connected && id !== 'no-faults') return unknown(NOT_CONNECTED);
  return EVALUATORS[id](input);
}
