// Test Day suggestion chips: what Kinetic suggests for a checklist step that names
// auto-checks with indented "<!-- kinetic-check: <id> -->" lines (parse.ts ChecklistItem.checks), and the result Accept
// sets.  A suggestion never marks a step by itself: the page shows it, and the team clicks Accept or "Accept all
// suggestions".  Also the one mapping from the robot store's values to autoChecks.ts's CheckInput snapshot
// (useCheckInput.ts gathers the values; this file only maps them, so node tests can load it).  Pure: the only runtime
// imports are .ts-suffixed pure modules.
import { DIAG_TOPICS, type DeviceInfo, type OpModeStateMsg } from '../../../shared/protocol.ts';
import { sourceLine, type SeasonPack } from '../../../shared/season.ts';
import { hubRows, type DiagFault } from '../../robot/hubs.ts';
import { isIdleState } from '../../robot/opMode.ts';
import type { TeamIdentity } from '../../lib/teamIdentity.ts';
import { listText } from '../../lib/text.ts';
import { CHECK_LABEL, evaluateCheck, isAutoCheckId, type CheckInput, type CheckResult, type CheckVerdict } from './autoChecks.ts';
import type { ChecklistItem } from './parse.ts';
import type { RobotCheckReport } from '../../robot/robotCheck.ts';
import type { ItemResult, ItemStatus } from './session.ts';

// ------------------------------------------------------------------------------------------------ store to CheckInput

/** The robot store values (and the app settings) the checks read, at one moment. */
export interface CheckSnapshot {
  /** The robot store's connection status and data source ('live' or 'replay'). */
  status: string;
  source: string;
  /** Connected, but the robot is not responding: nothing it said can be judged. */
  silent?: boolean;
  /** The hello message (only its robot: name, SDK, and RC app versions). */
  hello: { robot?: { name?: string; sdk?: string; rcApp?: string } | null } | null;
  opModeState: OpModeStateMsg | null;
  /** The devices message (device list and active configuration name); null before it arrives. */
  devices: { devices: readonly DeviceInfo[]; configName?: string } | null;
  /** Topic values: the battery topic, the HW/<hub>/* readings, and Robot/HubWarnings (others are ignored). */
  values: Readonly<Record<string, unknown>>;
  /** The battery topic (robot/roles.ts batteryTopic); "Robot/Battery" when not given. */
  batteryTopic?: string;
  /** The teamIdentity setting. */
  team?: TeamIdentity | null;
  /** The active season pack (only its minVersions and source are read); null for "None". */
  pack?: Pick<SeasonPack, 'minVersions' | 'source'> | null;
  /** The expected device names (robot/nameCheck.ts pickExpectedNames(...).expected). */
  expectedNames?: readonly string[] | null;
  /** The faults latched this session (robot/diagFaults.ts). */
  faults?: readonly DiagFault[] | null;
  /** The session's last Robot check report (robot/robotCheck.ts). */
  robotCheck?: RobotCheckReport | null;
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** The CheckInput for one snapshot of the store: connected only to a live robot that responds (a replay suggests nothing). */
export function checkInputFrom(snap: CheckSnapshot): CheckInput {
  const pack = snap.pack ?? null;
  const minVersions = pack?.minVersions ?? null;
  const devices = snap.devices?.devices ?? null;
  return {
    connected: snap.status === 'connected' && snap.source === 'live' && !snap.silent,
    opModeRunning: !isIdleState(snap.opModeState),
    batteryV: num(snap.values[snap.batteryTopic || 'Robot/Battery']),
    robot: snap.hello?.robot ? { name: snap.hello.robot.name, sdk: snap.hello.robot.sdk, rcApp: snap.hello.robot.rcApp } : null,
    team: snap.team ?? null,
    minVersions,
    minVersionsSource: minVersions && pack?.source ? sourceLine(pack as SeasonPack) : null,
    devices,
    configName: snap.devices?.configName ?? null,
    expectedNames: snap.expectedNames ?? null,
    hubs: devices ? hubRows(devices, snap.values) : null,
    hubWarnings: snap.values[DIAG_TOPICS.hubWarnings],
    faults: snap.faults ?? [],
    robotCheck: snap.robotCheck ?? null,
  };
}

// ------------------------------------------------------------------------------------------------ suggestions

/** How bad each verdict is: an item's suggestion is its worst check (an unknown one outranks a pass, so a step is never
 *  suggested as passed while one of its checks could not be read). */
export const VERDICT_RANK: Readonly<Record<CheckVerdict, number>> = Object.freeze({ info: 0, pass: 1, unknown: 2, warn: 3, fail: 4 });

/** The status Accept sets: pass for a pass, fail for a warning or a fail, nothing for unknown and info. */
export function acceptStatus(verdict: CheckVerdict): Extract<ItemStatus, 'pass' | 'fail'> | null {
  if (verdict === 'pass') return 'pass';
  if (verdict === 'warn' || verdict === 'fail') return 'fail';
  return null;
}

/** One check of a step and what it found. */
export interface CheckLine {
  id: string;
  /** The check's name (CHECK_LABEL), or the id itself when Kinetic does not know it. */
  label: string;
  /** false for an id Kinetic does not know (a typo in the checklist): flagged, never dropped. */
  known: boolean;
  result: CheckResult;
}

export interface Suggestion {
  /** The worst verdict of the step's checks. */
  verdict: CheckVerdict;
  /** The check that gave the verdict (the first of the worst ones). */
  id: string;
  /** false when that check is an id Kinetic does not know. */
  known: boolean;
  /** That check's name (CHECK_LABEL, or the id). */
  label: string;
  /** The short reason of the check that gave the verdict ("12.71 V"), or what is missing. */
  text: string;
  /** Every check's evidence line, in the checklist's order: the capture Accept saves. */
  evidence: string;
  /** What Accept sets (null: nothing to accept). */
  status: Extract<ItemStatus, 'pass' | 'fail'> | null;
  checks: CheckLine[];
  /** The ids Kinetic does not know, in order. */
  unknownIds: string[];
}

/** The suggestion for a step's checks, or null when it has none. */
export function suggestFor(checks: readonly string[], input: CheckInput): Suggestion | null {
  if (!checks.length) return null;
  const lines: CheckLine[] = checks.map((id) => {
    const known = isAutoCheckId(id);
    return { id, label: known ? CHECK_LABEL[id] : id, known, result: evaluateCheck(id, input) };
  });
  let worst = lines[0];
  for (const l of lines) if (VERDICT_RANK[l.result.verdict] > VERDICT_RANK[worst.result.verdict]) worst = l;
  const verdict = worst.result.verdict;
  return {
    verdict,
    id: worst.id,
    known: worst.known,
    label: worst.label,
    text: worst.result.text,
    evidence: lines
      .map((l) => l.result.evidence)
      .filter(Boolean)
      .join('\n'),
    status: acceptStatus(verdict),
    checks: lines,
    unknownIds: lines.filter((l) => !l.known).map((l) => l.id),
  };
}

/** The suggestion of every step that names checks, by step id (none while not connected: the chips need live data). */
export function suggestionsFor(items: readonly ChecklistItem[], input: CheckInput): Record<string, Suggestion> {
  const out: Record<string, Suggestion> = {};
  if (!input.connected) return out;
  for (const it of items) {
    const s = suggestFor(it.checks ?? [], input);
    if (s) out[it.id] = s;
  }
  return out;
}

/** `next`, reusing each suggestion of `prev` that reads the same, so a step's card renders again only when its chip changes. */
export function keepSameSuggestions(prev: Readonly<Record<string, Suggestion>>, next: Record<string, Suggestion>): Record<string, Suggestion> {
  let same = Object.keys(prev).length === Object.keys(next).length;
  const out: Record<string, Suggestion> = {};
  for (const [id, s] of Object.entries(next)) {
    const p = prev[id];
    if (p && JSON.stringify(p) === JSON.stringify(s)) out[id] = p;
    else {
      out[id] = s;
      same = false;
    }
  }
  return same ? (prev as Record<string, Suggestion>) : out;
}

/** The steps "Accept all suggestions" marks: still to do, with a pass, warning, or fail suggestion (in list order). */
export function acceptAllIds(items: readonly ChecklistItem[], results: Readonly<Record<string, ItemResult | undefined>>, suggestions: Readonly<Record<string, Suggestion | undefined>>): string[] {
  return items.filter((it) => (results[it.id]?.status ?? 'todo') === 'todo' && suggestions[it.id]?.status != null).map((it) => it.id);
}

// ------------------------------------------------------------------------------------------------ words

/** The verdict word on a chip. */
export const VERDICT_WORD: Readonly<Record<CheckVerdict, string>> = Object.freeze({
  pass: 'Pass',
  warn: 'Warning',
  fail: 'Fail',
  unknown: 'Not known yet',
  info: 'Information',
});

/** The chip's sentence: "Kinetic suggests: Pass (12.71 V)", or what is missing for an unknown one. */
export function chipText(s: Pick<Suggestion, 'verdict' | 'text'> & { known?: boolean; label?: string }): string {
  if (s.known === false) return `Check the checklist: ${s.text}`;
  if (s.verdict === 'unknown') return `Kinetic cannot check this yet: ${s.text}`;
  // a bare "None" says what it counts: "Pass (Hub warnings: none)"
  const text = s.label && /^none\b/i.test(s.text) ? `${s.label}: ${s.text.charAt(0).toLowerCase()}${s.text.slice(1)}` : s.text;
  if (s.verdict === 'info') return `Kinetic found: ${text}`;
  return `Kinetic suggests: ${VERDICT_WORD[s.verdict]} (${text})`;
}

/** One check's line under a chip with several checks: "Pass, 12.71 V", or what is missing. */
export function checkLineText(c: Pick<CheckLine, 'known' | 'result'>): string {
  const v = c.result.verdict;
  if (!c.known || v === 'unknown' || v === 'info') return c.result.text;
  return `${VERDICT_WORD[v]}, ${c.result.text}`;
}

/** The line that flags the step's other unknown ids (the chip's own sentence names the one that gave the verdict); '' for none. */
export function unknownIdsText(s: Pick<Suggestion, 'id' | 'unknownIds'>): string {
  const rest = s.unknownIds.filter((id) => id !== s.id).map((id) => `"${id}"`);
  if (!rest.length) return '';
  return rest.length === 1 ? `${rest[0]} is not a Kinetic check: fix its line in the checklist` : `${listText(rest)} are not Kinetic checks: fix their lines in the checklist`;
}

/** The words for a step in a screen-reader name: its number, else the start of its text. */
export function stepName(item: Pick<ChecklistItem, 'num' | 'text'>): string {
  if (item.num) return `step ${item.num}`;
  const plain = item.text.replace(/[*_`[\]]/g, '').replace(/\s+/g, ' ').trim();
  return `step "${plain.length > 60 ? `${plain.slice(0, 57)}…` : plain}"`;
}

/** The Accept button's screen-reader name: the step and the result it sets. */
export function acceptLabel(item: Pick<ChecklistItem, 'num' | 'text'>, status: 'pass' | 'fail'): string {
  return `Accept the suggestion for ${stepName(item)}: mark it ${status === 'pass' ? 'passed' : 'failed'}`;
}

/** The check ids whose reading needs live hub readings ("Read now" turns them on for 3 s). */
export const HUB_READING_CHECKS: readonly string[] = Object.freeze(['hubs-responding', 'hub-voltage-match', 'bulk-caching']);

/** true when "Read now" could fill in one of the step's unknown checks: a hub check is unknown while hubs are configured. */
export function wantsHubReading(s: Suggestion, input: CheckInput): boolean {
  if (!input.connected || !(input.hubs?.length)) return false;
  // the voltage match is also unknown while an OpMode runs, which a reading cannot change
  return s.checks.some((l) => HUB_READING_CHECKS.includes(l.id) && l.result.verdict === 'unknown' && !(l.id === 'hub-voltage-match' && input.opModeRunning));
}
