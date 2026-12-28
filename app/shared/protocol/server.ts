// Messages from the robot to the app, and the features hello lists.
import type { CompetitionMsg } from './competition.ts';
import type { CoexistEntry, ServerPortInfo } from './connection.ts';
import type { TopicInfo, TopicValue } from './topics.ts';
import type { TunableFieldMeta, TunableGroupMeta, TunablesManifestExtras } from './tunables.ts';
import type { TestProgressMsg, TestResultMsg, TestSamplesMsg } from './tuningTests.ts';

// ---------------------------------------------------------------------------------------------------------------
// Server -> client messages
// ---------------------------------------------------------------------------------------------------------------

export interface BuildInfo {
  commit?: string; // full git hash
  branch?: string;
  dirty?: boolean; // uncommitted changes at build time
  time?: string; // ISO-8601 build time
  user?: string; // who built it (OS user name); only from a kinetic.gradle older than 1.9.26
  host?: string; // computer name that built it; only from a kinetic.gradle older than 1.9.26
  message?: string; // last commit subject
  project?: string; // project folder name
}

export interface CameraInfo {
  name: string; // "Limelight"
  /** URL path on the robot server (e.g. "/camera/limelight") OR an absolute URL. */
  url: string;
  /**
   * The robot's stream caps for a camera it serves itself (Kinetic.cameraStream): frames per
   * second, image width in pixels, and JPEG quality (1-100).  Absent = not reported (a URL proxy or an older robot).
   */
  stream?: CameraStreamCaps;
  /** What the robot served for this camera in the last second (hello = a snapshot on connect; GET /api/info = current). */
  live?: CameraLiveCounters;
}
/**
 * CameraInfo.live: fps is the highest frame rate among the viewers, kbps the sum of their data rates (kilobits per
 * second), and viewers the open connections.  Absent on older robots and for cameras the robot does not serve itself.
 */
export interface CameraLiveCounters {
  fps: number;
  kbps: number;
  viewers: number;
}
/** CameraInfo.stream: each cap is absent when the robot does not report it. */
export interface CameraStreamCaps {
  maxFps?: number;
  maxWidthPx?: number;
  quality?: number;
}

export interface HelloMsg {
  t: 'hello';
  protocol: number;
  server: string; // "kinetic-robot/1.0.0"
  ts: number;
  /** wallMs: the robot's wall clock (System.currentTimeMillis()) when the hello was built, to map recording times to log times. */
  robot: { name: string; sdk?: string; rcApp?: string; device?: string; sim?: boolean; wallMs?: number };
  build: BuildInfo | null;
  cameras: CameraInfo[];
  /** The base features plus the optional HelloFeaturesExt keys (competition mode, roles, gamepad monitor, and so on). */
  features: { opmodeControl: boolean; gamepad: boolean; hwMonitor: boolean; source: boolean; tunables: boolean } & HelloFeaturesExt;
  /** The port the server bound and why (absent on robots before the fallback port). */
  serverPort?: ServerPortInfo;
  /** Other dashboards and libraries found in the robot code (absent = not reported). */
  coexist?: CoexistEntry[];
}

export interface TopicsMsg {
  t: 'topics'; // the FULL list (sent on connect); replaces whatever the client had
  topics: TopicInfo[];
}
export interface AnnounceMsg {
  t: 'announce'; // new or changed topics
  topics: TopicInfo[];
}
export interface UnannounceMsg {
  t: 'unannounce';
  names: string[];
}

/**
 * Batched values, sent at up to 50 Hz, only for topics that changed since the last batch.
 * v = latest value per topic.  h = EVERY sample since the last batch, [ts, value] pairs, for numeric topics that changed
 * more than once in the batch (so graphs see loop-rate data).  When h has a topic, h holds the latest sample as well.
 */
export interface ValuesMsg {
  t: 'values';
  ts: number;
  v: Record<string, TopicValue>;
  h?: Record<string, Array<[number, number]>>;
}

export type OpModeFlavor = 'TELEOP' | 'AUTONOMOUS' | 'SYSTEM';
export interface OpModeInfo {
  name: string;
  group: string; // "$$$$$$$" (the SDK's default group) is sent as ""
  flavor: OpModeFlavor;
  source?: string; // ANDROID_STUDIO | BLOCKLY | ONBOTJAVA | EXTERNAL_LIBRARY
  /** An Autonomous: the TeleOp it preselects when it ends (the SDK's OpMode metadata).  Absent = none. */
  autoTransition?: string;
}
export interface OpModesMsg {
  t: 'opmodes';
  list: OpModeInfo[];
}

export type OpModeRunState = 'STOPPED' | 'INIT' | 'RUNNING';
export interface OpModeStateMsg {
  t: 'opmodeState';
  name: string | null; // null / "$Stop$Robot$" means no OpMode
  state: OpModeRunState;
  ts: number; // when this state began (robot ms)
}

/** One telemetry snapshot, sent every time the OpMode calls telemetry.update() (at most ~25 Hz). */
export interface TelemetryItem {
  k?: string; // caption (absent for addLine)
  v: string; // value text exactly as the Driver Station shows it
}
export interface TelemetryMsg {
  t: 'telemetry';
  ts: number;
  opMode: string | null;
  items: TelemetryItem[];
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
/**
 * Robot log line.  Two special sources (like Elastic's robot-side notifications and tab selection):
 *   src 'notify'    -> the dashboard shows a toast notification; msg = title, then '\n', then the body text; level = color.
 *   src 'selectTab' -> the dashboard switches to the dashboard tab whose name equals msg (case-insensitive).
 * Robot API: Kinetic.notify(level, title, body) and Kinetic.selectTab(name).
 */
export interface LogMsg {
  t: 'log';
  ts: number;
  level: LogLevel;
  src: string; // "telemetry" (telemetry.log()), "kinetic", "opmode", or a robot-code tag
  msg: string;
}

export type TunableType =
  | 'double' | 'float' | 'int' | 'long' | 'short' | 'byte' | 'boolean' | 'char' | 'string' | 'enum'
  | 'double[]' | 'float[]' | 'int[]' | 'long[]' | 'boolean[]' | 'string[]' | 'double[][]' | 'int[][]';

/** Annotated fields also carry the TunableFieldMeta keys, flat on the field (not nested). */
export interface TunableField extends TunableFieldMeta {
  /** Unique id "<Group>.<FIELD>", e.g. "RobotConstants.Shooter.FLYWHEEL_IDLE_TPS". */
  id: string;
  group: string; // "RobotConstants.Shooter"
  name: string; // "FLYWHEEL_IDLE_TPS"
  className: string; // JVM name, e.g. "org.firstinspires.ftc.teamcode.RobotConstants$Shooter"
  type: TunableType;
  value: unknown; // current value (number | boolean | string | arrays)
  defaultValue: unknown; // value compiled into the APK (captured at server start, before saved overrides)
  saved: boolean; // an override for this field is saved on the robot (applied at every robot start)
  /** The saved override is not in `value` yet: the robot applies it at the next INIT (library 1.9.31 or later). */
  waits?: boolean;
  modified: boolean; // value != defaultValue
  enumValues?: string[];
  /** true = cannot be tuned live: a `static final` primitive/String is inlined by javac. */
  readOnly?: boolean;
  readOnlyReason?: string;
  /**
   * A 1-D array field whose length never changes (an OpenCV Scalar as double[4], a Rect as int[4] x, y, width, height,
   * or a final 1-D array, at its length): the editor edits the elements but offers no add or remove.  Absent = any length.
   */
  fixedLength?: number;
}
/** Annotated classes also carry the TunableGroupMeta keys, flat on the group. */
export interface TunableGroup extends TunableGroupMeta {
  name: string;
  className: string;
  fields: TunableField[];
}
export interface TunablesMsg extends TunablesManifestExtras {
  t: 'tunables'; // full list
  groups: TunableGroup[];
}
export interface TunableMsg {
  t: 'tunable'; // one field changed (by any client or by robot code)
  field: TunableField;
}

export type DeviceType =
  | 'DcMotor' | 'Servo' | 'CRServo' | 'IMU' | 'VoltageSensor' | 'Limelight' | 'Pinpoint' | 'DistanceSensor'
  | 'ColorSensor' | 'TouchSensor' | 'AnalogInput' | 'DigitalChannel' | 'LED' | 'Webcam' | 'LynxModule' | 'Other';
export interface DeviceInfo {
  name: string; // configuration name
  type: DeviceType;
  className: string;
  connection?: string; // e.g. "Control Hub, port 2"
  port?: number;
  /**
   * LynxModule entries only: hub identity (it changes only when the configuration loads).  address = the RS-485 module
   * address; parent = the hub the Robot Controller talks to directly; firmware and serial = null when unknown.  Libraries
   * after 1.8.2: embedded = the Control Hub's built-in module and via = the parent hub of a child on RS485 (both
   * with a null serial).  Older libraries send the SDK's serial as is: "(embedded)" for the built-in module, and the
   * parent's serial for a child (robot/deviceLinks.ts hubLinkText reads both).
   */
  hub?: { address: number; parent: boolean; firmware: string | null; serial: string | null; embedded?: boolean; via?: string };
  /** Devices on a hub (motors and servos; libraries after 1.8.2 also I2C, analog, and digital devices): its hub's name. */
  hubName?: string;
  /** I2C devices (libraries after 1.8.2): the hub's I2C bus. */
  bus?: number;
  /**
   * Devices that are not on a hub (libraries after 1.8.2): 'usb-network' for a network device on a USB port (a Limelight
   * 3A acts as a network adapter over USB), 'ethernet' only for one whose SDK text says Ethernet and not USB, and 'usb'
   * for a USB device such as a webcam.
   */
  link?: 'usb-network' | 'ethernet' | 'usb';
}
export interface DevicesMsg {
  t: 'devices';
  devices: DeviceInfo[];
  configName?: string; // active robot configuration name
}

export interface GamepadStatusMsg {
  t: 'gamepadStatus';
  slot1: { injecting: boolean };
  slot2: { injecting: boolean };
}

export interface ResultMsg {
  t: 'result';
  re: number; // the client's req id
  ok: boolean;
  error?: string;
  data?: unknown;
}
export interface PongMsg {
  t: 'pong';
  id: number;
  ts: number;
}
/**
 * The robot's wall clock was set (the Driver Station does it as it connects): wallMs at robot time ts takes the place of
 * hello.robot.wallMs from here on. Within about a second of the change; libraries before 1.9.26 do not send it.
 */
export interface ClockMsg {
  t: 'clock';
  ts: number;
  wallMs: number;
}

export type ServerMsg =
  | HelloMsg | TopicsMsg | AnnounceMsg | UnannounceMsg | ValuesMsg | OpModesMsg | OpModeStateMsg | TelemetryMsg | LogMsg
  | TunablesMsg | TunableMsg | DevicesMsg | GamepadStatusMsg | ResultMsg | PongMsg | ClockMsg | CompetitionMsg
  | TestProgressMsg | TestResultMsg | TestSamplesMsg;

/** Additional HelloMsg.features keys. */
export interface HelloFeaturesExt {
  competitionMode?: boolean; // the robot accepts CompetitionCmd
  liveTuning?: boolean; // live-tuning lock state at connect (false = locked); LIVE_TUNING_TOPIC follows changes
  roles?: boolean; // the robot library sets meta.role (look up by role first, by name second)
  gamepadMonitor?: boolean; // the robot accepts GamepadMonitorCmd and publishes GAMEPAD_TOPICS
  controls?: boolean; // the robot library has Kinetic.controls (control maps under GAMEPAD_TOPICS.controlsPrefix)
  /** Robot health: hub identity in devices, HwMonitorCmd.scope, the HwSetCmd diagnostics props, DIAG_TOPICS. */
  diag?: boolean;
  /** The robot serves HTTP_ENDPOINTS.robotLogFull, logsList, and logFile. */
  logsFull?: boolean;
  /** Test targets the robot accepts test* commands for right now ("drive", "mechanism"), from the registered handlers. */
  tuning?: string[];
  /** Simulator only: the robot accepts SimFaultCmd. */
  simFaults?: boolean;
  /** Simulator only: the robot accepts SimDragCmd. */
  simDrag?: boolean;
  /**
   * Solo testing on the robot: the robot reads TestRunParams (testStart params.run) and
   * applies its own solo rules.  Absent on older robots: the app keeps the app-side model.
   */
  soloRun?: SoloRunFeature;
  /**
   * The FF_CHECK drive test runs DriveTestParams.variant 'turn' (an in-place turn for angular kA).  Absent = the
   * library ignores variant and runs the linear check, so the app never sends 'turn' to it.
   */
  driveFfTurn?: boolean;
}
/**
 * hello.features.soloRun.  version = the robot's solo-rule version (1 = the first, Kinetic 1.9.1), so a newer app can
 * tell which rules the robot enforces.  requireHold = the team's code called Kinetic.tuning.requireHold(true): the app
 * uses the hold-to-run control for every powered test, as with its own "Require holding the button" option.
 */
export interface SoloRunFeature {
  version: number;
  requireHold: boolean;
}
