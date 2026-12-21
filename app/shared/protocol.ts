/**
 * Kinetic wire protocol, version 1.  THE CONTRACT between the robot library (robot/src/com/kinetic, Java)
 * and the desktop app.  docs/protocol.md explains it in prose; this file is the source of truth for field names.
 *
 * Transport: ONE TCP port on the Robot Controller (default 5810, fallback 5812; like FRC NetworkTables 4).  The robot
 * moves to the fallback port when its port is in use, or when NextFTC's telemetry server (also 5810) is in the robot
 * code; hello.serverPort says which port it bound and why.  The app tries 5810, then 5812, unless the user typed a port.
 *   - HTTP GET  /api/...            JSON / files (see HTTP_ENDPOINTS below), CORS "*".
 *   - WebSocket /ws                 JSON text frames, one message object per frame, every object has a "t" field.
 * Robot address on the Control Hub Wi-Fi: 192.168.43.1.
 *
 * Time: every "ts" is ROBOT time in milliseconds since the Kinetic server started (monotonic, double).
 */

import { FTC_RC_DEFAULT_HOST, FTC_RC_PORTS } from './platform/ftc-rc.ts';
import { FTC_MATCH_RULES } from './program/ftc.ts';

export const PROTOCOL_VERSION = 1;
/** The robot server's port (the values live in shared/platform/ftc-rc.ts, item 12 plan P3). */
export const DEFAULT_PORT = FTC_RC_PORTS.default;
/** The port the robot tries when DEFAULT_PORT is in use, or first when it yields 5810 to NextFTC (server.json). */
export const FALLBACK_PORT = FTC_RC_PORTS.fallback;
/**
 * Why the robot server is on its port: 'configured' = the port from server.json (5810 by default); 'fallback-busy' =
 * the configured port was in use when the Robot Controller app started; 'fallback-nextftc' = NextFTC's telemetry server
 * is in the robot code and the policy is 'yield'.
 */
export type ServerPortReason = 'configured' | 'fallback-busy' | 'fallback-nextftc';
/**
 * The robot's saved port settings (server.json in the Kinetic storage folder, /sdcard/FIRST/kinetic/server.json).
 * nextFtc: 'yield' = start on fallbackPort when NextFTC is in the robot code; 'keep' = stay on port (NextFTC's server
 * then cannot start).
 */
export interface ServerConfigInfo { port: number; fallbackPort: number; nextFtc: 'yield' | 'keep' }
/** hello.serverPort: the bound port, why, and (when the robot read server.json) the saved settings. */
export interface ServerPortInfo { port: number; reason: ServerPortReason; config?: ServerConfigInfo }
/** Other dashboards and libraries the robot can find in the robot code (hello.coexist ids). */
export const COEXIST_IDS = ['ftcDashboard', 'ftcDashboardLimelight', 'panels', 'panelsLimelight', 'nextFtc',
  'nextFtcCore', 'ivy', 'nextControl', 'nextFtcV2OpMode', 'ftclib', 'solverslib', 'pedroAutoTune'] as const;
/** One hello.coexist entry: a tool found in the robot code (id from COEXIST_IDS; unknown ids are allowed). */
export interface CoexistEntry { id: string; version?: string; ports?: number[]; note?: string }
export const DEFAULT_ROBOT_HOST = FTC_RC_DEFAULT_HOST;

export const HTTP_ENDPOINTS = {
  info: '/api/info', // HelloMsg payload (without t)
  build: '/api/build', // BuildInfo JSON, 404 if the APK has no Kinetic snapshot
  sourceZip: '/api/source.zip', // zip of TeamCode/src/main (+ build.json) embedded at build time, 404 if none
  tunables: '/api/tunables', // TunablesMsg payload
  topics: '/api/topics', // {topics: TopicInfo[], values: Record<string, TopicValue>}
  /**
   * text/plain, tail (last ~512 KB, cut at a line) of the RC log: wherever RobotLog.getLogFilename points (usually
   * /sdcard/FIRST/robotControllerLog.txt).
   */
  robotLog: '/api/logs/robot',
  /**
   * text/plain, the WHOLE RC log, streamed (hello.features.logsFull).  Cap 32 MB: a larger file sends its last 32 MB
   * with the response header "X-Kinetic-Truncated: 1".  404 on an older robot (the app then falls back to robotLog).
   */
  robotLogFull: '/api/logs/robot/full',
  /**
   * JSON [{name, size, modified}] (hello.features.logsFull): only the RC log file and its siblings named
   * robotControllerLog*.txt, plus the files directly in the match-log folder (FIRST/matchlogs on a robot,
   * <storage>/FIRST/matchlogs in the simulator; omitted when unset or missing).
   */
  logsList: '/api/logs/list',
  /**
   * Prefix: '/api/logs/file/' + encodeURIComponent(name), one file from logsList, streamed.  The name must equal a listed
   * name exactly (after URL decoding); a name with '/', '\', or '..' is refused with 404.  Same 32 MB cap and header.
   */
  logFile: '/api/logs/file/',
  limelightStream: '/camera/limelight', // multipart/x-mixed-replace MJPEG proxied from the Limelight (172.29.0.1:5800)
  /**
   * Dashboard layout stored ON THE ROBOT (like Elastic's "Load layout from robot"): GET returns the JSON saved with
   * LayoutPutCmd (/sdcard/FIRST/kinetic/layout.json), else the APK asset kinetic/layout.json, else 404.
   */
  layout: '/api/layout',
  /** Auto Builder files on the robot: GET = RobotAutoList (SD card copies merged with APK assets, newer wins). */
  autos: '/api/autos',
  /**
   * One Auto Builder file, ?path=<rel> (see isValidAutoPath): GET = the file (header X-Kinetic-Source: sdcard | apk),
   * PUT = store the JSON body on the SD card (RobotAutoPutResult; atomic, max AUTO_FILE_MAX_BYTES), DELETE = remove the
   * SD card copy (RobotAutoDeleteResult).  Errors: 400 bad path or JSON, 404 missing, 411, 413, 415, 503 no storage.
   */
  autosFile: '/api/autos/file',
  /**
   * The robot's active hardware configuration (libraries after 1.9.8; read only): ActiveConfigJson.  404 when the robot
   * has no active configuration or it has no saved file (one built into the app), and "Not found: ..." on an older
   * library; 413 over 1 MB; 503 in competition mode.
   */
  activeConfig: '/api/config/active',
} as const;

/** GET HTTP_ENDPOINTS.activeConfig: the configuration's name, its file name on the robot, its time (ms), and its XML. */
export interface ActiveConfigJson { name: string; file: string; modified: number; xml: string }

// ---------------------------------------------------------------------------------------------------------------
// Topics (NetworkTables-like key/value entries)
// ---------------------------------------------------------------------------------------------------------------

/** The topic types the Kinetic robot library sends (every FTC topic is one of these). */
export type KineticTopicType = 'double' | 'boolean' | 'string' | 'double[]' | 'string[]' | 'boolean[]' | 'json';

export const KINETIC_TOPIC_TYPES: readonly KineticTopicType[] = ['double', 'boolean', 'string', 'double[]', 'string[]', 'boolean[]', 'json'];

/**
 * The other NetworkTables 4 topic types (FRC-SPEC §3.3, plan item 12 P7), for the NT4 transport and WPILOG files: int,
 * float, and their arrays; raw bytes, msgpack, and protobuf (WPILib names protobuf topics "proto:<Message>"); and WPILib
 * structs, "struct:<Name>" for one value and "struct:<Name>[]" for an array (decoded by src/lib/struct.ts).  The Kinetic
 * server never sends them.
 */
export type Nt4TopicType = 'int' | 'float' | 'int[]' | 'float[]' | 'raw' | 'msgpack' | 'protobuf' | `proto:${string}` | `struct:${string}`;

export type TopicType = KineticTopicType | Nt4TopicType;

/** true for a type the Kinetic robot library sends (KINETIC_TOPIC_TYPES). */
export function isKineticTopicType(type: string): type is KineticTopicType {
  return (KINETIC_TOPIC_TYPES as readonly string[]).includes(type);
}

/** A hint telling the dashboard which widget suits a topic best. */
export type TopicKind =
  | 'value' // plain value (default)
  | 'chooser' // writable string, meta.options = string[] (like SendableChooser)
  | 'button' // writable boolean; dashboard sets true, robot resets to false when it consumes the press
  | 'number' // writable double set from the dashboard (meta.min/max/step optional)
  | 'toggle' // writable boolean set from the dashboard
  | 'text' // writable string set from the dashboard
  /**
   * double[] = [x, y, headingRadians, tags?] (inches); meta.frame = 'pedro' | 'ftc' (see TopicInfo.meta.frame);
   * meta.robot = { w, l } = the robot footprint (in), from Kinetic.setRobotSize (or with front, rear, left, and right
   * from Kinetic.setRobotExtents; see TopicInfo.meta.robot).
   * Optional 4th element tags = number of AprilTags in view that the pose is checked against right now:
   * >= 1 -> confirmed by AprilTags ("Tag fix", the true location); 0 -> odometry only ("Odometry estimate");
   * absent -> unknown (the Field widget falls back to its tagsTopic setting).  Robot API: Kinetic.pose(name, x, y, h, tags).
   */
  | 'pose'
  | 'path' // double[] = [x0, y0, x1, y1, ...] (inches); meta.frame
  | 'field' // json FieldOverlay
  /**
   * json RoutePlan (a planned autonomous route); meta.frame.  The value may arrive as an object or a JSON string.
   * Progress: the NUMBER topic "<route topic name>Step" (route "Field/Auto" -> "Field/AutoStep", kind 'value', type
   * 'double') = index of the step the robot is doing now (0-based); -1 or absent = not running.
   * Robot API: Kinetic.route(name)...send() and Kinetic.routeStep(name, index).
   */
  | 'route'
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
    /**
     * pose/path/field/route: the frame the robot code named (Kinetic.setFieldFrame); absent = not named, and the Field
     * widget's Frame setting applies.  'pedro' = Pedro Pathing: origin in the red alliance wall / audience corner,
     * +x toward blue, +y away from the audience, 0..144 in.  'ftc' = the official FTC field frame: origin at the field
     * center, +y from the red wall toward blue, +x at right angles (right-handed), -72..72 in.  Headings: radians,
     * counter-clockwise, 0 = +x of the same frame.  pedro = (y_ftc + 72, 72 - x_ftc), h_pedro = h_ftc - pi/2 (with
     * half the field size for 72), like Pedro Pathing's FTCCoordinates.
     */
    frame?: 'pedro' | 'ftc';
    /**
     * pose/path/field/route: robot footprint (in), width side to side and length front to back (Kinetic.setRobotSize),
     * centered on the pose.  With Kinetic.setRobotExtents also front, rear, left, and right: the distances (in, each 0
     * or more) from the pose point (the point the robot turns about) to each side, with w = left + right and
     * l = front + rear.  An app that reads them draws the box off-center around the pose; an older app reads only w
     * and l and draws a centered box of the same size.
     */
    robot?: { w: number; l: number; front?: number; rear?: number; left?: number; right?: number };
    color?: string; // pose/path drawing color
    description?: string;
    /** A mechanism's Setpoint topic: what the mechanism is (MechMeta, KineticMechanism.describe and geometry). */
    mech?: MechMeta;
    [k: string]: unknown;
  };
}

/** Field overlay drawn by the Field widget (topic kind 'field', type 'json'). Units: inches, radians. */
export interface FieldOverlay {
  frame?: 'pedro' | 'ftc' | null; // default (absent or null): the topic's meta.frame, else the widget's frame
  ops: FieldOp[];
  /**
   * FTC Dashboard canvas ops mirrored by KineticAdapters.ftcDashboardPacket (INTEROP-SPEC §4.3, topic
   * "Field/<prefix or Dash>/Overlay", role 'fieldOverlay'), drawn in order after `ops`.  When it is present, `ops` may be
   * empty and `frame` defaults to 'ftc'.
   */
  canvas?: DashCanvasOp[];
}
/**
 * One FTC Dashboard canvas op (INTEROP-SPEC §4.3), keyed by `type` with FTC Dashboard's JSON field names.  Units are
 * FTC Dashboard's: inches and radians.  State ops (stroke, fill, strokeWidth, alpha, translate, rotation, scale) change
 * how the ops after them draw.  Points are number arrays.  A `stroke` boolean on a shape means outline (true) or fill
 * (false).  `usePageFrame` true = page (screen) coordinates instead of field coordinates.
 */
export type DashCanvasOp =
  | { type: 'circle'; x: number; y: number; radius: number; stroke: boolean }
  | { type: 'polygon'; xPoints: number[]; yPoints: number[]; stroke: boolean }
  | { type: 'polyline'; xPoints: number[]; yPoints: number[] }
  | { type: 'stroke'; color: string }
  | { type: 'fill'; color: string }
  | { type: 'strokeWidth'; width: number }
  | { type: 'alpha'; alpha: number }
  | { type: 'translate'; x: number; y: number }
  | { type: 'rotation'; rotation: number }
  | { type: 'scale'; scaleX: number; scaleY: number }
  | { type: 'text'; text: string; x: number; y: number; font: string; theta: number; stroke: boolean; usePageFrame: boolean }
  | {
      type: 'image'; path: string; x: number; y: number; width: number; height: number; theta: number; pivotX: number;
      pivotY: number; usePageFrame: boolean;
    }
  | {
      type: 'grid'; x: number; y: number; width: number; height: number; numTicksX: number; numTicksY: number; theta: number;
      pivotX: number; pivotY: number; usePageFrame: boolean;
    }
  | {
      type: 'spline'; ax: number; bx: number; cx: number; dx: number; ex: number; fx: number; ay: number; by: number;
      cy: number; dy: number; ey: number; fy: number;
    };
export type FieldOp =
  | { op: 'circle'; x: number; y: number; r: number; color?: string; fill?: string; width?: number }
  | { op: 'line'; pts: number[]; color?: string; width?: number; dash?: boolean } // polyline [x0,y0,x1,y1,...]
  | { op: 'poly'; pts: number[]; color?: string; fill?: string; width?: number } // closed polygon
  | { op: 'rect'; x: number; y: number; w: number; h: number; color?: string; fill?: string; width?: number } // x,y = min corner
  | { op: 'text'; x: number; y: number; text: string; color?: string; size?: number }
  | { op: 'robot'; x: number; y: number; h: number; w?: number; l?: number; color?: string }; // h = heading rad

/** A planned autonomous route (topic kind 'route', type 'json'), drawn by the Field widget. Inches, radians. */
export interface RoutePlan {
  name?: string;                 // title, e.g. "Shoot and park"
  id?: string;                   // machine id, e.g. "shoot_and_park"
  frame?: 'pedro' | 'ftc' | null; // default (absent or null): the topic's meta.frame, else the widget's frame
  alliance?: 'red' | 'blue';     // path ink defaults to the alliance color
  color?: string;                // path ink override
  robot?: { w: number; l: number }; // footprint (in) of the route's shapes; also the field's robot size when nothing closer sets one
  totalSec?: number;             // planned duration
  steps: RouteStep[];
}
export type RouteStepKind = 'start' | 'drive' | 'intake' | 'score' | 'wait' | 'park' | 'end' | 'marker';
/**
 * One step of a RoutePlan.  Which fields each kind sets (Kinetic's RoutePlan builder):
 *   start / park / end: pose.  drive: path (+ label).  intake / score: pose (stance), target, count (+ label).
 *   wait: pose, seconds.  marker: pose = [x, y, 0] (heading unused) + label.
 * Any step may add t0/t1, nominal, error, and note.  Without an 'end' step the route ends at the last pose of the last step.
 */
export interface RouteStep {
  kind: RouteStepKind;
  label?: string;                // short text for the badge tooltip / list: "Intake FLOWER 2 (+3)", "Shoot 3 at UP cell"
  pose?: [number, number, number]; // robot pose during the step (start, intake stance, score stance, wait spot, park, end)
  path?: number[];               // drive (and implicit approach moves): sampled polyline [x0, y0, x1, y1, ...]
  target?: [number, number];     // intake: what is picked up; score: the aim point
  count?: number;                // game pieces taken (intake) or launched (score)
  seconds?: number;              // wait: how long
  t0?: number;                   // planned start, s from the start of autonomous
  t1?: number;                   // planned end
  nominal?: boolean;             // pose is approximate (decided at run time), drawn dashed
  error?: boolean;               // the robot code's own checker flagged this step
  note?: string;
}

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
  /**
   * The robot's stream caps for a camera it serves itself (Kinetic.cameraStream, VISION-TOOLS-SPEC §3.5): frames per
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
  /** An Autonomous: the TeleOp it preselects when it ends (the SDK's OpMode metadata).  Absent = none (INTEROP-SPEC §4.6). */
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

export type ServerMsg =
  | HelloMsg | TopicsMsg | AnnounceMsg | UnannounceMsg | ValuesMsg | OpModesMsg | OpModeStateMsg | TelemetryMsg | LogMsg
  | TunablesMsg | TunableMsg | DevicesMsg | GamepadStatusMsg | ResultMsg | PongMsg | CompetitionMsg
  | TestProgressMsg | TestResultMsg | TestSamplesMsg;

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
 * the Robot Check) is refused until DIAGNOSTICS T24 adds it.
 * Checks and servo setup (MECHANISM-TOOLS-SPEC §4.8; limits in DEVICE_TESTER_CHECKS):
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
 * Settings snapshot (MECHANISM-TOOLS-SPEC T25): 'snapshot' (a motor, servo, or continuous servo; the value is ignored)
 * reads the device's settings and publishes testerSnapshotTopic(name) once; it drives nothing.
 */
export interface HwSetCmd {
  t: 'hwSet';
  name: string;
  prop:
    | 'power' | 'position' | 'velocity' | 'stop' | 'currentLimit' | 'clearFault' | 'watch'
    | 'signCheck' | 'pairNudge' | 'servoMin' | 'servoMax' | 'pwmLow' | 'pwmHigh' | 'pwmEnable' | 'snapshot';
  value?: number;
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

/** Name of the built-in Device Tester OpMode registered by the robot library (KineticCore.DEVICE_TESTER_OPMODE). */
export const DEVICE_TESTER_OPMODE = 'Kinetic Device Tester';

/**
 * Device Tester check limits (KineticDeviceTester's constants; a parity test keeps them equal).  Sign check: power range,
 * run time, the encoder ticks that count as motion, and the mean current that, with no motion and the current checks on,
 * reads as a jam.  Pair nudge: power range (either sign), run time, and the divergence that stops it (the larger of
 * divergeTicks and divergeFraction of the larger move).  Servo PWM range limits and the SDK default, in µs.
 */
export const DEVICE_TESTER_CHECKS = {
  signMinPower: 0.15,
  signMaxPower: 0.25,
  signMs: 300,
  minTicks: 5,
  stallAmps: 1.0,
  pairMinPower: 0.05,
  pairMaxPower: 0.4,
  pairMs: 300,
  divergeTicks: 20,
  divergeFraction: 0.05,
  pwmMinUs: 500,
  pwmMaxUs: 2500,
  pwmDefaultLowUs: 600,
  pwmDefaultHighUs: 2400,
} as const;

/** The texts of testerTopic(motor, 'SignCheck'); empty while a check runs or when it was interrupted. */
export const SIGN_CHECK_RESULTS = ['ok', 'reversed', 'no encoder change', 'current with no motion'] as const;
export type SignCheckResult = (typeof SIGN_CHECK_RESULTS)[number];

/** The pair nudge's result topic: '<status>: <sentence>', empty while it runs or when it was interrupted. */
export const TESTER_PAIR_RESULT_TOPIC = 'Tester/Pair/Result';
/** ok = moved together; diverged; opposite = the encoders counted in opposite directions; no encoder change. */
export const PAIR_NUDGE_STATUSES = ['ok', 'diverged', 'opposite', 'no encoder change'] as const;
export type PairNudgeStatus = (typeof PAIR_NUDGE_STATUSES)[number];

/** The hwSet name of a pair nudge: both motor names joined by a line break, which an RC configuration name cannot contain. */
export function pairNudgeName(a: string, b: string): string {
  return `${a}\n${b}`;
}

/** The status of a TESTER_PAIR_RESULT_TOPIC text, or null when it is empty or not one of PAIR_NUDGE_STATUSES. */
export function pairNudgeStatus(text: string | null | undefined): PairNudgeStatus | null {
  if (!text) return null;
  const i = text.indexOf(': ');
  const head = i < 0 ? text : text.slice(0, i);
  return (PAIR_NUDGE_STATUSES as readonly string[]).includes(head) ? (head as PairNudgeStatus) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Auto Builder (PathPlanner-style autos).  Files: kinetic.project.json, paths/<name>.kpath, autos/<name>.kauto under
// TeamCode/src/main/assets/kinetic (APK) or /sdcard/FIRST/kinetic/autos (hot reload).  Units: inches, degrees, seconds.
// Mirrored by the Java classes in com.kinetic.auto (docs/auto-builder.md explains the files for users); field names
// here are the contract.
// ---------------------------------------------------------------------------------------------------------------

export const AUTO_FILE_VERSION = 1;
/** Largest Auto Builder file accepted by the robot and the desktop app (bytes, UTF-8). */
export const AUTO_FILE_MAX_BYTES = 1048576;
export const AUTO_PROJECT_FILE = 'kinetic.project.json';

export type AutoFrame = 'pedro' | 'ftc';
export type AllianceColor = 'red' | 'blue';
/** How the other alliance's version of every path is made (per season). */
export type AllianceFlip = 'none' | 'mirrorX' | 'mirrorY' | 'rotate180';
export type AllianceScope = 'both' | 'red' | 'blue';
export type DrivetrainType = 'mecanum' | 'xdrive' | 'swerve' | 'tank';
export type CollisionMode = 'warn' | 'refuse';

/** A field point in the file's frame (inches). */
export interface KPoint { x: number; y: number }
export interface KPose { x: number; y: number; rotationDeg: number }

export interface KConstraints {
  maxVelIn: number; // in/s, > 0
  maxAccIn: number; // in/s², > 0
  maxDecIn: number | null; // in/s²; null = maxAccIn
  maxAngVelDeg: number; // deg/s, > 0
  maxAngAccDeg: number; // deg/s², > 0
  maxCentripetalIn: number | null; // in/s²; null = maxAccIn
  unlimited: boolean; // true = only the robot's physical limits apply
}

export interface KWaypoint {
  anchor: KPoint;
  prevControl: KPoint | null; // null on the first waypoint; elsewhere null = same as the anchor
  nextControl: KPoint | null; // null on the last waypoint
  linkedName?: string; // shared position (KProject.linkedWaypoints)
  locked?: boolean;
}
/** t = waypoint-relative position: 1.5 = halfway between waypoint 1 and waypoint 2. */
export interface KRotationTarget { t: number; rotationDeg: number }
export interface KEventMarker {
  name: string;
  t: number;
  endT?: number | null; // zoned marker: the command is interrupted at endT
  command: KCommandNode | null; // null = run the named command called `name`
}
export interface KConstraintZone { name: string; minT: number; maxT: number; constraints: KConstraints }
export interface KPointTowardsZone {
  name: string;
  minT: number;
  maxT: number;
  x: number; // aim point (file frame)
  y: number;
  offsetDeg: number;
  mechanism?: string | null; // KMechanism.name to aim instead of the robot front
}
export interface KMotionState { velocityIn: number; rotationDeg: number }

/** <name>.kpath */
export interface KPath {
  version: 1;
  name: string;
  folder?: string | null;
  frame: AutoFrame;
  waypoints: KWaypoint[];
  rotationTargets: KRotationTarget[];
  eventMarkers: KEventMarker[];
  constraintZones: KConstraintZone[];
  pointTowardsZones: KPointTowardsZone[];
  globalConstraints: KConstraints;
  useDefaultConstraints: boolean;
  idealStartingState: KMotionState;
  goalEndState: KMotionState;
  reversed: boolean; // non-holonomic only
  holonomic?: boolean | null; // absent/null = KProject.holonomic
}

export type KGroupType = 'sequential' | 'parallel' | 'race' | 'deadline';
export type KCommandNode =
  | { type: KGroupType; children: KCommandNode[] } // deadline: the first child is the deadline
  | { type: 'path'; path: string }
  | { type: 'named'; name: string }
  | { type: 'wait'; seconds: number }
  // plan a path at run time from where the robot is to KProject.linkedWaypoints[waypoint] facing rotationDeg (project
  // frame, the drawn alliance; flipped like the paths), around the AUTO no-go areas, and follow it
  | { type: 'pathfind'; waypoint: string; rotationDeg: number };

/** <name>.kauto */
export interface KAuto {
  version: 1;
  name: string;
  folder?: string | null;
  startingPose: KPose | null; // null = the first path's start
  resetPose?: boolean; // default true
  command: KCommandNode; // root, type 'sequential'
}

/**
 * A named point on the robot (from the frame center; x forward, y left), e.g. intake, shooter, camera.  kinetic = the
 * mechanism tools' object (MECHANISM-TOOLS-SPEC §3.8): opaque to the Auto Builder, kept as is on every save.
 */
export interface KMechanism { name: string; xIn: number; yIn: number; headingDeg: number; kinetic?: unknown }
export interface KRobotConfig {
  widthIn: number; // frame, side to side
  lengthIn: number; // frame, front to back
  bumperIn: number; // added on every side (0 = the perimeter is the frame)
  drivetrain: DrivetrainType;
  trackWidthIn: number;
  wheelbaseIn: number;
  wheelDiameterIn: number;
  maxWheelSpeedIn: number; // in/s at the wheel surface: the physical speed cap
  motor?: { rpm: number; gearRatio: number } | null; // gearRatio = motor turns per wheel turn
  massLb: number;
  moiLbIn2?: number | null;
  trackingOffset: { xIn: number; yIn: number }; // the pose point (odometry center) from the frame center
  mechanisms: KMechanism[];
  strafeMultiplier?: number; // KineticMecanum strafe correction; absent = 1 (not written)
  /** Where each numeric robot value came from, keyed by its field name (e.g. {"maxWheelSpeedIn": "measured"}). */
  provenance?: Record<string, Provenance>;
  /**
   * Game pieces the robot starts with, overriding the season pack's preload count (drills that start with fewer).
   * TypeScript only: the robot never reads it (PRACTICE-MATCH-SPEC §4.11).
   */
  preload?: number;
  /** The R105 expansion data (PRACTICE-MATCH-SPEC §4.14).  TypeScript only: the robot never reads it. */
  envelope?: KRobotEnvelope;
}
/**
 * robot.envelope in kinetic.project.json (PRACTICE-MATCH-SPEC §4.14): which frame side is the long (24 in) axis, the
 * robot height, and the extensions that reach past the frame.
 */
export interface KRobotEnvelope {
  longAxis: 'length' | 'width';
  heightIn: number;
  extensions: KEnvelopeExtension[];
}
/**
 * One extension of KRobotEnvelope.  When `mechanism` names a robot.mechanisms[] entry, its reach comes from that entry's
 * `kinetic` config (MECHANISM-TOOLS-SPEC §3.8: the calibrated travel and limits.max, in its units), mapped to inches by
 * `inPerUnit` and `baseIn`; `mechanicalMaxIn` and `softwareMaxIn` are typed only for an extension with no mechanism.
 */
export interface KEnvelopeExtension {
  name: string;
  side: 'front' | 'back' | 'left' | 'right' | 'up';
  mechanism?: string;
  mechanicalMaxIn?: number;
  softwareMaxIn?: number;
  inPerUnit?: number;
  baseIn?: number;
}
export interface KPid { kP: number; kI: number; kD: number }
export interface KControllerGains {
  translation: KPid; // (in/s) per in
  rotation: KPid; // (rad/s) per rad
  /**
   * KineticMecanum: units 'power' (default; absent = power, not written): power per in/s, per in/s², static power.
   * 'volts': volts per in/s, per in/s², static volts (power = volts / battery volts).
   */
  feedforward: { kV: number; kA: number; kStatic: number; units?: 'power' | 'volts' };
}
export type KKeepOutShape =
  | { type: 'rect'; cx: number; cy: number; w: number; h: number; rotationDeg: number }
  | { type: 'circle'; cx: number; cy: number; r: number }
  | { type: 'polygon'; points: KPoint[] };
/** A no-go area in REAL field coordinates (project frame); never alliance-flipped. */
export interface KKeepOut {
  id: string;
  name: string;
  shape: KKeepOutShape;
  marginIn: number;
  alliance: AllianceScope; // robots of which alliance must avoid it
  autoOnly: boolean;
  enabled: boolean;
  source?: string | null; // 'preset:<presetId>:<structureId>'
  mirrorOf?: string | null; // id of the keep-out this one mirrors for the other alliance
}
export interface KNamedCommandInfo {
  previewSeconds?: number;
  description?: string;
  /** Game pieces the command takes in and puts out (PRACTICE-MATCH-SPEC §4.11).  TypeScript only. */
  pieces?: KNamedCommandPieces;
  /** The season pack achievement the command scores (PRACTICE-MATCH-SPEC §4.11).  TypeScript only. */
  scores?: KNamedCommandScores;
  /** The mechanism goal the command drives to (MECHANISM-TOOLS-SPEC §3.8 and §4.11).  TypeScript only. */
  mechanismGoal?: KMechanismGoal;
}
/** namedCommands.<name>.pieces: `in` = pieces taken in ('fill' = up to the possession max), `out` = pieces put out. */
export interface KNamedCommandPieces {
  in?: number | 'fill';
  out?: number;
  element?: string; // a season pack element id
}
/** namedCommands.<name>.scores: a season pack achievement id, and optionally which target (for example a goal). */
export interface KNamedCommandScores {
  achievement: string;
  target?: string;
}
/**
 * namedCommands.<name>.mechanismGoal (MECHANISM-TOOLS-SPEC §3.8's goal entry, keyed by the command): the mechanism (a
 * robot.mechanisms[] name), its goal (a preset by name, or a position or velocity value in `units`), and whether the
 * auto waits at the goal before the next command.
 */
export interface KMechanismGoal {
  mechanism: string;
  goal: { kind: 'preset' | 'position' | 'velocity'; preset?: string; value?: number; units?: string };
  waitAtGoal: boolean;
}

/** kinetic.project.json */
export interface KProject {
  version: 1;
  frame: AutoFrame;
  fieldPreset: string;
  fieldSizeIn: number;
  fieldTiles: number;
  robot: KRobotConfig;
  holonomic: boolean;
  defaultConstraints: KConstraints;
  batteryScale: number; // 0.5..1, scales the physical caps
  allianceFlip: AllianceFlip;
  defaultAlliance: AllianceColor; // the alliance the files are drawn for
  controller: KControllerGains;
  linkedWaypoints: Record<string, KPoint>;
  keepOut: KKeepOut[];
  wallMarginIn: number;
  collisionMode: CollisionMode;
  namedCommands?: Record<string, KNamedCommandInfo>;
}

// ---- robot endpoints (HTTP_ENDPOINTS.autos / autosFile)

export type AutoFileSource = 'sdcard' | 'apk';
export interface RobotAutoFile {
  path: string; // e.g. "paths/Left 1.kpath"
  size: number;
  mtime: number; // ms since the epoch (APK copies: the APK time, or 0)
  hash: string; // autoFileHash of the effective copy
  source: AutoFileSource; // which copy the runtime uses (newer wins)
  sdcard: boolean; // an SD card copy exists
  apk: boolean; // an APK copy exists
}
export interface RobotAutoList {
  root: string | null; // absolute SD card folder, null when the robot has no storage folder
  apkTime: number | null;
  version: number; // increases on every write or delete
  files: RobotAutoFile[];
}
export interface RobotAutoPutResult { ok: true; path: string; size: number; mtime: number; hash: string }
export interface RobotAutoDeleteResult { ok: true; path: string; deleted: boolean; apkCopy: boolean }

/** Topics published by the robot's KineticAuto runner. */
export const AUTO_TOPICS = {
  route: 'Field/Auto', // RoutePlan of the loaded auto
  routeStep: 'Field/AutoStep',
  target: 'Field/Target', // pose the follower is aiming for now
  pose: 'Field/AutoPose', // the drivetrain pose the runner reads
  trajectory: 'Field/AutoTrajectory', // path: the current path's trajectory
  status: 'Kinetic/Auto/Status', // 'idle' | 'ready' | 'running' | 'finished' | 'error'
  name: 'Kinetic/Auto/Name',
  path: 'Kinetic/Auto/Path',
  time: 'Kinetic/Auto/Time',
  errorX: 'Kinetic/Auto/Error/X',
  errorY: 'Kinetic/Auto/Error/Y',
  errorRotation: 'Kinetic/Auto/Error/Rotation',
  errorDistance: 'Kinetic/Auto/Error/Distance',
  commands: 'Kinetic/Auto/Commands', // string[] registered named commands
  autos: 'Kinetic/Auto/Autos', // string[] autos found on the robot
  warnings: 'Kinetic/Auto/Warnings', // string[]
  chooser: 'Auto/Routine',
  alliance: 'Auto/Alliance',
  controllerPrefix: 'Auto/Controller/',
} as const;
export type AutoRunStatus = 'idle' | 'ready' | 'running' | 'finished' | 'error';

/**
 * string[] parallel to AUTO_TOPICS.commands (same order): the library each named command comes from, so the app can
 * badge commands registered from other libraries (INTEROP-SPEC §4.8).  Absent = every command is Kinetic's.
 */
export const AUTO_COMMAND_SOURCES_TOPIC = 'Kinetic/Auto/CommandSources';
/** A value of AUTO_COMMAND_SOURCES_TOPIC.  The app shows a value it does not know as is. */
export type AutoCommandSource = 'kinetic' | 'ftclib' | 'solverslib' | 'ivy' | 'nextftc1';

/** File name part of an Auto Builder file (no extension). */
export const AUTO_NAME_PATTERN = '[A-Za-z0-9](?:[A-Za-z0-9 _.-]{0,62}[A-Za-z0-9_-])?';
const AUTO_PATH_RE = new RegExp(`^(?:paths/(${AUTO_NAME_PATTERN})\\.kpath|autos/(${AUTO_NAME_PATTERN})\\.kauto|kinetic\\.project\\.json)$`);
const WIN_DEVICE_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** True for "kinetic.project.json", "paths/<name>.kpath", and "autos/<name>.kauto" with a safe name. */
export function isValidAutoPath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.length > 200) return false;
  const m = AUTO_PATH_RE.exec(rel);
  if (!m) return false;
  const name = m[1] ?? m[2];
  if (name === undefined) return true; // kinetic.project.json
  return !name.includes('..') && !WIN_DEVICE_RE.test(name);
}

/** FNV-1a 32-bit hash of the UTF-8 bytes, 8 lowercase hex digits (Java: AutoFiles.hash). */
export function autoFileHash(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------------------------
// Topic roles (meta.role) and competition mode.  The com.kinetic public API for every team (KineticTopic, KineticVision,
// KineticMechanism, KineticOdometry, KineticDrive, KineticPidf, Kinetic.status/battery) keeps the topic NAMES the team
// chooses and adds meta.role (plus meta.group, meta.units, ...) so the app finds data by ROLE instead of by one team's
// names.  App rule: look a topic up by role first (within a group when the widget has one), then fall back to the
// names in ROLE_FALLBACK_NAMES.  docs/protocol.md and docs/robot-api.md explain it in prose.
// ---------------------------------------------------------------------------------------------------------------

/** Every role the robot library sets.  The app must ignore a role it does not know (a newer robot library). */
export const TOPIC_ROLES = [
  // mechanism (Kinetic.mechanism, Kinetic.motor, Kinetic.pidf); 'appliedVolts' = the volts the controller applies,
  // 'goal' = the final target of a profiled move, 'mechanismView' = a Mechanism2d-style view (Phase 2)
  'setpoint', 'measured', 'output', 'atTarget', 'error', 'position', 'velocity', 'current', 'gain',
  'appliedVolts', 'goal', 'mechanismView',
  // drive (Kinetic.drive) and odometry (Kinetic.odometry); 'robotSize' = the footprint without a pose,
  // [w, l, front, rear, left, right] in inches (Kinetic/RobotSize, from Kinetic.setRobotSize and setRobotExtents)
  'wheelPower', 'wheelVelocity', 'chassisSpeeds', 'chassisCommand', 'heading', 'poseSource', 'robotSize',
  // vision (Kinetic.vision); 'visionPose' is a kind 'pose' topic
  'visionValid', 'tx', 'ty', 'ta', 'tagIds', 'tagCount', 'tagId', 'targetRange', 'bearing', 'tagYaw', 'latencyMs', 'fps',
  'visionStatus', 'visionPose',
  // vision details and pose fusion (VISION-TOOLS-SPEC §3.1): 'visionStdDevs' = [x, y, heading] trust; 'visionCaptureAge'
  // = total frame age at publish, ms; 'pipelineIndex'; 'visionPoseAlt' = the camera pose the robot code did not pick
  // (kind 'pose'); 'fusedPose' = an odometry and vision estimate (kind 'pose'); 'visionDecision' = 'accepted' or a
  // rejection reason
  'visionStdDevs', 'visionCaptureAge', 'pipelineIndex', 'visionPoseAlt', 'fusedPose', 'visionDecision',
  // a camera that moves on the robot (ROBOT3D-SPEC §2, a turret camera): 'cameraPose' = the camera's pose relative to
  // the robot, in the robot frame (the robot3d.ts POI axes: origin at the tracking point, +X forward, +Y left, +Z up
  // from the floor), not a field pose; the app adds the robot pose to place the camera on the field for the 3D Field
  // Fixed Camera view and the camera check.  Its array layout and units are not fixed yet.
  'cameraPose',
  // path following, field drawings, and commands (INTEROP-SPEC §4.3, §4.4, §4.7): 'targetPose' = the pose a follower
  // drives to (kind 'pose'); 'poseError' = [x, y, heading] target relative to the robot; 'fieldOverlay' = a FieldOverlay
  // with canvas ops; 'commandsRunning' = string[]; 'commandEvent' = the latest event text ("start <Name>")
  'targetPose', 'poseError', 'fieldOverlay', 'commandsRunning', 'commandEvent',
  // power and status (Kinetic.battery, Kinetic.status); 'loopTime' = one OpMode loop, ms; 'hubWarnings' = the SDK's hub
  // warnings (string[])
  'batteryVolts', 'status', 'statusLevel', 'loopTime', 'hubWarnings',
  // game pieces: true while the robot holds one (a touch, distance, color, or beam-break sensor)
  'gamePiece',
  // game counts (PRACTICE-MATCH-SPEC §3), scored by the app with the season pack: 'heldCount' = pieces held now (meta
  // element); 'launchCount' and 'scoreCount' never go down during an OpMode (a decrease is ignored); 'scoreCount' needs
  // meta achievement (a pack achievement id) and may carry meta alliance
  'heldCount', 'launchCount', 'scoreCount',
  // gamepad monitor and Kinetic.controls
  'gamepad', 'gamepadType', 'controlMap',
  // match and driving: 'matchAlliance' = the match-wide alliance ('red', 'blue', or '' while unknown; Match/Alliance,
  // written by the app while no OpMode runs); 'driveMode' = the drive mode the robot uses ('field' or 'robot';
  // Drive/Mode, meta request = the topic the app writes to ask for a mode, meta reset = the Reset heading button)
  'matchAlliance', 'driveMode',
] as const;
export type TopicRole = (typeof TOPIC_ROLES)[number];

export function isTopicRole(s: unknown): s is TopicRole {
  return typeof s === 'string' && (TOPIC_ROLES as readonly string[]).includes(s);
}

/** Which wheel a wheelPower / wheelVelocity topic is (meta.wheel). l / r = a two-sided (tank) drive. */
export type WheelId = 'fl' | 'fr' | 'bl' | 'br' | 'l' | 'r';
/**
 * Which gain a 'gain' topic is (meta.gain): kP, kI, kD, kF from Kinetic.pidf; kS, kV, kA, kG from Kinetic.gains
 * (static, velocity, acceleration, gravity feedforward); kCos = the display name of kG for an arm (cosine gravity).
 */
export type GainId = 'kP' | 'kI' | 'kD' | 'kF' | 'kS' | 'kV' | 'kA' | 'kG' | 'kCos';
/** Mechanism kinds in meta.mech.type (lowercase, as in kinetic.project.json). */
export type MechType = 'lift' | 'arm' | 'turret' | 'flywheel' | 'roller' | 'servo';
/**
 * meta.mech on a mechanism's Setpoint topic (KineticMechanism.describe and geometry): what the mechanism is, its units
 * and soft limits, and for drawing: len = arm or slide length (in), px, py = pivot from the frame center (in).
 * The app ignores a type it does not know.  (A mechanismView topic, meta.kind "mechanism2d", carries a different
 * meta.mech shape: MechanismViewMeta.)
 */
export interface MechMeta {
  type: MechType | (string & {});
  units: string;
  min: number;
  max: number;
  len?: number;
  px?: number;
  py?: number;
  /**
   * Wrist on an arm (MECHANISM-TOOLS-SPEC T25; item 11 S46): the name of the arm mechanism this one is mounted on; its
   * gravity term then adds the parent's angle each loop (KineticGains.gravityAngleOffset).
   */
  mountedOn?: string;
  /** A servo with analog position feedback wired (item 11 S46): treated like a turret for checks. */
  feedback?: 'analog';
}
/**
 * meta.mech of a 'mechanismView' topic, whose meta.kind is "mechanism2d" (KineticMechanismView, MECHANISM-TOOLS-SPEC
 * §3.5): the structure, sent once.  w, h = the canvas size in `units`, origin bottom left.  The per-loop state is the
 * double[] topic "<name>/State": [len, ang, targetLen, targetAng] per ligament node, in nodes order, NaN = not set.
 */
export interface MechanismViewMeta {
  w: number;
  h: number;
  units: string;
  nodes: MechanismViewNode[];
}
/**
 * One node of MechanismViewMeta, Mechanism2d style.  root: placed at (x, y) on the canvas, parent null.  ligament: len
 * (canvas units) and ang (degrees counterclockwise relative to the parent).  wheel: len = its radius.  color "#RRGGBB",
 * weight = line width in px.
 */
export interface MechanismViewNode {
  name: string;
  parent: string | null;
  len: number;
  ang: number;
  color?: string;
  weight?: number;
  type: 'root' | 'ligament' | 'wheel';
  x?: number;
  y?: number;
}
/** chassisSpeeds / chassisCommand: the frame of vx and vy (meta.relative). */
export type SpeedFrame = 'field' | 'robot';
export type StatusLevel = 'ok' | 'info' | 'warn' | 'error';

/**
 * The role-related meta keys (all optional; they live in TopicInfo.meta next to units/min/max/step/frame/robot).
 *   role: what the value means.  group: which instance it belongs to (the camera, mechanism, drive, or odometry name,
 *   e.g. "Limelight", "Shooter"); widgets with a prefix or instance setting match it case-insensitively.
 *   wheel / gain / relative: see WheelId, GainId, SpeedFrame.  label: short display name.  description: one sentence.
 */
export interface TopicRoleMeta {
  role?: string;
  group?: string;
  units?: string;
  label?: string;
  description?: string;
  min?: number;
  max?: number;
  step?: number;
  wheel?: WheelId;
  gain?: GainId;
  relative?: SpeedFrame;
  mech?: MechMeta;
  /**
   * A season pack achievement id: required on a 'scoreCount' topic; on a plain number topic with no role it marks a
   * gauge (a count right now whose last value fills that achievement's at-rest count in the practice Review step).
   */
  achievement?: string;
  /** A season pack element id on a 'heldCount' or 'launchCount' topic. */
  element?: string;
  /** Which alliance a 'scoreCount' counts for (absent = the team's own). */
  alliance?: 'red' | 'blue';
}

/** The role meta of a topic (an empty object when it has none). */
export function roleMetaOf(t: TopicInfo | undefined): TopicRoleMeta {
  return (t?.meta ?? {}) as TopicRoleMeta;
}

/** Names published before roles existed (older robot code and the simulator): the app's fallback when no topic has the role. */
export const ROLE_FALLBACK_NAMES: Partial<Record<TopicRole, readonly string[]>> = {
  setpoint: ['Shooter/TargetTps'],
  measured: ['Shooter/VelocityTps'],
  atTarget: ['Shooter/AtSpeed'],
  targetRange: ['Shooter/RangeIn', 'Limelight/rangeIn'],
  visionValid: ['Limelight/valid'],
  tx: ['Limelight/tx'],
  ty: ['Limelight/ty'],
  ta: ['Limelight/ta'],
  tagIds: ['Limelight/tags'],
  tagCount: ['Limelight/tagCount'],
  tagId: ['Limelight/tagId'],
  fps: ['Limelight/fps'],
  latencyMs: ['Limelight/ageMs'],
  visionStatus: ['Limelight/status'],
  visionPose: ['Field/Vision'],
  heading: ['Drive/HeadingDeg'],
  batteryVolts: ['Robot/Battery'],
  loopTime: ['Robot/LoopMs'],
  status: ['Robot/Status'],
  statusLevel: ['Robot/StatusLevel'],
  launchCount: ['Shooter/Shots'],
  fusedPose: ['Field/Fused'],
  robotSize: ['Kinetic/RobotSize'],
};

/**
 * The robot's footprint on its own (role 'robotSize'): [w, l, front, rear, left, right] in inches, from
 * Kinetic.setRobotSize (equal halves) or Kinetic.setRobotExtents, so the app knows the size before any pose arrives.
 * A pose topic's meta.robot wins over it.
 */
export const ROBOT_SIZE_TOPIC = 'Kinetic/RobotSize';

/**
 * A role parameter: one of TOPIC_ROLES, or any other string (a role this app version does not list yet, or a team's own
 * role string).  Roles are compared as strings.
 */
export type RoleName = TopicRole | (string & {});

function sameRoleGroup(a: string | undefined, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

/**
 * Names of the topics with this role, best first: within `group` when given (case-insensitive match of meta.group);
 * read-only topics before writable ones (except for 'gain', which is writable by design), then shorter names, then A-Z.
 */
export function topicsByRole(topics: Record<string, TopicInfo>, role: RoleName, group?: string): string[] {
  const out: TopicInfo[] = [];
  for (const name in topics) {
    const t = topics[name];
    const m = roleMetaOf(t);
    if (m.role !== role) continue;
    if (group !== undefined && group !== '' && !sameRoleGroup(m.group, group)) continue;
    out.push(t);
  }
  const wantWritable = role === 'gain';
  out.sort((a, b) => {
    const wa = a.writable === wantWritable ? 0 : 1;
    const wb = b.writable === wantWritable ? 0 : 1;
    if (wa !== wb) return wa - wb;
    if (a.name.length !== b.name.length) return a.name.length - b.name.length;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return out.map((t) => t.name);
}

/** The best topic with this role (see topicsByRole), or undefined. */
export function findTopicByRole(topics: Record<string, TopicInfo>, role: RoleName, group?: string): string | undefined {
  return topicsByRole(topics, role, group)[0];
}

/**
 * The topic a widget should read for a role: by role (within `group` when given), else the first ROLE_FALLBACK_NAMES
 * entry the robot publishes, else undefined.  A topic name the user typed in a widget's settings always wins over this.
 */
export function resolveRoleTopic(topics: Record<string, TopicInfo>, role: RoleName, group?: string): string | undefined {
  const byRole = findTopicByRole(topics, role, group);
  if (byRole) return byRole;
  const fallbacks = ROLE_FALLBACK_NAMES as Record<string, readonly string[] | undefined>;
  for (const n of fallbacks[role] ?? []) if (topics[n]) return n;
  return undefined;
}

/** The distinct meta.group values of the topics with any of these roles (e.g. every camera name for the vision card). */
export function roleGroups(topics: Record<string, TopicInfo>, roles: readonly RoleName[]): string[] {
  const seen = new Map<string, string>();
  for (const name in topics) {
    const m = roleMetaOf(topics[name]);
    if (typeof m.role !== 'string' || !(roles as readonly string[]).includes(m.role) || typeof m.group !== 'string') continue;
    const key = m.group.toLowerCase();
    if (!seen.has(key)) seen.set(key, m.group);
  }
  return [...seen.values()].sort();
}

// ---- @KineticTunable metadata (additive fields of TunableField, TunableGroup, TunablesMsg, and /api/tunables)

/** Tuning manifest version carried in TunablesManifestExtras.protocol. */
export const TUNING_PROTOCOL = 'kinetic-tuning/1';

/** Present on a TunableField when its Java field has @KineticTunable (else absent). */
export interface TunableFieldMeta {
  label?: string;
  units?: string; // plain words or a short symbol, shown verbatim ("in", "ticks/s", "volts per rotation/sec")
  /** Range the ROBOT enforces: a tune or a saved value outside it is refused with a readable error. */
  min?: number;
  max?: number;
  step?: number; // 0 or absent = the app decides
  description?: string;
  role?: string; // a TopicRole (e.g. 'gain', 'setpoint') so tuner widgets can find the field
  /** true = @KineticTunable is present and its range is valid; false or absent = undocumented (no confident slider). */
  declared?: boolean;
  /** false = the robot refuses a change while an OpMode is RUNNING (a gear ratio, a limit, a zero).  Default true. */
  whileRunning?: boolean;
  /**
   * Where the field was found: Kinetic's own registration, an FTC Dashboard @Config class, or a Panels @Configurable
   * class (INTEROP-SPEC §4.5, §4.6).  Absent = 'kinetic'.
   */
  source?: 'kinetic' | 'ftcDashboard' | 'panels';
}
/** Present on a TunableGroup when its class has @KineticTunable. */
export interface TunableGroupMeta {
  label?: string;
  description?: string;
}
/** Extra top-level fields of TunablesMsg and of the /api/tunables payload. */
export interface TunablesManifestExtras {
  protocol?: string; // TUNING_PROTOCOL
  /** Fields whose current value differs from the value compiled into the code. */
  overrides?: number;
  /**
   * Paste-ready text: one line per field whose value differs from the code, "<id> = <value>   (code <default>[, saved])".
   * The way a tuned value becomes permanent: a person types it into the named constant and redeploys.
   */
  snapshot?: string;
}

// ---- live-tuning lock (Kinetic.liveTuning(false))

/** Read-only boolean topic: false = the robot code locked live tuning, and set/tune commands are refused. */
export const LIVE_TUNING_TOPIC = 'Kinetic/LiveTuning';

// ---- competition mode (FTC Competition Manual rules MATCH_RULES.telemetry and MATCH_RULES.wireless: no third-party
// Wi-Fi telemetry during matches)

/**
 * Competition Manual rule numbers quoted in the UI (one place; see docs/controllers.md "Match rules"; the values live in
 * shared/program/ftc.ts).  [NV for 2026-27]
 */
export const MATCH_RULES = FTC_MATCH_RULES;

/** Flag file on the Robot Controller: while it exists, the Kinetic server does not run (adb shell rm it to undo). */
export const COMPETITION_FLAG_FILE = '/sdcard/FIRST/kinetic.competition';
/** App setting (boolean): the app makes no robot connection while it is true. */
export const COMPETITION_SETTING_KEY = 'competitionMode';
/** Name of the built-in Driver Station OpMode that shows and switches competition mode on the robot. */
export const COMPETITION_OPMODE = 'Kinetic Competition Mode';
/** Who turned competition mode on: robot code (Kinetic.competitionMode(true)), the flag file, or the app's command. */
export type CompetitionSource = 'code' | 'file' | 'app';

/**
 * Client -> server: switch the robot to competition mode (sent ONCE, when the user turns the app setting on while
 * connected).  The robot writes COMPETITION_FLAG_FILE, replies with a ResultMsg, broadcasts CompetitionMsg, then closes
 * every connection and stops listening.  Supported when hello.features.competitionMode is true.
 */
export interface CompetitionCmd { t: 'competition'; enabled: true; req?: number }
/** Server -> client, sent just before the robot stops the Kinetic server for competition mode. */
export interface CompetitionMsg {
  t: 'competition';
  enabled: boolean;
  sources: CompetitionSource[];
  closingInMs: number; // the server closes the connection after this delay
  flagFile: string | null; // absolute path of the flag file on the robot, null when it could not be written
  message: string; // one sentence for the app's banner
}
/** Additional HelloMsg.features keys. */
export interface HelloFeaturesExt {
  competitionMode?: boolean; // the robot accepts CompetitionCmd
  liveTuning?: boolean; // live-tuning lock state at connect (false = locked); LIVE_TUNING_TOPIC follows changes
  roles?: boolean; // the robot library sets meta.role (look up by role first, by name second)
  gamepadMonitor?: boolean; // the robot accepts GamepadMonitorCmd and publishes GAMEPAD_TOPICS
  controls?: boolean; // the robot library has Kinetic.controls (control maps under GAMEPAD_TOPICS.controlsPrefix)
  /** Robot health (DIAGNOSTICS-SPEC): hub identity in devices, HwMonitorCmd.scope, the HwSetCmd diagnostics props, DIAG_TOPICS. */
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
   * Solo testing on the robot (SOLO-TESTING-SPEC §5 Phase C): the robot reads TestRunParams (testStart params.run) and
   * applies its own solo rules.  Absent on older robots: the app keeps the app-side model (SOLO-TESTING-SPEC §2).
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

// ---------------------------------------------------------------------------------------------------------------
// Robot health (DIAGNOSTICS-SPEC §3.2, §3.4).  Topics published only while the server runs; none in competition mode.
// ---------------------------------------------------------------------------------------------------------------

/** Fixed diagnostics topic names (role hubWarnings on hubWarnings, role loopTime on loopMs). */
export const DIAG_TOPICS = {
  hubWarnings: 'Robot/HubWarnings', // string[]: the SDK's hub warnings, de-duplicated, 1 Hz while a client is connected
  loopMs: 'Robot/LoopMs', // ms, one OpMode loop (mean over the last second)
  loopMsP95: 'Robot/LoopMsP95',
  loopMsMax: 'Robot/LoopMsMax',
  loopHz: 'Robot/LoopHz',
  monitorMs: 'Kinetic/MonitorMs', // ms, one hardware monitor pass
  heapUsedMB: 'Robot/HeapUsedMB',
  heapMaxMB: 'Robot/HeapMaxMB',
  testerFault: 'Tester/Fault', // string, empty when none: the Device Tester's latched PowerGuard trip
  testerMinV: 'Tester/MinV', // V, lowest hub input voltage while the Device Tester drove a device
} as const;

/** Per-hub readings: HW/<hub>/<prop>.  inputV, minInputV, auxV in V; currentA, gpioA, i2cA in A; tempC in °C. */
export type HubTopicProp = 'inputV' | 'minInputV' | 'currentA' | 'auxV' | 'gpioA' | 'i2cA' | 'tempC' | 'notResponding' | 'bulkMode';
/** The topic of one hub reading, e.g. hubTopic('Control Hub', 'inputV') = "HW/Control Hub/inputV". */
export function hubTopic(hub: string, prop: HubTopicProp): string {
  return `HW/${hub}/${prop}`;
}
/**
 * Device Tester topics per motor: the statistics (A), e.g. testerTopic('lift', 'peakA') = "Tester/lift/peakA", and the
 * sign check's text (SIGN_CHECK_RESULTS), testerTopic('lift', 'SignCheck') = "Tester/lift/SignCheck".
 */
export function testerTopic(motor: string, prop: 'peakA' | 'meanA' | 'SignCheck'): string {
  return `Tester/${motor}/${prop}`;
}

// Robot Check sensor watch (DIAGNOSTICS-SPEC §4.11; item 11 S1 contract, built by item 11 S19 on the robot and S20 in the
// app).  The app sends hwSet {name, prop: 'watch', value: 1} for each watched sensor every TESTER_WATCH_RESEND_MS, and
// value 0 to end it.  While watched, the Device Tester reads the sensor on its OpMode thread at most 10 Hz and publishes
// testerSensorTopic(name, field).  At most TESTER_WATCH_MAX sensors at once; a watch ends TESTER_WATCH_TTL_MS after the
// last resend, and on OpMode stop.  A field the SDK does not report is never published ("Not reported by this SDK").

/** Prefix of the Robot Check sensor topics: Tester/Sensor/<name>/<field>. */
export const TESTER_SENSOR_PREFIX = 'Tester/Sensor/';
/** The most sensors watched at once. */
export const TESTER_WATCH_MAX = 4;
/** A watch ends this long after the app's last resend (ms). */
export const TESTER_WATCH_TTL_MS = 2000;
/** The app resends each watch this often (ms). */
export const TESTER_WATCH_RESEND_MS = 500;
/**
 * What a watched sensor publishes (DIAGNOSTICS-SPEC §4.11).  IMU: yaw (deg) and angularVelocity (yaw rate, deg/s).
 * DistanceSensor: distance (mm).  TouchSensor and DigitalChannel: state (boolean: pressed, or the channel reads high).
 * NormalizedColorSensor: red, green, blue, alpha (normalized 0 to 1).
 */
export type TesterSensorField = 'yaw' | 'angularVelocity' | 'distance' | 'state' | 'red' | 'green' | 'blue' | 'alpha';
/** The units of each TesterSensorField ('' = none). */
export const TESTER_SENSOR_UNITS: Readonly<Record<TesterSensorField, string>> = {
  yaw: 'deg',
  angularVelocity: 'deg/s',
  distance: 'mm',
  state: '',
  red: '',
  green: '',
  blue: '',
  alpha: '',
};
/** The topic of one watched sensor field, e.g. testerSensorTopic('imu', 'yaw') = "Tester/Sensor/imu/yaw". */
export function testerSensorTopic(name: string, field: TesterSensorField): string {
  return `${TESTER_SENSOR_PREFIX}${name}/${field}`;
}

// Device Tester settings snapshot (MECHANISM-TOOLS-SPEC T25; item 11 S1 contract, built by item 11 S47).  On request the
// Device Tester publishes Tester/Snapshot/<device> once: a JSON string of TesterSnapshot.  The app shows it with "Copy
// as Java" and never stores it.

/** Prefix of the settings snapshot topics: Tester/Snapshot/<device>. */
export const TESTER_SNAPSHOT_PREFIX = 'Tester/Snapshot/';
/** The snapshot topic of one device, e.g. testerSnapshotTopic('lift') = "Tester/Snapshot/lift". */
export function testerSnapshotTopic(device: string): string {
  return `${TESTER_SNAPSHOT_PREFIX}${device}`;
}
/** PIDF coefficients as the SDK reports them for one run mode. */
export interface TesterPidf {
  p: number;
  i: number;
  d: number;
  f: number;
}
/**
 * The value of Tester/Snapshot/<device> (JSON).  Every setting is optional: one the device or SDK does not report is
 * left out.  mode: the DcMotor RunMode name; direction: the configured direction; zeroPower: the ZeroPowerBehavior
 * name; pidf: per RunMode name (RUN_USING_ENCODER, RUN_TO_POSITION), when readable (DcMotorEx); positionTolerance:
 * ticks (RUN_TO_POSITION); pwm: a servo's PWM range in µs.  t: robot time (ms) when it was read.
 */
export interface TesterSnapshot {
  device: string;
  /** The DeviceInfo type of the device (DcMotor, Servo, CRServo, ...). */
  type: string;
  mode?: string;
  direction?: 'FORWARD' | 'REVERSE';
  zeroPower?: 'BRAKE' | 'FLOAT' | 'UNKNOWN';
  pidf?: Partial<Record<string, TesterPidf>>;
  positionTolerance?: number;
  pwm?: { low: number; high: number };
  t: number;
}

/**
 * One latched PowerGuard trip (DIAGNOSTICS-SPEC §3.4), on TestProgressMsg and TestResultMsg.  what = the hub name
 * (brownout, hubUnresponsive), the motor name (overCurrent, stall), the SDK warning (hubReset), or "".  value = the volts
 * or amps that tripped it (0 when there is none).  message = one sentence for the app.
 */
export interface TestFault {
  kind: 'brownout' | 'overCurrent' | 'stall' | 'hubUnresponsive' | 'hubReset' | 'noBattery';
  what: string;
  value: number;
  message: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Tuning tests (test*): one protocol for Drive Tuning and the mechanism tools (MECHANISM-TOOLS-SPEC §3.6, §3.7;
// DRIVE-TUNING-SPEC §4.4).  The robot accepts them only while a TestHandler is registered (the "Kinetic Drive Tuning" or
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
 * Drive test kinds (DRIVE-TUNING-SPEC §3.5).  Phase 1: IMU to LOCALIZATION and VALIDATE (the §3.7 validation runs).
 * Reserved (a robot that does not know one refuses it with a message): PREDICTIVE_BRAKE, PIDF_LOOP, CENTRIPETAL
 * (Phase 2, Pedro 2.x) and OCTOQUAD (Phase 3).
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
 * A localizer, by the ids the starter template's Localizer.TYPE also uses (TEMPLATE-SPEC C15).  `auto` is the
 * template's "use what the robot's configuration has" (FB-L5): the app resolves it to a concrete kind (the robot's last
 * published resolution, else detection) before a drive test, so `auto` is never sent in DriveTestParams.
 */
export type DriveLocalizerKind = 'driveEncoders' | 'deadWheels2' | 'deadWheels3' | 'pinpoint' | 'otos' | 'octoquad' | 'teamFactory' | 'auto';

/** TestStartCmd.params for a drive target (DRIVE-TUNING-SPEC §4.4).  Distances in inches, angles in radians. */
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
   * FF_CHECK only (DRIVE-TUNING-SPEC §3.5, D15; item 11 S44): 'linear' (default) is the profiled 64 in back-and-forth;
   * 'turn' is a profiled in-place turn of ±180° from the measured angular limits, for angular kA and the MOI estimate.
   * The app sends 'turn' only to a library that has it (item 11 S44 decides how the app knows).
   */
  variant?: 'linear' | 'turn';
}

/** How TestValueTarget.path is reached on the robot (DRIVE-TUNING-SPEC §4.3 TargetAccess). */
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
 * How the app's start control begins a run (SOLO-TESTING-SPEC §3 StartKind): 'read' = nothing moves; 'hand' = the
 * student moves the robot or mechanism by hand; 'stand' = a powered run after a countdown with the student standing
 * back; 'walk' = a powered run after a longer countdown that gives the student time to walk up to the robot; 'hold' =
 * the hold-to-run control (TestHeartbeatCmd held).  'hold' wins whenever the run uses the hold-to-run control (kind
 * 'hold', the app's "Require holding the button" option, or hello.features.soloRun.requireHold), whatever the start
 * kind would otherwise be.
 */
export type TestAttend = 'read' | 'hand' | 'stand' | 'walk' | 'hold';
/**
 * testStart params.run (SOLO-TESTING-SPEC §5 Phase C), for drive and mechanism targets alike.  Sent only to a robot
 * whose hello.features.soloRun is set; older robots never see it.  attend = how the run was started (TestAttend);
 * countdownS = the countdown the app ran before testStart (s; 0 = none); loopS = the finite run length of a loop test
 * (s; the robot asks for a check-in every 30 s on longer runs), absent for every other test.  limits.timeoutS, where
 * the app sends it (SOLO-TESTING-SPEC §2.5), stays the robot's hard cap whatever loopS says.
 */
export interface TestRunParams {
  attend: TestAttend | (string & {});
  countdownS: number;
  loopS?: number;
}

/** Start one test.  test = a DriveTestKind for drive targets, or a mechanism test kind (MECHANISM-TOOLS-SPEC §3.6). */
export interface TestStartCmd {
  t: 'testStart';
  test: DriveTestKind | (string & {});
  target: TestTarget;
  /** run: TestRunParams (optional; only for a robot with hello.features.soloRun). */
  params: (DriveTestParams | Record<string, unknown>) & { run?: TestRunParams };
  req?: number;
}
/** STOP: always wins, in the same robot step. */
export interface TestStopCmd { t: 'testStop'; reason?: string; req?: number }
/** Sent every TEST_HEARTBEAT_MS while a test runs; held = the hold-to-run control is held (powered tests need it). */
export interface TestHeartbeatCmd { t: 'testHeartbeat'; held: boolean }
/** Apply a value live; answered by a TestResultMsg with apply set (and a ResultMsg when req is given). */
export interface TestApplyCmd { t: 'testApply'; target: TestValueTarget; value: unknown; req?: number }
/** Read a value back; answered like TestApplyCmd (before = after = readBack). */
export interface TestReadCmd { t: 'testRead'; target: TestValueTarget; req?: number }
/** Rebuild the team's follower or drive so rebuild values take effect.  Drive targets only; refused while a test runs. */
export interface TestRebuildCmd { t: 'testRebuild'; factory: string; req?: number }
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

// ---------------------------------------------------------------------------------------------------------------
// Gamepad monitor and controller labels (Controllers page; Kinetic.controls).
// ---------------------------------------------------------------------------------------------------------------

export const GAMEPAD_MONITOR_RENEW_MS = 2000;
export const GAMEPAD_MONITOR_LEASE_MS = 5000;
/** Topics of the gamepad monitor (roles 'gamepad' and 'gamepadType') and of Kinetic.controls (role 'controlMap'). */
export const GAMEPAD_TOPICS = {
  pad1: 'Kinetic/Gamepad1',
  pad2: 'Kinetic/Gamepad2',
  type1: 'Kinetic/Gamepad1/Type',
  type2: 'Kinetic/Gamepad2/Type',
  controlsPrefix: 'Kinetic/Controls/',
} as const;
/**
 * Gamepad snapshot, double[GAMEPAD_SNAPSHOT_LENGTH]: [0] layout version, [1..4] left_stick_x, left_stick_y,
 * right_stick_x, right_stick_y (SDK sign, rounded to 0.001), [5..6] left_trigger, right_trigger, [7] button bits
 * (GAMEPAD_BITS order), [8..11] touchpad finger 1 x, y and finger 2 x, y (0 when up), [12] flags (GAMEPAD_FLAGS).
 * A decoder that gets a different version or length shows the "unsupported" status.
 */
export const GAMEPAD_SNAPSHOT_VERSION = 1;
export const GAMEPAD_SNAPSHOT_LENGTH = 13;
/** Button bit order of the snapshot (bit 0 first); Java: GamepadSnapshot.BITS. */
export const GAMEPAD_BITS = [
  'a', 'b', 'x', 'y', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'left_bumper', 'right_bumper',
  'back', 'start', 'guide', 'left_stick_button', 'right_stick_button', 'touchpad', 'touchpad_finger_1', 'touchpad_finger_2',
] as const;
/** Snapshot flags: assigned (id != -1), injected by Kinetic, synthetic (id == -2), and no active OpMode. */
export const GAMEPAD_FLAGS = { assigned: 1, injected: 2, synthetic: 4, noOpMode: 8 } as const;

/** Every control id (canonical = the FTC SDK Gamepad field names), in the Controllers spec order. */
export const CONTROL_IDS = [
  'a', 'b', 'x', 'y',
  'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right',
  'left_bumper', 'right_bumper',
  'left_trigger', 'right_trigger',
  'back', 'start', 'guide',
  'left_stick_button', 'right_stick_button',
  'left_stick', 'right_stick',
  'left_stick_x', 'left_stick_y', 'right_stick_x', 'right_stick_y',
  'touchpad',
] as const;
export type ControlId = (typeof CONTROL_IDS)[number];
export type BindModeWire = 'press' | 'hold' | 'toggle' | 'axis' | 'other';
/** Value of a Kinetic/Controls/<name> topic (role controlMap). */
export interface ControlMapValue {
  v: 1;
  name: string;
  opMode?: string;
  bindings: {
    pad: 1 | 2;
    control: string;
    with?: string[];
    action: string;
    mode: BindModeWire;
    initOnly?: boolean;
    note?: string;
  }[];
}
