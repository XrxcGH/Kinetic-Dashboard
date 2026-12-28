// The app's one tuning-test session: robot/testSessionCore.ts wired to the robot store.  Drive Tuning
// uses it now and the mechanism tools in step 12.
//   const phase = useTestSession((s) => s.phase);   testSession.start(spec, { holdToRun: true });   testSession.stop();
// The store routes testProgress, testResult, and testSamples here (onTestMessage); this sets driveTuningActive while a
// drive test runs (so no update pop-up shows during a run), and ends the session when the connection drops, a replay starts,
// or competition mode turns on (the robot zeroes its outputs once the heartbeat stops); a robot that stops responding
// gets STOP.
// Recording marks: every gain change sent with testApply gets a `gain` mark
// ("kP 0.010 → 0.020") and every test start and end a `test` mark, from this session's own commands (no robot call),
// written through recorder.addMark and into the live tuning mark source (robot/events.ts). Gain writes that do not go
// through testApply (tunables, gain topics) call markGainChange from their one send path, never from a widget.
import { create } from 'zustand';
import type { DriveTestKind, TestTarget } from '@shared/protocol';
import type { RobotStore } from './storeTypes';
import { isReplaying, onTestMessage, robotRequestsBlocked, useRobot } from './store';
import { OFF_NOT_RESPONDING } from './opMode';
import { addMark } from './recorder';
import { tuningMarkSource, type Mark, type MarkData } from './events';
import { gainMark, gainNameOf, isGainChange } from './gainMarks';
import { testMarksBetween, type TestNameOf } from './testMarks';
import { TEST_LABELS } from '../tuning/drive/order';
import { soloRunLevel } from '../tuning/soloRun';
import {
  BLOCKED_COMPETITION,
  createTestSession,
  isDriveTestActive,
  isTestActive,
  testBlockedReason,
  type TestClock,
  type TestSession,
  type TestSessionState,
  type TestStartSpec,
  type TestTransport,
} from './testSessionCore';

export {
  faultTitle,
  isTestActive,
  testKeyAction,
  testStatusText,
  type TestApplyEntry,
  type TestPhase,
  type TestSamples,
  type TestSessionState,
  type TestStartOptions,
  type TestStartSpec,
} from './testSessionCore';

/** Why test commands cannot go to the robot now (kind given: the robot must also accept that target kind). */
export function testGateReason(s: RobotStore, kind?: TestTarget['kind']): string | null {
  return testBlockedReason(
    {
      competition: robotRequestsBlocked(s),
      replay: s.source === 'replay' || isReplaying(),
      connected: s.status === 'connected',
      tuning: s.hello?.features?.tuning,
    },
    kind,
  );
}

const transport: TestTransport = {
  send: (msg) => (robotRequestsBlocked() ? false : useRobot.getState().send(msg)),
  request: (msg, timeoutMs) =>
    robotRequestsBlocked() ? Promise.reject(new Error(BLOCKED_COMPETITION)) : useRobot.getState().request(msg, timeoutMs),
  blockedReason: (kind) => testGateReason(useRobot.getState(), kind),
  silentReason: () => (useRobot.getState().notResponding ? `${OFF_NOT_RESPONDING}.` : null),
  // testStart params.run goes only to a robot whose library reads it (tuning/soloRun.ts)
  soloLevel: () => soloRunLevel(useRobot.getState().hello),
};

const browserClock: TestClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (h) => window.clearInterval(h as number),
};

// ------------------------------------------------------------------------------------------------ recording marks

/**
 * Writes one tuning mark at `lt` (local ms, the recorder's clock): into the recording (a no-op when none is running) and
 * into the live tuning mark source, so live graphs show it before a recording is saved.
 */
export function writeTuningMark(mark: Mark, lt: number = performance.now()): void {
  const m: Mark = { kind: mark.kind, label: mark.label, ...(mark.data !== undefined ? { data: mark.data } : {}) };
  addMark(m, lt);
  tuningMarkSource().add(m, lt);
}

/**
 * Marks a gain change the app sent ("kP 0.010 → 0.020"). testSession.apply calls it for every accepted testApply; a gain
 * send path outside the test session (tunables, gain topics) calls it once the robot accepted the value. A value sent
 * again unchanged (saved gains applied once more) writes nothing. Returns true when a mark was written.
 */
export function markGainChange(name: string, before: unknown, after: unknown, data?: MarkData, lt?: number): boolean {
  if (!isGainChange(before, after)) return false;
  writeTuningMark(gainMark(name, before, after, data), lt);
  return true;
}

const core: TestSession = createTestSession(transport, browserClock);

/** CHECKS that only read the robot (nothing moves, nothing is tested): the Check step's Run mode read. */
const READ_ONLY_CHECKS: ReadonlySet<string> = new Set(['runMode']);

/**
 * True for a start that only reads the robot (a CHECKS run whose checks are all read-only, such as the Run mode read):
 * it is not a test, so it makes no "Test start" or end mark.
 */
export function isReadOnlyRun(spec: Pick<TestStartSpec, 'test' | 'params'>): boolean {
  if (spec.test !== 'CHECKS') return false;
  const checks = (spec.params as Record<string, unknown> | undefined)?.checks;
  return Array.isArray(checks) && checks.length > 0 && checks.every((c) => typeof c === 'string' && READ_ONLY_CHECKS.has(c));
}

/** Whether the start being sent, and the run now (or last) under way, only read the robot. */
let startingRead = false;
let runIsRead = false;

/** The session (actions and getSamples()); read its state with useTestSession. */
export const testSession: TestSession = {
  ...core,
  start(spec, opts) {
    startingRead = isReadOnlyRun(spec);
    return core.start(spec, opts);
  },
  apply(target, value, kind) {
    const lt = performance.now();
    return core.apply(target, value, kind).then((r) => {
      if (!r.error) {
        const after = r.after ?? value;
        markGainChange(gainNameOf(target), r.before, after, { path: target.path, ...(kind ? { target: kind } : {}) }, lt);
      }
      return r;
    });
  },
};

/** The session state as a zustand store: useTestSession((s) => s.phase). */
export const useTestSession = create<TestSessionState>(() => testSession.getState());

/** A test's plain name for its marks: Drive Tuning's test names ("Forward push"); mechanism test ids read in plain words. */
const testNameOf: TestNameOf = (test, target) =>
  target?.kind === 'drive' && Object.prototype.hasOwnProperty.call(TEST_LABELS, test) ? TEST_LABELS[test as DriveTestKind] : undefined;

let lastRun = testSession.getState();
testSession.subscribe((s) => {
  // Test start and end marks from this session's own state changes (start commands and run ends).
  const prevRun = lastRun;
  lastRun = s;
  // A read (isReadOnlyRun) is not a test: its start and end write no mark; only a test start makes "Test start".
  const prevRead = runIsRead;
  if (s.phase === 'starting' && s.startedAt != null && s.startedAt !== prevRun.startedAt) runIsRead = startingRead;
  for (const m of testMarksBetween(prevRun, s, performance.now(), testNameOf)) {
    const read = m.data?.event === 'start' ? runIsRead : prevRead;
    if (!read) writeTuningMark(m, m.lt);
  }
  useTestSession.setState(s, true);
  const drive = isDriveTestActive(s);
  if (useRobot.getState().driveTuningActive !== drive) useRobot.getState().setDriveTuningActive(drive);
});

onTestMessage((msg) => testSession.handleMessage(msg));

useRobot.subscribe((s, prev) => {
  if (s.competitionLocal && !prev.competitionLocal) testSession.connectionLost('Competition mode turned on, so the test stopped.');
  else if (s.source === 'replay' && prev.source !== 'replay') testSession.connectionLost('A replay started, so the test stopped.');
  else if (s.status !== 'connected' && prev.status === 'connected') testSession.connectionLost('Connection lost: the robot stopped the test.');
  else if (s.notResponding && !prev.notResponding && isTestActive(testSession.getState())) {
    // The robot ends a test without heartbeats, but a start still in the dead link would run once it comes back, and the
    // heartbeats would keep it going: STOP goes in behind it.
    testSession.stop(`${OFF_NOT_RESPONDING}, so Kinetic ended the test.`);
  }
});

/** Why a test of this kind cannot start now; re-renders when the robot state or the session changes. */
export function useTestStartBlocked(kind: TestTarget['kind']): string | null {
  // Subscribe to what the reason depends on, then ask the session (it also checks the fault latch and a running test).
  useRobot((s) => testGateReason(s, kind));
  useRobot((s) => s.notResponding);
  useTestSession((s) => `${s.phase}|${s.fault ? 1 : 0}|${s.rebuilding ? 1 : 0}`);
  return testSession.startBlockedReason(kind);
}
