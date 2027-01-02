// Tuning tests (test*): commands, progress, results, and samples.
import type { TestFault } from './diagnostics.ts';

// ---------------------------------------------------------------------------------------------------------------
// Tuning tests (test*): one protocol for Drive Tuning and the mechanism tools.
// The robot accepts them only while a TestHandler is registered (the "Kinetic Drive Tuning" or
// "Kinetic Mechanism Tuning" OpMode in INIT or RUNNING, or the simulator), never in competition mode.
// ---------------------------------------------------------------------------------------------------------------

/** Name of the built-in drive tuning OpMode registered by the robot library. */
export const DRIVE_TUNING_OPMODE = 'Kinetic Drive Tuning';
/** Name of the built-in mechanism tuning OpMode registered by the robot library (KineticCore.MECHANISM_TUNING_OPMODE). */
export const MECHANISM_TUNING_OPMODE = 'Kinetic Mechanism Tuning';
/** The app sends TestHeartbeatCmd this often while a test runs. */
export const TEST_HEARTBEAT_MS = 100;
/** The robot zeroes every output when no heartbeat arrived for this long ("Connection lost"). */
export const TEST_HEARTBEAT_TIMEOUT_MS = 250;

/** What a test drives: the drivetrain (group = the profile id, e.g. "pedro3") or one mechanism (group = its name). */
export interface TestTarget { kind: 'drive' | 'mechanism'; group: string }

/**
 * When an applied value takes effect (stated in words on the gain row): immediate; nextInit = at the next OpMode init or
 * construction; rebuild = after TestRebuildCmd; deploy = source only (Build & deploy).  Mechanism targets use
 * immediate and nextInit.
 */
export type Applies = 'immediate' | 'nextInit' | 'rebuild' | 'deploy';

/** Where the field was measured or typed (kinetic.project.json robot.provenance, mechanism physics). */
export type Provenance = 'measured' | 'datasheet' | 'typed' | 'estimated';

/**
 * Drive test kinds (a robot that does not know one refuses it with a message): IMU to LOCALIZATION, VALIDATE (the
 * validation runs), PREDICTIVE_BRAKE, PIDF_LOOP, and CENTRIPETAL
 * (Pedro 2.x), and OCTOQUAD.
 */
export type DriveTestKind =
  | 'IMU' | 'DIRECTIONS' | 'PUSH_FORWARD' | 'PUSH_LATERAL' | 'SPIN_OFFSETS' | 'OTOS'
  | 'RAMP_FORWARD' | 'RAMP_LATERAL' | 'RAMP_ANGULAR' | 'VMAX' | 'DECEL' | 'HEADING_BRAKE' | 'HEADING_ID' | 'BRAKE'
  | 'TRANSLATIONAL_ID' | 'FF_CHECK' | 'FEEDBACK' | 'ODOMETRY_CHECK' | 'LOCALIZATION' | 'VALIDATE'
  | 'PREDICTIVE_BRAKE' | 'PIDF_LOOP' | 'CENTRIPETAL' | 'OCTOQUAD';

/** One drive motor: its configured name and the direction the team's code sets. */
export interface DriveMotorSpec { name: string; direction: 'FORWARD' | 'REVERSE' }
/** A hub face, as RevHubOrientationOnRobot names it. */
export type HubFacing = 'UP' | 'DOWN' | 'FORWARD' | 'BACKWARD' | 'LEFT' | 'RIGHT';
/**
 * A localizer, by the ids the starter template's Localizer.TYPE also uses.  `auto` is the
 * template's "use what the robot's configuration has": the app resolves it to a concrete kind (the robot's last
 * published resolution, else detection) before a drive test, so `auto` is never sent in DriveTestParams.
 */
export type DriveLocalizerKind = 'driveEncoders' | 'deadWheels2' | 'deadWheels3' | 'pinpoint' | 'otos' | 'octoquad' | 'teamFactory' | 'auto';

/** TestStartCmd.params for a drive target.  Distances in inches, angles in radians. */
export interface DriveTestParams {
  /** Mecanum: the four wheels; tank: each side as a group. */
  motors:
    | { fl: DriveMotorSpec; fr: DriveMotorSpec; bl: DriveMotorSpec; br: DriveMotorSpec }
    | { left: DriveMotorSpec[]; right: DriveMotorSpec[] };
  /** names: device names by job (for example {par0, par1, perp} or {device}); factory: "pkg.Class#method" for teamFactory. */
  localizer: { kind: DriveLocalizerKind; names: Record<string, string>; factory?: string };
  imu: { name: string; logo: HubFacing; usb: HubFacing };
  limits: { powerCap: number; distanceIn: number; crossDriftIn: number; headingRad: number; timeoutS: number };
  zeroPower: 'BRAKE' | 'FLOAT';
  // per-test fields
  rampRate?: number; // power per s
  rampMax?: number; // power
  triggerInPerS?: number;
  trials?: number;
  powers?: number[];
  distanceIn?: number;
  /**
   * FF_CHECK only: 'linear' (default) is the profiled 64 in back-and-forth;
   * 'turn' is a profiled in-place turn of ±180° from the measured angular limits, for angular kA and the MOI estimate.
   * The app sends 'turn' only to a library that has it (how the app knows is not decided here).
   */
  variant?: 'linear' | 'turn';
}

/** How TestValueTarget.path is reached on the robot. */
export type TargetAccessKind = 'staticField' | 'nestedField' | 'configVar' | 'setter' | 'topic' | 'factory';
/** One live value a test can apply and read back: an entry of the target map (or a mechanism gain). */
export interface TestValueTarget {
  id: string;
  path: string;
  kind: TargetAccessKind;
  applies: Applies;
  valid?: { min?: number; max?: number };
}

/**
 * How the app's start control begins a run: 'read' = nothing moves; 'hand' = the
 * student moves the robot or mechanism by hand; 'stand' = a powered run after a countdown with the student standing
 * back; 'walk' = a powered run after a longer countdown that gives the student time to walk up to the robot; 'hold' =
 * the hold-to-run control (TestHeartbeatCmd held).  'hold' wins whenever the run uses the hold-to-run control (kind
 * 'hold', the app's "Require holding the button" option, or hello.features.soloRun.requireHold), whatever the start
 * kind would otherwise be.
 */
export type TestAttend = 'read' | 'hand' | 'stand' | 'walk' | 'hold';
/**
 * testStart params.run, for drive and mechanism targets alike.  Sent only to a robot
 * whose hello.features.soloRun is set; older robots never see it.  attend = how the run was started (TestAttend);
 * countdownS = the countdown the app ran before testStart (s; 0 = none); loopS = the finite run length of a loop test
 * (s; the robot asks for a check-in every 30 s on longer runs), absent for every other test.  limits.timeoutS, where
 * the app sends it, stays the robot's hard cap whatever loopS says.
 */
export interface TestRunParams {
  attend: TestAttend | (string & {});
  countdownS: number;
  loopS?: number;
}

/** Start one test.  test = a DriveTestKind for drive targets, or a mechanism test kind. */
export interface TestStartCmd {
  t: 'testStart';
  test: DriveTestKind | (string & {});
  target: TestTarget;
  /** run: TestRunParams (optional; only for a robot with hello.features.soloRun). */
  params: (DriveTestParams | Record<string, unknown>) & { run?: TestRunParams };
  /** The robot clock when the app sent it: a late start is refused. */
  sentTs?: number;
  req?: number;
}
/** STOP: always wins, in the same robot step. */
export interface TestStopCmd { t: 'testStop'; reason?: string; sentTs?: number; req?: number }
/** Sent every TEST_HEARTBEAT_MS while a test runs; held = the hold-to-run control is held (powered tests need it). */
export interface TestHeartbeatCmd { t: 'testHeartbeat'; held: boolean }
/** Apply a value live; answered by a TestResultMsg with apply set (and a ResultMsg when req is given). */
export interface TestApplyCmd { t: 'testApply'; target: TestValueTarget; value: unknown; sentTs?: number; req?: number }
/** Read a value back; answered like TestApplyCmd (before = after = readBack). */
export interface TestReadCmd { t: 'testRead'; target: TestValueTarget; req?: number }
/** Rebuild the team's follower or drive so rebuild values take effect.  Drive targets only; refused while a test runs. */
export interface TestRebuildCmd { t: 'testRebuild'; factory: string; sentTs?: number; req?: number }
/** Every TestSamplesMsg chunk up to and including seq arrived (the robot may recycle them). */
export interface TestAckCmd { t: 'testAck'; seq: number }
/** Send these chunks again; a recycled chunk answers once with error "samples lost". */
export interface TestResendCmd { t: 'testResend'; seqs: number[] }
/** Clear a latched TestFault (the student pressed Clear); new tests are refused until then. */
export interface TestClearFaultCmd { t: 'testClearFault'; req?: number }
/** Simulator only (hello.features.simFaults): turn one SimFaults flag on or off; value for flags that take one. */
export interface SimFaultCmd { t: 'simFault'; flag: string; on: boolean; value?: number; req?: number }
/** Simulator only (hello.features.simDrag): hold a mechanism at value (its units) while dragged; done = released. */
export interface SimDragCmd { t: 'simDrag'; group: string; value: number; done?: boolean; req?: number }

export type TestRunState = 'starting' | 'running' | 'stopping' | 'done' | 'stopped' | 'fault';
/** Robot -> app while a test runs (a few times a second) and on every state change. */
export interface TestProgressMsg {
  t: 'testProgress';
  test: string;
  target: TestTarget;
  state: TestRunState;
  elapsedS: number;
  message?: string; // the stop reason or the current phase, one sentence
  values?: Record<string, number>; // live readouts the card shows (trial, speed, distance, ...)
  fault?: TestFault;
}
/** The answer to TestApplyCmd and TestReadCmd. */
export interface TestApplyResult {
  target: TestValueTarget;
  before: unknown;
  after: unknown;
  readBack: unknown;
  applies: Applies;
  error: string | null;
}
/** Robot -> app: a test finished, stopped, or faulted (test set), or an apply or read answered (apply set, test null). */
export interface TestResultMsg {
  t: 'testResult';
  test: string | null;
  target: TestTarget;
  ok: boolean;
  message?: string;
  values?: Record<string, unknown>;
  apply?: TestApplyResult;
  fault?: TestFault;
}
/**
 * Robot -> app: rows of samples, never through the 50 Hz topic broadcaster.  columns (up to 32 names, the first is the
 * time) on the first chunk of a test; rows[i].length = columns.length.  error = "samples lost" for a recycled chunk.
 */
export interface TestSamplesMsg { t: 'testSamples'; seq: number; rows: number[][]; columns?: string[]; error?: string }
