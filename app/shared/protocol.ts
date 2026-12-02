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
  /** Auto Builder files on the robot: GET = RobotAutoList (SD card copies merged with APK assets, newer wins). */
  autos: '/api/autos',
  /**
   * One Auto Builder file, ?path=<rel> (see isValidAutoPath): GET = the file (header X-Kinetic-Source: sdcard | apk),
   * PUT = store the JSON body on the SD card (RobotAutoPutResult; atomic, max AUTO_FILE_MAX_BYTES), DELETE = remove the
   * SD card copy (RobotAutoDeleteResult).  Errors: 400 bad path or JSON, 404 missing, 411, 413, 415, 503 no storage.
   */
  autosFile: '/api/autos/file',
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
  /**
   * double[] = [x, y, headingRadians, tags?] (inches); meta.frame = 'pedro' | 'ftc' (see TopicInfo.meta.frame);
   * meta.robot = { w, l } = the robot footprint (in), from Kinetic.setRobotSize.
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
    /** pose/path/field/route: robot footprint (in), width side to side and length front to back (Kinetic.setRobotSize). */
    robot?: { w: number; l: number };
    color?: string; // pose/path drawing color
    description?: string;
    [k: string]: unknown;
  };
}

/** Field overlay drawn by the Field widget (topic kind 'field', type 'json'). Units: inches, radians. */
export interface FieldOverlay {
  frame?: 'pedro' | 'ftc' | null; // default (absent or null): the topic's meta.frame, else the widget's frame
  ops: FieldOp[];
}
export type FieldOp =
  | { op: 'circle'; x: number; y: number; r: number; color?: string; fill?: string; width?: number }
  | { op: 'line'; pts: number[]; color?: string; width?: number; dash?: boolean } // polyline [x0,y0,x1,y1,...]
  | { op: 'poly'; pts: number[]; color?: string; fill?: string; width?: number } // closed polygon
  | { op: 'rect'; x: number; y: number; w: number; h: number; color?: string; fill?: string; width?: number } // x,y = min corner
  | { op: 'text'; x: number; y: number; text: string; color?: string; size?: number }
  | { op: 'robot'; x: number; y: number; h: number; w?: number; l?: number; color?: string }; // h = heading rad

/** A planned autonomous route (topic kind 'route', type 'json'), drawn by the Field widget. Inches, radians. */
export interface RoutePlan {
  name?: string;                 // title, e.g. "Self anchor, shoot, park"
  id?: string;                   // machine id, e.g. "self_anchor_shoot_park"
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
}

export interface HelloMsg {
  t: 'hello';
  protocol: number;
  server: string; // "kinetic-robot/1.0.0"
  ts: number;
  robot: { name: string; sdk?: string; rcApp?: string; device?: string; sim?: boolean };
  build: BuildInfo | null;
  cameras: CameraInfo[];
  /** The base features plus the optional HelloFeaturesExt keys (competition mode, roles, gamepad monitor, and so on). */
  features: { opmodeControl: boolean; gamepad: boolean; hwMonitor: boolean; source: boolean; tunables: boolean } & HelloFeaturesExt;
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
  | TunablesMsg | TunableMsg | DevicesMsg | GamepadStatusMsg | ResultMsg | PongMsg | CompetitionMsg;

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

/**
 * Opt-in robot gamepad monitor: publish GAMEPAD_TOPICS at hz (5..50, default 25) while enabled, this client is
 * connected, and a renewal arrived in the last GAMEPAD_MONITOR_LEASE_MS.  The app resends every GAMEPAD_MONITOR_RENEW_MS.
 * Supported when hello.features.gamepadMonitor is true.
 */
export interface GamepadMonitorCmd { t: 'gamepadMonitor'; enabled: boolean; hz?: number; req?: number }

export type ClientMsg =
  | SetCmd | TuneCmd | TuneSaveCmd | TuneRevertCmd | OpModeCmd | GamepadCmd | HwMonitorCmd | HwSetCmd | PingCmd | SyncCmd
  | LayoutPutCmd | CompetitionCmd | GamepadMonitorCmd;

/** Name of the built-in device tester OpMode registered by the robot library. */
export const DEVICE_TESTER_OPMODE = 'Kinetic Device Tester';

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
  | { type: 'wait'; seconds: number };

/** <name>.kauto */
export interface KAuto {
  version: 1;
  name: string;
  folder?: string | null;
  startingPose: KPose | null; // null = the first path's start
  resetPose?: boolean; // default true
  command: KCommandNode; // root, type 'sequential'
}

/** A named point on the robot (from the frame center; x forward, y left), e.g. intake, shooter, camera. */
export interface KMechanism { name: string; xIn: number; yIn: number; headingDeg: number }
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
}
export interface KPid { kP: number; kI: number; kD: number }
export interface KControllerGains {
  translation: KPid; // (in/s) per in
  rotation: KPid; // (rad/s) per rad
  feedforward: { kV: number; kA: number; kStatic: number }; // KineticMecanum: power per in/s, per in/s², static power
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
export interface KNamedCommandInfo { previewSeconds?: number; description?: string }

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
  // mechanism (Kinetic.mechanism, Kinetic.motor, Kinetic.pidf)
  'setpoint', 'measured', 'output', 'atTarget', 'error', 'position', 'velocity', 'current', 'gain',
  // drive (Kinetic.drive) and odometry (Kinetic.odometry)
  'wheelPower', 'wheelVelocity', 'chassisSpeeds', 'chassisCommand', 'heading', 'poseSource',
  // vision (Kinetic.vision); 'visionPose' is a kind 'pose' topic
  'visionValid', 'tx', 'ty', 'ta', 'tagIds', 'tagCount', 'tagId', 'targetRange', 'bearing', 'tagYaw', 'latencyMs', 'fps',
  'visionStatus', 'visionPose',
  // power and status (Kinetic.battery, Kinetic.status); 'loopTime' = one OpMode loop, ms
  'batteryVolts', 'status', 'statusLevel', 'loopTime',
  // game pieces: true while the robot holds one (a touch, distance, color, or beam-break sensor)
  'gamePiece',
  // gamepad monitor and Kinetic.controls
  'gamepad', 'gamepadType', 'controlMap',
] as const;
export type TopicRole = (typeof TOPIC_ROLES)[number];

export function isTopicRole(s: unknown): s is TopicRole {
  return typeof s === 'string' && (TOPIC_ROLES as readonly string[]).includes(s);
}

/** Which wheel a wheelPower / wheelVelocity topic is (meta.wheel). l / r = a two-sided (tank) drive. */
export type WheelId = 'fl' | 'fr' | 'bl' | 'br' | 'l' | 'r';
/** Which gain a 'gain' topic is (meta.gain), from Kinetic.pidf. */
export type GainId = 'kP' | 'kI' | 'kD' | 'kF';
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
};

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

/** Competition Manual rule numbers quoted in the UI (one place; see docs/controllers.md "Match rules").  [NV for 2026-27] */
export const MATCH_RULES = { telemetry: 'R704', wireless: 'R904' } as const;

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
}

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
