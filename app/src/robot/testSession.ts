// The app's one tuning-test session (item 7 plan P5): robot/testSessionCore.ts wired to the robot store.  Drive Tuning
// uses it now and the mechanism tools in step 12.
//   const phase = useTestSession((s) => s.phase);   testSession.start(spec, { holdToRun: true });   testSession.stop();
// The store routes testProgress, testResult, and testSamples here (onTestMessage); this sets driveTuningActive while a
// drive test runs (UPDATER-SPEC "no pop-up mid-run"), and ends the session when the connection drops, a replay starts,
// or competition mode turns on (the robot zeroes its outputs once the heartbeat stops).
import { create } from 'zustand';
import type { TestTarget } from '@shared/protocol';
import { isReplaying, onTestMessage, robotRequestsBlocked, useRobot, type RobotStore } from './store';
import {
  BLOCKED_COMPETITION,
  createTestSession,
  isDriveTestActive,
  testBlockedReason,
  type TestClock,
  type TestSession,
  type TestSessionState,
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
};

const browserClock: TestClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (h) => window.clearInterval(h as number),
};

/** The session (actions and getSamples()); read its state with useTestSession. */
export const testSession: TestSession = createTestSession(transport, browserClock);

/** The session state as a zustand store: useTestSession((s) => s.phase). */
export const useTestSession = create<TestSessionState>(() => testSession.getState());

testSession.subscribe((s) => {
  useTestSession.setState(s, true);
  const drive = isDriveTestActive(s);
  if (useRobot.getState().driveTuningActive !== drive) useRobot.getState().setDriveTuningActive(drive);
});

onTestMessage((msg) => testSession.handleMessage(msg));

useRobot.subscribe((s, prev) => {
  if (s.competitionLocal && !prev.competitionLocal) testSession.connectionLost('Competition mode turned on, so the test stopped.');
  else if (s.source === 'replay' && prev.source !== 'replay') testSession.connectionLost('A replay started, so the test stopped.');
  else if (s.status !== 'connected' && prev.status === 'connected') testSession.connectionLost('Connection lost: the robot stopped the test.');
});

/** Why a test of this kind cannot start now; re-renders when the robot state or the session changes. */
export function useTestStartBlocked(kind: TestTarget['kind']): string | null {
  // Subscribe to what the reason depends on, then ask the session (it also checks the fault latch and a running test).
  useRobot((s) => testGateReason(s, kind));
  useTestSession((s) => `${s.phase}|${s.fault ? 1 : 0}|${s.rebuilding ? 1 : 0}`);
  return testSession.startBlockedReason(kind);
}
