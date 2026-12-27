// Auto Builder files, and the robot's endpoints and topics for them.
import type { Provenance } from './tuningTests.ts';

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
 * mechanism tools' object: opaque to the Auto Builder, kept as is on every save.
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
   * TypeScript only: the robot never reads it.
   */
  preload?: number;
  /** The R105 expansion data.  TypeScript only: the robot never reads it. */
  envelope?: KRobotEnvelope;
}
/**
 * robot.envelope in kinetic.project.json: which frame side is the long (24 in) axis, the
 * robot height, and the extensions that reach past the frame.
 */
export interface KRobotEnvelope {
  longAxis: 'length' | 'width';
  heightIn: number;
  extensions: KEnvelopeExtension[];
}
/**
 * One extension of KRobotEnvelope.  When `mechanism` names a robot.mechanisms[] entry, its reach comes from that entry's
 * `kinetic` config (the calibrated travel and limits.max, in its units), mapped to inches by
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
  /** Game pieces the command takes in and puts out.  TypeScript only. */
  pieces?: KNamedCommandPieces;
  /** The season pack achievement the command scores.  TypeScript only. */
  scores?: KNamedCommandScores;
  /** The mechanism goal the command drives to.  TypeScript only. */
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
 * namedCommands.<name>.mechanismGoal (keyed by the command): the mechanism (a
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
 * badge commands registered from other libraries.  Absent = every command is Kinetic's.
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
