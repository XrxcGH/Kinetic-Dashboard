// The app-side robot health watcher (DIAGNOSTICS-SPEC §4.2, plan P2): on every new batch of hub readings or motor
// currents, robot/hubs.ts detectFaults looks for a possible brownout (a hub's minimum input at or below 9 V), a hub
// that stopped responding, and a motor above the "Warn above" setting on two readings in a row, and each new fault is
// latched in robot/diagFaults.ts (the Hubs card, the status bar, and Test Day read it there).  Display only: the
// robot's own PowerGuard does any stopping.  Imported once for its side effect by shell/StatusBar.tsx (always mounted),
// so it runs on every page.  It never sends anything to the robot, and it ignores replays (a recording's faults are
// not this robot's).
// It also marks a running recording (robot/recorder.ts addMark, kind `diag`, PRACTICE-MATCH-SPEC §4.9): each newly
// latched fault, and each time the laptop link is lost and back (robot/linkStats.ts).  addMark does nothing while no
// recording runs.
// The SDK's hub warnings (Robot/HubWarnings, DIAGNOSTICS-SPEC §4.4, plan T7a): each warning that is new on this
// connection makes one warn toast through the toast lane (the plain-language fix from robot/hubWarnings.ts plus the SDK's
// own words, because the exact SDK strings are unverified) and one line in the Kinetic log; a warning that clears and
// comes back counts as new again.  The Device Tester's latched trip (Tester/Fault, non-empty) latches a testFault, so
// the status bar's fault chip shows it on every page.  Both only read what the robot already sends (R704: nothing is
// requested, and competition mode makes no connection at all).
import { DIAG_TOPICS, type LogMsg } from '@shared/protocol';
import { linkStats, robotNowMs, useRobot, type RobotStore } from './store';
import { useDiagFaults, type DiagFault } from './diagFaults';
import { addMark } from './recorder';
import type { LinkEvent } from './linkStats';
import { useHwMonitor } from './hw';
import { detectFaults, type FaultScanState } from './hubs';
import { peekDiagSettings } from '../lib/appSettings';
import { freshHealthSample } from '../components/diag/diagSample';
import { matchWarning, newWarnings } from './hubWarnings';
import { notify } from '../components/toast';

/** The fastest monitor rate at which the robot reads every motor's current (DIAGNOSTICS-SPEC §3.2). */
const MOTOR_CURRENT_MAX_HZ = 5;

let scan: FaultScanState | null = null;
let seen: Record<string, number> = {};
/** The hub warnings already toasted on this connection (robot/hubWarnings.ts newWarnings). */
let warningsSeen: string[] = [];

function reset() {
  scan = null;
  seen = {};
  warningsSeen = [];
}

/** The monitor's period while it reads every motor's current (the robot sends a steady current only once), else null. */
function motorRepeatMs(): number | null {
  const sent = useHwMonitor.getState().sent;
  return sent?.enabled && sent.scope === 'all' && sent.hz > 0 && sent.hz <= MOTOR_CURRENT_MAX_HZ ? 1000 / sent.hz : null;
}

function look(s: RobotStore) {
  if (s.status !== 'connected' || s.source !== 'live' || !s.hello?.features.diag) return;
  const devices = s.devices?.devices;
  if (!devices?.length) return;
  const fresh = freshHealthSample(devices, s.values, s.valueTs, seen, Date.now(), motorRepeatMs());
  seen = fresh.seen;
  if (!fresh.sample) return;
  const { faults, state } = detectFaults(scan, fresh.sample, peekDiagSettings());
  scan = state;
  const store = useDiagFaults.getState();
  for (const f of faults) store.latch(f);
}

useRobot.subscribe((s, p) => {
  // a new connection, a lost one, or a replay starts the scan and the toasted warnings over (the latched faults stay
  // until cleared)
  if (s.status !== p.status || s.source !== p.source) reset();
  if (s.values !== p.values) watchTopics(s, p);
  if (s.valueTs === p.valueTs && s.devices === p.devices) return;
  look(s);
});

// a motor that keeps reading the same current sends nothing more: look again each second
if (typeof window !== 'undefined') window.setInterval(() => look(useRobot.getState()), 1000);

// ------------------------------------------------------------------------------------------------ hub warnings, tester trip

/** Kinetic log lines kept, as in the robot store. */
const MAX_LOG_LINES = 3000;

/** The toast of one SDK hub warning: the plain-language fix when a keyword matches, then the SDK's own words. */
export function warningToast(warning: string): { title: string; text: string } {
  const fix = matchWarning(warning);
  return { title: 'Hub warning', text: fix ? `${fix} SDK: ${warning}` : `SDK: ${warning}` };
}

/** The Kinetic log line of one SDK hub warning: "Hub warning: <SDK text>. Kinetic suggests: <fix>". */
export function warningLogText(warning: string): string {
  const fix = matchWarning(warning);
  return fix ? `Hub warning: ${warning.replace(/[.\s]+$/, '')}. Kinetic suggests: ${fix}` : `Hub warning: ${warning}`;
}

/** The fault latched for a non-empty Tester/Fault (the trip message already ends with "then press Clear."). */
export function testerFault(message: string) {
  return { kind: 'testFault' as const, what: '', value: 0, message };
}

/** The last Tester/Fault text seen ('' = none, null = not read yet), so one trip latches once (a reconnect included). */
let testerFaultSeen: string | null = null;

function warn(w: string) {
  const t = warningToast(w);
  notify(t.text, 'warn', { title: t.title, timeoutMs: 10_000 });
  const line: LogMsg = { t: 'log', ts: robotNowMs(), level: 'warn', src: 'kinetic', msg: warningLogText(w) };
  // after the store's own listeners have seen this change (a set inside a listener would reorder their states)
  queueMicrotask(() =>
    useRobot.setState((st) => ({ logs: [...(st.logs.length >= MAX_LOG_LINES ? st.logs.slice(st.logs.length - MAX_LOG_LINES + 1) : st.logs), line] })),
  );
}

function watchTopics(s: RobotStore, p: RobotStore) {
  if (s.status !== 'connected' || s.source !== 'live') return;
  const raw = s.values[DIAG_TOPICS.hubWarnings];
  // a missing topic (an older library, or the values not sent yet) is not "no warnings"
  if (raw !== undefined && raw !== p.values[DIAG_TOPICS.hubWarnings]) {
    const { fresh, seen: now } = newWarnings(warningsSeen, raw);
    warningsSeen = now;
    for (const w of fresh) warn(w);
  }
  const trip = s.values[DIAG_TOPICS.testerFault];
  if (typeof trip === 'string' && trip !== p.values[DIAG_TOPICS.testerFault]) {
    const text = trip.trim();
    if (text && text !== testerFaultSeen) useDiagFaults.getState().latch(testerFault(text));
    testerFaultSeen = text;
  }
}

// ------------------------------------------------------------------------------------------------ recording marks

/** The words of a fault mark (the Hubs card's fault names). */
const FAULT_MARK: Record<DiagFault['kind'], string> = {
  brownout: 'Possible brownout',
  overCurrent: 'Over-current',
  hubUnresponsive: 'Hub not responding',
  testFault: 'Test stopped',
};

/** The `diag` mark of a newly latched fault: "Possible brownout: Control Hub". */
export function faultMark(f: DiagFault) {
  const what = f.what.trim();
  return {
    kind: 'diag' as const,
    label: what ? `${FAULT_MARK[f.kind]}: ${what}` : FAULT_MARK[f.kind],
    data: { event: 'fault', fault: f.kind, what: f.what, value: f.value, message: f.message, wallMs: f.at },
  };
}

/** The `diag` mark of a lost or restored laptop link: "Link lost", "Link back after 3.2 s". */
export function linkMark(e: LinkEvent) {
  if (e.type === 'lost') return { kind: 'diag' as const, label: 'Link lost', data: { event: 'linkLost', wallMs: e.at.wall } };
  const s = e.downMs / 1000;
  const secs = s < 10 ? s.toFixed(1) : String(Math.round(s));
  return { kind: 'diag' as const, label: `Link back after ${secs} s`, data: { event: 'linkBack', downMs: Math.round(e.downMs), wallMs: e.at.wall } };
}

let markedFaults = new Set<string>(useDiagFaults.getState().faults.map((f) => f.id));
useDiagFaults.subscribe((s) => {
  const ids = new Set<string>();
  for (const f of s.faults) {
    ids.add(f.id);
    if (!markedFaults.has(f.id)) addMark(faultMark(f));
  }
  markedFaults = ids;
});

linkStats.onEvent((e) => {
  addMark(linkMark(e));
});
