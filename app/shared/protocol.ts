/**
 * Kinetic wire protocol, version 1.  THE CONTRACT between the robot library (robot/src/com/kinetic, Java)
 * and the desktop app.  docs/protocol.md explains it in prose; this file is the source of truth for field names.
 *
 * Transport: ONE TCP port on the Robot Controller (default 5810, like FRC NetworkTables 4).
 *   - HTTP GET  /api/...            JSON / files (see HTTP_ENDPOINTS below), CORS "*".
 *   - WebSocket /ws                 JSON text frames, one message object per frame, every object has a "t" field.
 * Robot address on the Control Hub Wi-Fi: 192.168.43.1.
 *
 * Time: every "ts" is ROBOT time in milliseconds since the Kinetic server started (monotonic, double).
 */

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 5810;
export const DEFAULT_ROBOT_HOST = '192.168.43.1';

export const HTTP_ENDPOINTS = {
  info: '/api/info', // HelloMsg payload (without t)
  build: '/api/build', // BuildInfo JSON, 404 if the APK has no Kinetic snapshot
  sourceZip: '/api/source.zip', // zip of TeamCode/src/main (+ build.json) embedded at build time, 404 if none
  tunables: '/api/tunables', // TunablesMsg payload
  topics: '/api/topics', // {topics: TopicInfo[], values: Record<string, TopicValue>}
  robotLog: '/api/logs/robot', // text/plain, tail (last ~512 KB) of /sdcard/FIRST/robotControllerLog.txt
  limelightStream: '/camera/limelight', // multipart/x-mixed-replace MJPEG proxied from the Limelight (172.29.0.1:5800)
  /**
   * Dashboard layout stored ON THE ROBOT (like Elastic's "Load layout from robot"): GET returns the JSON saved with
   * LayoutPutCmd (/sdcard/FIRST/kinetic/layout.json), else the APK asset kinetic/layout.json, else 404.
   */
  layout: '/api/layout',
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Topics (NetworkTables-like key/value entries)
// ---------------------------------------------------------------------------------------------------------------

export type TopicType = 'double' | 'boolean' | 'string' | 'double[]' | 'string[]' | 'boolean[]' | 'json';

/** A hint telling the dashboard which widget suits a topic best. */
export type TopicKind =
  | 'value' // plain value (default)
  | 'chooser' // writable string, meta.options = string[] (like SendableChooser)
  | 'button' // writable boolean; dashboard sets true, robot resets to false when it consumes the press
  | 'number' // writable double set from the dashboard (meta.min/max/step optional)
  | 'toggle' // writable boolean set from the dashboard
  | 'text' // writable string set from the dashboard
  | 'pose' // double[] = [x, y, headingRadians] (inches); meta.frame = 'pedro' | 'ftc'
  | 'path' // double[] = [x0, y0, x1, y1, ...] (inches); meta.frame
  | 'field' // json FieldOverlay
  | 'telemetry' // auto-published from a telemetry.addData caption (string or number)
  | 'hardware'; // auto-published by the hardware monitor (HW/<device>/<property>)

export type TopicValue = number | boolean | string | number[] | string[] | boolean[] | unknown;

export interface TopicInfo {
  /** "/"-separated path, e.g. "Shooter/Velocity". Telemetry captions appear as "Telemetry/<caption>". */
  name: string;
  type: TopicType;
  /** true = the dashboard may send {t:"set"} for it. */
  writable: boolean;
  kind?: TopicKind;
  meta?: {
    options?: string[]; // chooser
    default?: TopicValue;
    min?: number;
    max?: number;
    step?: number;
    units?: string; // e.g. "in", "ticks/s", "deg"
    frame?: 'pedro' | 'ftc'; // pose/path/field: pedro = 0..144 in, origin at a field corner; ftc = -72..72, origin at center
    color?: string; // pose/path drawing color
    description?: string;
    [k: string]: unknown;
  };
}

/** Field overlay drawn by the Field widget (topic kind 'field', type 'json'). Units: inches, radians. */
export interface FieldOverlay {
  frame?: 'pedro' | 'ftc';
  ops: FieldOp[];
}
export type FieldOp =
  | { op: 'circle'; x: number; y: number; r: number; color?: string; fill?: string; width?: number }
  | { op: 'line'; pts: number[]; color?: string; width?: number; dash?: boolean } // polyline [x0,y0,x1,y1,...]
  | { op: 'poly'; pts: number[]; color?: string; fill?: string; width?: number } // closed polygon
  | { op: 'rect'; x: number; y: number; w: number; h: number; color?: string; fill?: string; width?: number } // x,y = min corner
  | { op: 'text'; x: number; y: number; text: string; color?: string; size?: number }
  | { op: 'robot'; x: number; y: number; h: number; w?: number; l?: number; color?: string }; // h = heading rad

// ---------------------------------------------------------------------------------------------------------------
// Server -> client messages
// ---------------------------------------------------------------------------------------------------------------

export interface BuildInfo {
  commit?: string; // full git hash
  branch?: string;
  dirty?: boolean; // uncommitted changes at build time
  time?: string; // ISO-8601 build time
  user?: string; // who built it (OS user name)
  host?: string; // computer name that built it
  message?: string; // last commit subject
  project?: string; // project folder name
}

export interface CameraInfo {
  name: string; // "Limelight"
  /** URL path on the robot server (e.g. "/camera/limelight") OR an absolute URL. */
  url: string;
}

export interface HelloMsg {
  t: 'hello';
  protocol: number;
  server: string; // "kinetic-robot/1.0.0"
  ts: number;
  robot: { name: string; sdk?: string; rcApp?: string; device?: string; sim?: boolean };
  build: BuildInfo | null;
  cameras: CameraInfo[];
  features: { opmodeControl: boolean; gamepad: boolean; hwMonitor: boolean; source: boolean; tunables: boolean };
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

export interface TunableField {
  /** Unique id "<Group>.<FIELD>", e.g. "BioBuzzConstants.Shooter.FLYWHEEL_IDLE_TPS". */
  id: string;
  group: string; // "BioBuzzConstants.Shooter"
  name: string; // "FLYWHEEL_IDLE_TPS"
  className: string; // JVM name, e.g. "org.firstinspires.ftc.teamcode.BioBuzzConstants$Shooter"
  type: TunableType;
  value: unknown; // current value (number | boolean | string | arrays)
  defaultValue: unknown; // value compiled into the APK (captured at server start, before saved overrides)
  saved: boolean; // an override for this field is saved on the robot (applied at every robot start)
  modified: boolean; // value != defaultValue
  enumValues?: string[];
  /** true = cannot be tuned live: a `static final` primitive/String is inlined by javac. */
  readOnly?: boolean;
  readOnlyReason?: string;
}
export interface TunableGroup {
  name: string;
  className: string;
  fields: TunableField[];
}
export interface TunablesMsg {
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

export type ServerMsg =
  | HelloMsg | TopicsMsg | AnnounceMsg | UnannounceMsg | ValuesMsg | OpModesMsg | OpModeStateMsg | TelemetryMsg | LogMsg
  | TunablesMsg | TunableMsg | DevicesMsg | GamepadStatusMsg | ResultMsg | PongMsg;

// ---------------------------------------------------------------------------------------------------------------
// Client -> server messages.  "req" (optional) is echoed back in a ResultMsg.re.
// ---------------------------------------------------------------------------------------------------------------

export interface SetCmd { t: 'set'; name: string; value: TopicValue; req?: number }
export interface TuneCmd { t: 'tune'; id: string; value: unknown; req?: number }
/** Persist current values on the robot (/sdcard/FIRST/kinetic/tunables.json); ids absent = every modified field. */
export interface TuneSaveCmd { t: 'tuneSave'; ids?: string[]; req?: number }
/** Back to the compiled default and forget any saved override; ids absent = all. */
export interface TuneRevertCmd { t: 'tuneRevert'; ids?: string[]; req?: number }
export interface OpModeCmd { t: 'opmode'; action: 'init' | 'start' | 'stop'; name?: string; req?: number }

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
export interface GamepadCmd { t: 'gamepad'; slot: 1 | 2; enabled: boolean; state?: GamepadState }

/** Hardware monitor: publish HW/<device>/<prop> topics at hz (1..20). Off by default because each read costs bus time. */
export interface HwMonitorCmd { t: 'hwMonitor'; enabled: boolean; hz?: number; req?: number }
/**
 * Command one device.  ONLY accepted while the built-in OpMode "Kinetic Device Tester" is INIT or RUNNING.
 * prop: 'power' (DcMotor/CRServo, -1..1), 'position' (Servo 0..1), 'velocity' (DcMotorEx ticks/s), 'stop' (all devices off).
 */
export interface HwSetCmd { t: 'hwSet'; name: string; prop: 'power' | 'position' | 'velocity' | 'stop'; value?: number; req?: number }
export interface PingCmd { t: 'ping'; id: number }
/** Ask the server to resend the full state (hello, opmodes, opmodeState, topics, values, tunables, devices). */
export interface SyncCmd { t: 'sync'; req?: number }

/** Store a dashboard layout on the robot (served back at HTTP_ENDPOINTS.layout); layout = the app's DashboardLayout JSON. */
export interface LayoutPutCmd { t: 'layoutPut'; layout: unknown; req?: number }

export type ClientMsg =
  | SetCmd | TuneCmd | TuneSaveCmd | TuneRevertCmd | OpModeCmd | GamepadCmd | HwMonitorCmd | HwSetCmd | PingCmd | SyncCmd
  | LayoutPutCmd;

/** Name of the built-in device tester OpMode registered by the robot library. */
export const DEVICE_TESTER_OPMODE = 'Kinetic Device Tester';
