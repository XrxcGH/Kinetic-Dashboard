// Robot fixtures for the "any team" checks in tests/roles.test.mjs (item 5 X1).  Each is what the robot sends on the
// wire: the topic list (TopicInfo rows with name, type, writable, kind, and meta, as Topic.writeJson writes them), the
// tunables (as Tunables.fieldJson writes them), and the hello's cameras.  Not a test file (the npm test glob only runs
// *.test.mjs).
//
// PEDRO_LAUNCHER is shaped like a real team's robot code that has no Kinetic, no FTC Dashboard, and no vision: Pedro
// Pathing with a Pinpoint localizer, a launcher with one DcMotorEx flywheel, plain telemetry, and a constants class
// with `public final static int` fields.  It is what these calls would publish, with every topic name, role, group,
// and unit taken from the library code in robot/src/com/kinetic (not guessed):
//
//   KineticAdapters.pedro(follower);              // adapt/KineticAdapters.pedro -> adapt/Out.Odom ("Robot", "Path")
//   Kinetic.motor("Launcher", flywheel);          // KineticMotors.Slot: power, position, velocity (NOT measured)
//   Kinetic.tunables(Launcher.class);             // core/Tunables: group = the class's simple name
//
// plus what the library sends by itself on any robot: Robot/Battery (ftc/KineticHooks battery loop, role
// batteryVolts), Robot/OpMode and Robot/OpModeState (OpModeTracker.publishOpModeTopics), and Kinetic/LiveTuning
// (KineticCore.setLiveTuning).  The team never calls Kinetic.setFieldFrame, so Out.Odom.pose and Out.path give the
// pose and the path their own meta.frame "pedro".  The hardware monitor (HW/...) runs only while the app turns it on.
//
// ROLES_ONLY has roles under the team's own names and none of the older names (no Shooter/, Limelight/, or
// Robot/Battery): a battery, an arm mechanism, and a camera.

/** One wire topic.  `kind` defaults to "value" (Topic.kind() for a plain readout). */
function topic(name, type, meta, extra = {}) {
  return { name, type, writable: false, kind: 'value', ...(meta ? { meta } : {}), ...extra };
}

/** A topic map (name to TopicInfo) from wire topics. */
export function topicMap(list) {
  const out = {};
  for (const t of list) out[t.name] = t;
  return out;
}

// ------------------------------------------------------------------------------------------------ Pedro + launcher

/** KineticAdapters.pedro(follower): Out.odom("Robot") and Out.path("Path", ..., "pedro"). */
export const PEDRO_TOPICS = [
  // Out.Odom.pose: the frame "pedro" differs from the team's (none), so an own slot with meta.frame only
  topic('Field/Robot', 'double[]', { frame: 'pedro' }, { kind: 'pose' }),
  // Out.Odom.velocity (Pedro 3 with the Pinpoint: field-relative)
  topic('Robot/Velocity', 'double[]', { role: 'chassisSpeeds', group: 'Robot', units: 'in/s, in/s, rad/s', relative: 'field' }),
  // Out.Odom.pose(..., publishHeading = true)
  topic('Robot/HeadingDeg', 'double', { role: 'heading', group: 'Robot', units: 'deg' }),
  // Out.path: 33 points, own meta.frame
  topic('Field/Path', 'double[]', { frame: 'pedro' }, { kind: 'path' }),
];

/** Kinetic.motor("Launcher", flywheel) with a DcMotorEx: KineticMotors.Slot (lowercase leaves, like HW/<device>/<prop>). */
export const LAUNCHER_MOTOR_TOPICS = [
  topic('Launcher/power', 'double', { role: 'output', group: 'Launcher', units: 'power' }),
  topic('Launcher/position', 'double', { role: 'position', group: 'Launcher', units: 'ticks' }),
  topic('Launcher/velocity', 'double', { role: 'velocity', group: 'Launcher', units: 'ticks/s' }),
];

/** What the library publishes by itself. */
export const LIBRARY_TOPICS = [
  topic('Robot/Battery', 'double', { role: 'batteryVolts', units: 'V' }),
  topic('Robot/OpMode', 'string'),
  topic('Robot/OpModeState', 'string'),
  topic('Kinetic/LiveTuning', 'boolean'),
];

/**
 * The docs' mechanism snippet, added to the same robot code:
 *   Kinetic.mechanism("Launcher").setpoint(target).measured(flywheel.getVelocity()).send();
 * KineticMechanism's default leaves Setpoint and Measured, each with its role and meta.group = the name (no units: the
 * snippet calls no units()).  They sit beside the motor's lowercase leaves without clashing.
 */
export const LAUNCHER_MECHANISM_TOPICS = [
  topic('Launcher/Setpoint', 'double', { role: 'setpoint', group: 'Launcher' }),
  topic('Launcher/Measured', 'double', { role: 'measured', group: 'Launcher' }),
];

/** Kinetic.tunables(Launcher.class): the two `public final static int` fields (FINAL_CONST_REASON); private statics are skipped. */
const FINAL_CONST_REASON = "static final: javac copies the value into the code; remove 'final' to tune it";
const launcherField = (name, value) => ({
  id: `Launcher.${name}`,
  group: 'Launcher',
  name,
  className: 'org.firstinspires.ftc.teamcode.mechanisms.launcher.Launcher',
  type: 'int',
  value,
  defaultValue: value,
  saved: false,
  modified: false,
  readOnly: true,
  readOnlyReason: FINAL_CONST_REASON,
});
export const LAUNCHER_TUNABLES = [launcherField('LAUNCHER_TARGET_VELOCITY', 1200), launcherField('LAUNCHER_MIN_VELOCITY', 1200)];

/** The tunables by id (the store's tunableById). */
export function tunableById(fields) {
  const out = {};
  for (const f of fields) out[f.id] = f;
  return out;
}

/** The Pedro + launcher robot as it connects: topics, tunables, and no cameras. */
export const PEDRO_LAUNCHER = {
  topics: topicMap([...PEDRO_TOPICS, ...LAUNCHER_MOTOR_TOPICS, ...LIBRARY_TOPICS]),
  tunableById: tunableById(LAUNCHER_TUNABLES),
  cameras: [],
};

/** The same robot after the docs' mechanism snippet. */
export const PEDRO_LAUNCHER_MECHANISM = {
  ...PEDRO_LAUNCHER,
  topics: topicMap([...PEDRO_TOPICS, ...LAUNCHER_MOTOR_TOPICS, ...LAUNCHER_MECHANISM_TOPICS, ...LIBRARY_TOPICS]),
};

/** Values a running OpMode would send (radians in the pose, degrees in HeadingDeg). */
export const PEDRO_LAUNCHER_VALUES = {
  'Field/Robot': [72.5, 36, Math.PI / 2],
  'Robot/HeadingDeg': 90,
  'Robot/Velocity': [3, 4, 0],
  'Robot/Battery': 12.8,
  'Launcher/power': 0.8,
  'Launcher/velocity': 1180,
  'Launcher/position': 5400,
  'Robot/OpMode': 'TeleOp',
  'Robot/OpModeState': 'RUNNING',
};

// ------------------------------------------------------------------------------------------------ roles only

/** Roles under the team's own names; none of the older names. */
export const ROLES_ONLY = {
  topics: topicMap([
    topic('Bot/Volts', 'double', { role: 'batteryVolts', units: 'V' }),
    topic('Arm/Pos', 'double', { role: 'measured', group: 'Arm', units: 'deg' }),
    topic('Arm/Goal', 'double', { role: 'setpoint', group: 'Arm', units: 'deg' }),
    topic('Cam/seen', 'boolean', { role: 'visionValid', group: 'Cam' }),
  ]),
  tunableById: {},
  cameras: [],
};
