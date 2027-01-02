// Messages from the app to the robot.
import type { CompetitionCmd } from './competition.ts';
import type { TopicValue } from './topics.ts';
import type {
  SimDragCmd, SimFaultCmd, TestAckCmd, TestApplyCmd, TestClearFaultCmd, TestHeartbeatCmd, TestReadCmd, TestRebuildCmd,
  TestResendCmd, TestStartCmd, TestStopCmd,
} from './tuningTests.ts';

// ---------------------------------------------------------------------------------------------------------------
// Client -> server messages.  "req" (optional) is echoed back in a ResultMsg.re.
// ---------------------------------------------------------------------------------------------------------------

/** sentTs here and below: the robot clock when the app sent it. A late value is refused, unless it only stops something. */
export interface SetCmd { t: 'set'; name: string; value: TopicValue; sentTs?: number; req?: number }
export interface TuneCmd { t: 'tune'; id: string; value: unknown; sentTs?: number; req?: number }
/** Persist current values on the robot (/sdcard/FIRST/kinetic/tunables.json); ids absent = every modified field. */
export interface TuneSaveCmd { t: 'tuneSave'; ids?: string[]; req?: number }
/** Back to the compiled default and forget any saved override; ids absent = all. */
export interface TuneRevertCmd { t: 'tuneRevert'; ids?: string[]; sentTs?: number; req?: number }
/** The run an automatic STOP is for: its OpMode, and its opmodeState.ts (INIT or RUNNING) when the app knows it. */
export interface OpModeRun { name: string; ts?: number }
/**
 * `run` goes only with a STOP that nobody pressed.  The robot ignores that STOP when another run is certainly in INIT or
 * running, and answers ok with `data.otherRun` (its name).  An older library ignores `run` and stops what runs.
 * `sentTs`: the robot clock when the app sent it, absent when unknown.  The robot refuses an INIT or START that arrives
 * more than 1.5 s after that, or that was sent before a STOP that is already there; it never refuses a STOP for its time.
 * An older library does not look at it.
 */
export interface OpModeCmd { t: 'opmode'; action: 'init' | 'start' | 'stop'; name?: string; run?: OpModeRun; sentTs?: number; req?: number }

export interface GamepadState {
  left_stick_x: number; left_stick_y: number; right_stick_x: number; right_stick_y: number; // -1..1, y DOWN positive like the SDK
  left_trigger: number; right_trigger: number; // 0..1
  a: boolean; b: boolean; x: boolean; y: boolean;
  dpad_up: boolean; dpad_down: boolean; dpad_left: boolean; dpad_right: boolean;
  left_bumper: boolean; right_bumper: boolean;
  back: boolean; start: boolean; guide: boolean; // Xbox: back = View, start = Menu
  left_stick_button: boolean; right_stick_button: boolean;
}
/**
 * Virtual gamepad: copies this state into the active OpMode's gamepad1/gamepad2.  Send at 20-50 Hz while enabled.
 * Safety: the robot stops injecting (and zeroes that gamepad once) if no gamepad message arrives for 500 ms,
 * or when enabled=false arrives.  A real Driver Station gamepad that changes state overwrites the injected one.
 */
export interface GamepadCmd {
  t: 'gamepad';
  slot: 1 | 2;
  enabled: boolean;
  state?: GamepadState;
  /**
   * The ts of the newest opmodeState the app has let go for.  Only from inputs that can stay held by themselves (on-screen
   * and keyboard): the robot (library 1.9.29 and later) reads them as centered until this is its own OpMode state.
   */
  stateTs?: number;
}

/**
 * Hardware monitor: publish HW/<device>/<prop> topics at hz (1..20). Off by default because each read costs bus time.
 * scope (hello.features.diag): 'all' (default) = every device plus the hubs; 'hubs' = only the hub readings
 * (hubTopic(hub, prop), at most 2 Hz), for the Robot health card.
 */
export interface HwMonitorCmd { t: 'hwMonitor'; enabled: boolean; hz?: number; scope?: 'all' | 'hubs'; req?: number }
/**
 * Command one device.  ONLY accepted while the built-in OpMode "Kinetic Device Tester" is INIT or RUNNING.
 * prop: 'power' (DcMotor/CRServo, -1..1), 'position' (Servo 0..1), 'velocity' (DcMotorEx ticks/s), 'stop' (all devices off).
 * Diagnostics additions (hello.features.diag): 'currentLimit' (value 0 = off, or 0.1 to 15 A: the over-current trip of the
 * tester's PowerGuard), 'clearFault' (clears the latched Tester/Fault); `name` is ignored for both.  'watch' (a sensor for
 * the Robot Check): see TESTER_WATCH_MAX.
 * Checks and servo setup (limits in DEVICE_TESTER_CHECKS):
 * - 'signCheck': value = power 0.15 to 0.25; runs the motor forward 300 ms, then testerTopic(name, 'SignCheck') is one of
 *   SIGN_CHECK_RESULTS (empty while it runs or when interrupted).
 * - 'pairNudge': name = pairNudgeName(a, b) (two motors joined by '\n'); value = power 0.05 to 0.4, either sign; runs both
 *   300 ms and stops early when they diverge; TESTER_PAIR_RESULT_TOPIC is '<status>: <sentence>' (pairNudgeStatus).
 * - 'servoMin', 'servoMax': value 0 to 1, min below max; a clamp for this run of the tester: later 'position' commands
 *   outside it are clamped.
 * - 'pwmLow', 'pwmHigh': µs, 500 to 2,500, low below high (SDK default 600 to 2,400): the servo's PWM range, put back when
 *   the OpMode stops.  'pwmEnable': 1 on, 0 off (the servo goes limp: the safe state).
 * A sign check or pair nudge runs only while nothing else moves.  While Tester/Fault is latched, 'signCheck', 'pairNudge',
 * 'pwmLow', 'pwmHigh', and 'pwmEnable' 1 are refused with the fault message ('servoMin', 'servoMax', 'pwmEnable' 0 never).
 * Settings snapshot: 'snapshot' (a motor, servo, or continuous servo; the value is ignored)
 * reads the device's settings and publishes testerSnapshotTopic(name) once; it drives nothing.
 */
export interface HwSetCmd {
  t: 'hwSet';
  name: string;
  prop:
    | 'power' | 'position' | 'velocity' | 'stop' | 'currentLimit' | 'clearFault' | 'watch'
    | 'signCheck' | 'pairNudge' | 'servoMin' | 'servoMax' | 'pwmLow' | 'pwmHigh' | 'pwmEnable' | 'snapshot';
  value?: number;
  /** The robot clock when the app sent it: a late command that moves something is refused (stop never is). */
  sentTs?: number;
  req?: number;
}
export interface PingCmd { t: 'ping'; id: number }
/** Ask the server to resend the full state (hello, opmodes, opmodeState, topics, values, tunables, devices). */
export interface SyncCmd { t: 'sync'; req?: number }

/** Store a dashboard layout on the robot (served back at HTTP_ENDPOINTS.layout); layout = the app's DashboardLayout JSON. */
export interface LayoutPutCmd { t: 'layoutPut'; layout: unknown; req?: number }

/**
 * Opt-in robot gamepad monitor: publish GAMEPAD_TOPICS at hz (5..50, default 25) while enabled, this client is
 * connected, and a renewal arrived in the last GAMEPAD_MONITOR_LEASE_MS.  The app resends every GAMEPAD_MONITOR_RENEW_MS.
 * Supported when hello.features.gamepadMonitor is true.
 */
export interface GamepadMonitorCmd { t: 'gamepadMonitor'; enabled: boolean; hz?: number; req?: number }

/**
 * Save the robot server's port settings in server.json (used when the Robot Controller app next starts).  All three
 * fields are required.  Answered by a ResultMsg: ok true with data {restartNeeded: true, file}, or ok false with a plain
 * sentence (the ServerConfig.validate rules, or "Stop the OpMode first..." while an OpMode runs).
 */
export interface ServerConfigCmd { t: 'serverConfig'; port: number; fallbackPort: number; nextFtc: 'yield' | 'keep'; req?: number }

export type ClientMsg =
  | SetCmd | TuneCmd | TuneSaveCmd | TuneRevertCmd | OpModeCmd | GamepadCmd | HwMonitorCmd | HwSetCmd | PingCmd | SyncCmd
  | LayoutPutCmd | CompetitionCmd | GamepadMonitorCmd
  | TestStartCmd | TestStopCmd | TestHeartbeatCmd | TestApplyCmd | TestReadCmd | TestRebuildCmd | TestAckCmd | TestResendCmd
  | TestClearFaultCmd | SimFaultCmd | SimDragCmd | ServerConfigCmd;
