// Topic roles (meta.role) and the functions that find a topic by role.
import type { TopicInfo } from './topics.ts';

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
  // 'goal' = the final target of a profiled move, 'mechanismView' = a Mechanism2d-style view
  'setpoint', 'measured', 'output', 'atTarget', 'error', 'position', 'velocity', 'current', 'gain',
  'appliedVolts', 'goal', 'mechanismView',
  // drive (Kinetic.drive) and odometry (Kinetic.odometry); 'robotSize' = the footprint without a pose,
  // [w, l, front, rear, left, right] in inches (Kinetic/RobotSize, from Kinetic.setRobotSize and setRobotExtents)
  'wheelPower', 'wheelVelocity', 'chassisSpeeds', 'chassisCommand', 'heading', 'poseSource', 'robotSize',
  // vision (Kinetic.vision); 'visionPose' is a kind 'pose' topic
  'visionValid', 'tx', 'ty', 'ta', 'tagIds', 'tagCount', 'tagId', 'targetRange', 'bearing', 'tagYaw', 'latencyMs', 'fps',
  'visionStatus', 'visionPose',
  // vision details and pose fusion: 'visionStdDevs' = [x, y, heading] trust; 'visionCaptureAge'
  // = total frame age at publish, ms; 'pipelineIndex'; 'visionPoseAlt' = the camera pose the robot code did not pick
  // (kind 'pose'); 'fusedPose' = an odometry and vision estimate (kind 'pose'); 'visionDecision' = 'accepted' or a
  // rejection reason
  'visionStdDevs', 'visionCaptureAge', 'pipelineIndex', 'visionPoseAlt', 'fusedPose', 'visionDecision',
  // a camera that moves on the robot (a turret camera): 'cameraPose' = the camera's pose relative to
  // the robot, in the robot frame (the robot3d.ts POI axes: origin at the tracking point, +X forward, +Y left, +Z up
  // from the floor), not a field pose; the app adds the robot pose to place the camera on the field for the 3D Field
  // Fixed Camera view and the camera check.  Its array layout and units are not fixed yet.
  'cameraPose',
  // path following, field drawings, and commands: 'targetPose' = the pose a follower
  // drives to (kind 'pose'); 'poseError' = [x, y, heading] target relative to the robot; 'fieldOverlay' = a FieldOverlay
  // with canvas ops; 'commandsRunning' = string[]; 'commandEvent' = the latest event text ("start <Name>")
  'targetPose', 'poseError', 'fieldOverlay', 'commandsRunning', 'commandEvent',
  // power and status (Kinetic.battery, Kinetic.status); 'loopTime' = one OpMode loop, ms; 'hubWarnings' = the SDK's hub
  // warnings (string[])
  'batteryVolts', 'status', 'statusLevel', 'loopTime', 'hubWarnings',
  // game pieces: true while the robot holds one (a touch, distance, color, or beam-break sensor)
  'gamePiece',
  // game counts, scored by the app with the season pack: 'heldCount' = pieces held now (meta
  // element); 'launchCount' and 'scoreCount' never go down during an OpMode (a decrease is ignored); 'scoreCount' needs
  // meta achievement (a pack achievement id) and may carry meta alliance
  'heldCount', 'launchCount', 'scoreCount',
  // gamepad monitor and Kinetic.controls
  'gamepad', 'gamepadType', 'controlMap',
  // match and driving: 'matchAlliance' = the match-wide alliance ('red', 'blue', or '' while unknown; Match/Alliance,
  // written by the app while no OpMode runs, meta default = true while nobody picked it); 'driveMode' = the drive mode the robot uses ('field' or 'robot';
  // Drive/Mode, meta request = the topic the app writes to ask for a mode, meta reset = the Reset heading button)
  'matchAlliance', 'driveMode',
] as const;
export type TopicRole = (typeof TOPIC_ROLES)[number];

export function isTopicRole(s: unknown): s is TopicRole {
  return typeof s === 'string' && (TOPIC_ROLES as readonly string[]).includes(s);
}

/** Which wheel a wheelPower / wheelVelocity topic is (meta.wheel). l / r = a two-sided (tank) drive. */
export type WheelId = 'fl' | 'fr' | 'bl' | 'br' | 'l' | 'r';
/** What a drive is (meta.driveType on the topics of Kinetic.drive, from KineticDrive.type).  Absent = not declared. */
export const DRIVE_TYPES = ['mecanum', 'xDrive', 'tank', 'swerve'] as const;
export type DriveType = (typeof DRIVE_TYPES)[number];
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
   * Wrist on an arm: the name of the arm mechanism this one is mounted on; its
   * gravity term then adds the parent's angle each loop (KineticGains.gravityAngleOffset).
   */
  mountedOn?: string;
  /** A servo with analog position feedback wired: treated like a turret for checks. */
  feedback?: 'analog';
}
/**
 * meta.mech of a 'mechanismView' topic, whose meta.kind is "mechanism2d" (KineticMechanismView):
 * the structure, sent once.  w, h = the canvas size in `units`, origin bottom left.  The per-loop state is the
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
 *   wheel / driveType / gain / relative: see WheelId, DriveType, GainId, SpeedFrame.  label: short display name.  description: one sentence.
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
  /** The app ignores a type it does not know. */
  driveType?: DriveType | (string & {});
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
