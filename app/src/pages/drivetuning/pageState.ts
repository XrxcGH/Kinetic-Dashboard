// Drive Tuning page state: the four steps and when each can open,
// the robot gate (connection, competition mode, replay, a library with tuning tests, and the "Kinetic Drive Tuning"
// OpMode in INIT or running), the §5.8 start gate for one test (battery, prerequisites, and the Space card), the
// per-session acknowledgments (Space card per test, full power once), and the leave-the-page confirmation text.
// Works for any team and any drive library: nothing here names a team, a robot, or a library-specific class.
//
// Pure module (node tests import it): no React, no zustand, no @shared runtime imports; runtime imports use .ts suffixes.
import type { DriveTestKind } from '@shared/protocol';
import { DRIVE_TUNING_OPMODE } from '../../../shared/protocol.ts';
import { BATTERY_LOW, BATTERY_TEXT, BATTERY_WARN, type BatteryStatus } from '../../robot/powerLimits.ts';
import { BLOCKED_COMPETITION, BLOCKED_REPLAY, initFirstText } from '../../robot/testSessionCore.ts';
import { competitionWaysBack } from '../../robot/competitionStatus.ts';

// ------------------------------------------------------------------------------------------------ steps

export type DriveStepId = 'setup' | 'run' | 'apply' | 'confirm';

export interface DriveStepDef {
  id: DriveStepId;
  /** As shown on the step tab ("Run tests"). */
  label: string;
  /** One line under the step title. */
  hint: string;
}

/** The page's steps, in order. */
export const DRIVE_STEPS: readonly DriveStepDef[] = [
  { id: 'setup', label: 'Setup', hint: 'Pick the drive library, check the code, the hardware names, and the safety card.' },
  { id: 'run', label: 'Run tests', hint: 'Run the tests in order; each one says what it needs and how much space.' },
  { id: 'apply', label: 'Apply', hint: 'Update the values on the robot, write them to the code, then build and deploy.' },
  { id: 'confirm', label: 'Confirm and try it', hint: 'Check that the new values are in use, then drive the validation runs.' },
];

/** What decides which steps can open. */
export interface DriveStepFacts {
  /** The step on screen. */
  current: DriveStepId;
  /** Setup is finished: a profile is chosen and the safety card checked. */
  setupDone: boolean;
  /** Values the student accepted from tests (or typed, for manual steps). */
  accepted: number;
  /** At least one accepted value was applied: live on the robot or written to the code. */
  applied: boolean;
  /** The validation runs finished. */
  validated?: boolean;
  /** A test is starting, running, or stopping. */
  testActive: boolean;
}

/** current = on screen; done = finished; open = can be opened; locked = cannot (reason says why). */
export type DriveStepState = 'current' | 'done' | 'open' | 'locked';

export interface DriveStepInfo extends DriveStepDef {
  state: DriveStepState;
  /** Why a locked step cannot open (one sentence); null otherwise. */
  reason: string | null;
}

export const STEP_LOCKED_RUNNING = 'A test is running. Stop it before you change steps.';
export const STEP_LOCKED_SETUP = 'Finish Setup first: pick the drive library and practice stopping once.';
export const STEP_LOCKED_RESULTS = 'Run a test and accept at least one value first.';
export const STEP_LOCKED_APPLY = 'Apply at least one value first: on the robot or written to the code.';

/** Why `id` cannot be opened now, or null when it can (the step on screen always can). */
export function stepLockReason(f: DriveStepFacts, id: DriveStepId): string | null {
  if (id === f.current) return null;
  if (f.testActive) return STEP_LOCKED_RUNNING;
  switch (id) {
    case 'setup':
      return null;
    case 'run':
      return f.setupDone ? null : STEP_LOCKED_SETUP;
    case 'apply':
      if (!f.setupDone) return STEP_LOCKED_SETUP;
      return f.accepted > 0 ? null : STEP_LOCKED_RESULTS;
    case 'confirm':
      if (!f.setupDone) return STEP_LOCKED_SETUP;
      return f.applied ? null : STEP_LOCKED_APPLY;
  }
}

function stepDone(f: DriveStepFacts, id: DriveStepId): boolean {
  switch (id) {
    case 'setup':
      return f.setupDone;
    case 'run':
      return f.accepted > 0;
    case 'apply':
      return f.applied;
    case 'confirm':
      return !!f.validated;
  }
}

/** Every step with its state and, when locked, the reason in words. */
export function driveSteps(f: DriveStepFacts): DriveStepInfo[] {
  return DRIVE_STEPS.map((st) => {
    if (st.id === f.current) return { ...st, state: 'current', reason: null };
    const reason = stepLockReason(f, st.id);
    if (reason) return { ...st, state: 'locked', reason };
    return { ...st, state: stepDone(f, st.id) ? 'done' : 'open', reason: null };
  });
}

/** The step to show after a fact changed: the current one, or Setup when the current one is locked now. */
export function settleStep(f: DriveStepFacts): DriveStepId {
  if (f.testActive) return f.current;
  const order: DriveStepId[] = ['setup', 'run', 'apply', 'confirm'];
  const reachable = (id: DriveStepId) => stepLockReason({ ...f, current: 'setup' }, id) == null;
  if (reachable(f.current)) return f.current;
  // Walk back to the last step that can still open.
  for (let i = order.indexOf(f.current) - 1; i >= 0; i--) if (reachable(order[i])) return order[i];
  return 'setup';
}

// ------------------------------------------------------------------------------------------------ robot gate

/** What the robot store says (read by the page from useRobot). */
export interface DriveRobotFacts {
  /** The competition mode setting is on (robotRequestsBlocked). */
  competition: boolean;
  /** The robot announced competition mode this session (its server is off). */
  competitionRobot?: boolean;
  /** The robot address (the simulator's competition wording differs). */
  host?: string;
  replay: boolean;
  connected: boolean;
  /** Connected, but the robot's hello (its library's features) has not arrived yet. */
  waitingForHello?: boolean;
  /** The Robot Controller app answers, but its code has no Kinetic library (robot store noLibrary). */
  noLibrary: boolean;
  /** hello.features.tuning: the kinds the robot accepts test commands for now; undefined = a library without tests. */
  tuning: readonly string[] | undefined;
  /** The OpMode in INIT or RUNNING, or null. */
  activeOpMode: string | null;
  activeState: 'INIT' | 'RUNNING' | null;
  /** The robot sent its OpMode list. */
  opModesKnown: boolean;
  /** "Kinetic Drive Tuning" is in that list. */
  driveOpModeListed: boolean;
  /** The robot is Kinetic's laptop simulator (hello.robot.sim). */
  simulator?: boolean;
}

export type DriveGateKind =
  | 'competition'
  | 'replay'
  | 'disconnected'
  | 'noLibrary'
  | 'waiting'
  | 'noTuningSupport'
  | 'notListed'
  | 'simNoDrive'
  | 'otherOpMode'
  | 'starting'
  | 'notRunning'
  | 'ready';

export interface DriveGate {
  kind: DriveGateKind;
  /** Test commands may go to the robot (drive kind accepted, not in competition mode). */
  ready: boolean;
  /** The INIT button applies: connected, no other OpMode running, and the OpMode is listed (or the list is unknown). */
  canInit: boolean;
  tone: 'ok' | 'info' | 'warn' | 'err';
  title: string;
  text: string;
}

export const GATE_NOT_RUNNING_TITLE = 'No Drive Tuning OpMode is running';

/**
 * Whether drive tests can reach the robot now, and if not, why and what to do, in words.  Competition mode comes first:
 * then Kinetic sends no test commands at all (API-DESIGN 8.6).  Ready only when the robot lists "drive" in
 * hello.features.tuning (the "Kinetic Drive Tuning" OpMode in INIT or running, or the simulator's drive handler).
 */
export function driveRobotGate(f: DriveRobotFacts): DriveGate {
  const gate = (kind: DriveGateKind, tone: DriveGate['tone'], title: string, text: string, canInit = false): DriveGate => ({
    kind,
    ready: kind === 'ready',
    canInit,
    tone,
    title,
    text,
  });
  if (f.competition) {
    return gate('competition', 'err', 'Competition mode is on', `${BLOCKED_COMPETITION} Drive Tuning is a practice and pit tool. Turn competition mode off in Settings > Network to tune.`);
  }
  if (f.replay) return gate('replay', 'info', 'Replay mode', BLOCKED_REPLAY);
  if (!f.connected) {
    if (f.competitionRobot) {
      return gate('competition', 'err', 'The robot is in competition mode', `The robot turned Kinetic off for competition mode, so Drive Tuning cannot run. ${competitionWaysBack(f.host)} Then tune in the pit or at practice.`);
    }
    if (f.noLibrary) {
      return gate(
        'noLibrary',
        'warn',
        "Kinetic isn't in the robot's code",
        'The Control Hub answers, but its code does not include the Kinetic robot library, so Drive Tuning cannot run tests. Install it from Code & Deploy, then build and deploy.',
      );
    }
    return gate('disconnected', 'info', 'Not connected', 'Connect to the robot from the top bar. You can still look through Setup without a robot.');
  }
  if (f.waitingForHello) {
    return gate('waiting', 'info', 'Connected: reading the robot', "Kinetic is checking which tuning tests the robot's library has. This takes a moment.");
  }
  if (f.tuning == null) {
    return gate(
      'noTuningSupport',
      'warn',
      "This robot's Kinetic library has no Drive Tuning",
      'Update Kinetic in the robot code (Code & Deploy), then build and deploy. Drive Tuning needs the "Kinetic Drive Tuning" OpMode the newer library adds.',
    );
  }
  if (f.tuning.includes('drive')) {
    const how = f.activeOpMode === DRIVE_TUNING_OPMODE && f.activeState ? (f.activeState === 'INIT' ? 'is in INIT' : 'is running') : 'is ready';
    return gate('ready', 'ok', `${DRIVE_TUNING_OPMODE} ${how}`, 'The drive stays still until you start a test.');
  }
  // A missing OpMode (the simulator's profile or an older library) comes before "stop the other OpMode": stopping it
  // would not help.
  if (f.simulator && !f.driveOpModeListed) {
    return gate(
      'simNoDrive',
      'info',
      'This simulator cannot run Drive Tuning',
      "The simulator that Kinetic starts is a demo robot with no drive tests. The one that has them needs Kinetic's source code and a JDK: see Drive Tuning in Help.",
    );
  }
  if (f.opModesKnown && !f.driveOpModeListed) {
    return gate(
      'notListed',
      'warn',
      `The robot does not list "${DRIVE_TUNING_OPMODE}"`,
      'Update Kinetic in the robot code (Code & Deploy), then build and deploy, so the robot lists the Drive Tuning OpMode.',
    );
  }
  if (f.activeOpMode && f.activeOpMode !== DRIVE_TUNING_OPMODE) {
    return gate(
      'otherOpMode',
      'warn',
      `"${f.activeOpMode}" is ${f.activeState === 'INIT' ? 'in INIT' : 'running'}`,
      `Stop it on the OpMode Control page or on the Driver Station first, then INIT "${DRIVE_TUNING_OPMODE}". Drive tests run only inside that OpMode.`,
    );
  }
  if (f.activeOpMode === DRIVE_TUNING_OPMODE) {
    return gate('starting', 'info', `${DRIVE_TUNING_OPMODE} is starting`, 'Waiting for the robot to accept drive tests. This takes a moment after INIT.');
  }
  return gate(
    'notRunning',
    'warn',
    GATE_NOT_RUNNING_TITLE,
    `${initFirstText('drive')} Use the button here or the Driver Station. The drive stays still in INIT until you start a test.`,
    true,
  );
}

// ------------------------------------------------------------------------------------------------ battery

/** Drive tests do not start below this many volts (DRIVE-TUNING-SPEC §9 "Battery"). */
export const DRIVE_BATTERY_BLOCK_V = BATTERY_LOW;
/**
 * Below this many volts the page warns that results drift with a tired battery (DRIVE-TUNING-SPEC §9: a test
 * repeatability limit, not the match limit).  From here up to BATTERY_WARN the battery is "OK for tests".
 */
export const DRIVE_BATTERY_WARN_V = 12.5;

/** The start limit, as its own sentence. */
export const BATTERY_START_LIMIT = `Tests need at least ${DRIVE_BATTERY_BLOCK_V.toFixed(1)} V.`;

export interface BatteryNote {
  level: 'block' | 'warn' | 'ok' | 'unknown';
  text: string;
}

/** The battery line of the start gate, with the word of the app's battery badge (`status`, useBatteryStatus). */
export function batteryNote(volts: number | undefined, status?: BatteryStatus): BatteryNote {
  if (volts == null || !Number.isFinite(volts)) {
    return { level: 'unknown', text: 'Battery voltage unknown: the robot is not sending it. Check the battery before each test.' };
  }
  // One decimal, or two when one would round up to a limit the reading is below ("11.95 V", never "12.0 V: charge it";
  // "12.58 V", never "12.6 V" below the 12.6 V match limit).
  const near = (limit: number) => volts < limit && Number(volts.toFixed(1)) >= limit;
  const v = near(DRIVE_BATTERY_BLOCK_V) || near(DRIVE_BATTERY_WARN_V) || near(BATTERY_WARN) ? volts.toFixed(2) : volts.toFixed(1);
  // The words of the app's battery table (robot/powerLimits.ts BATTERY_TEXT), lower case after the colon.
  const word = (k: BatteryStatus) => (status === 'low' ? 'charge or swap it' : BATTERY_TEXT[status ?? k].word.toLowerCase());
  if (volts < DRIVE_BATTERY_BLOCK_V) {
    return { level: 'block', text: `Battery ${v} V: charge or swap it. ${BATTERY_START_LIMIT}` };
  }
  if (status === 'old') return { level: 'unknown', text: `Battery ${v} V: ${word('old')}.` };
  if (volts < DRIVE_BATTERY_WARN_V) {
    return { level: 'warn', text: `Battery ${v} V: ${word('warn')}. Results are more repeatable above ${DRIVE_BATTERY_WARN_V.toFixed(1)} V.` };
  }
  if (status === 'load') return { level: 'ok', text: `Battery ${v} V: ${word('load')}. ${BATTERY_START_LIMIT}` };
  if (volts < BATTERY_WARN) {
    return { level: 'ok', text: `Battery ${v} V: OK for tests (below ${BATTERY_WARN.toFixed(1)} V for a match).` };
  }
  return { level: 'ok', text: `Battery ${v} V: ${word('good')}.` };
}

// ------------------------------------------------------------------------------------------------ start gate

export interface DriveStartFacts {
  gate: DriveGate;
  batteryV: number | undefined;
  /** The test's prerequisite results are in (order.ts gateSteps state 'ready'). */
  prerequisitesMet: boolean;
  /** order.ts's missing-input sentence for a blocked step. */
  prerequisiteReason?: string | null;
  /** The test's Space card was acknowledged this session. */
  spaceAcknowledged: boolean;
  /** Full power (VMAX, DECEL): the per-session confirmation was given. Omit for tests below full power. */
  fullPowerConfirmed?: boolean;
  /** The test runs at full power. */
  fullPower?: boolean;
}

export const START_NEEDS_SPACE = 'Read the space card for this test and confirm the space is clear.';
export const START_NEEDS_FULL_POWER = 'This test runs at full power: confirm it once for this session first.';

/**
 * Why a drive test cannot start, or null when it can: connected, the Drive Tuning OpMode in
 * INIT or running, competition mode off, battery at least 12.0 V, the prerequisites done, and the Space card
 * acknowledged.  The robot enforces its own guards; this keeps the Start control honest.
 */
export function driveStartBlocked(f: DriveStartFacts): string | null {
  if (!f.gate.ready) return f.gate.kind === 'notRunning' ? initFirstText('drive') : f.gate.text;
  if (batteryNote(f.batteryV).level === 'block') return batteryNote(f.batteryV).text;
  if (!f.prerequisitesMet) return f.prerequisiteReason || 'Finish the earlier steps first.';
  if (!f.spaceAcknowledged) return START_NEEDS_SPACE;
  if (f.fullPower && !f.fullPowerConfirmed) return START_NEEDS_FULL_POWER;
  return null;
}

// ------------------------------------------------------------------------------------------------ session acknowledgments

/** Acknowledgments kept for this app session only (never stored): the Space card per test, full power once. */
export interface DriveAcks {
  /** `${profile}:${test}` keys of acknowledged Space cards. */
  space: readonly string[];
  fullPower: boolean;
}

export const NO_ACKS: DriveAcks = { space: [], fullPower: false };

export function spaceAckKey(profile: string, test: DriveTestKind | string): string {
  return `${profile}:${test}`;
}

export function hasSpaceAck(acks: DriveAcks, profile: string, test: DriveTestKind | string): boolean {
  return acks.space.includes(spaceAckKey(profile, test));
}

/** The acknowledgments with this test's Space card added (the same object when it already was). */
export function ackSpace(acks: DriveAcks, profile: string, test: DriveTestKind | string): DriveAcks {
  const key = spaceAckKey(profile, test);
  return acks.space.includes(key) ? acks : { ...acks, space: [...acks.space, key] };
}

// ------------------------------------------------------------------------------------------------ leaving the page

export const LEAVE_TITLE = 'Stop the test and leave Drive Tuning?';
export const LEAVE_OK = 'Stop and leave';
export const STOP_REASON_LEFT_PAGE = 'Stopped: you left Drive Tuning.';

/** The leave confirmation's message, naming the running test when known. */
export function leaveMessage(testLabel: string | null): string {
  const what = testLabel ? `"${testLabel}" is running.` : 'A drive test is running.';
  return `${what} Leaving this page stops it first, so the robot stops moving.`;
}

/** True when a navigation from `from` to `to` must ask first: it leaves Drive Tuning while a drive test runs. */
export function leaveNeedsConfirm(from: string, to: string, driveTestActive: boolean): boolean {
  return driveTestActive && from === DRIVE_TUNING_PAGE && to !== DRIVE_TUNING_PAGE;
}

/** The page id (pages/index.ts). */
export const DRIVE_TUNING_PAGE = 'drivetuning';
