// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Topic roles and meta keys. Topic NAMES are the team's; a role ({@code meta.role}) says what a value means, so the
 * Kinetic app finds "the flywheel setpoint" or "the camera's tx" whatever the team called it. The structured helpers
 * ({@link Kinetic#mechanism}, {@link Kinetic#vision}, {@link Kinetic#odometry}, {@link Kinetic#drive},
 * {@link Kinetic#pidf}, {@link Kinetic#status}, {@link Kinetic#battery}) set roles for you; use these constants with
 * {@link KineticTopic#role(String)} for your own topics, or in {@code @KineticTunable(role = ...)}.
 *
 * <p>Mirrors {@code TOPIC_ROLES} in the app's {@code shared/protocol.ts}. The app ignores a role it does not know.
 */
public final class KineticRoles {
    private KineticRoles() {
    }

    // ---- mechanism (Kinetic.mechanism, Kinetic.motor, Kinetic.pidf)

    /** Where the mechanism should be (double, the team's units). */
    public static final String SETPOINT = "setpoint";
    /** Where the mechanism is (double, same units as the setpoint). */
    public static final String MEASURED = "measured";
    /** What the controller commands (double, usually motor power -1..1). */
    public static final String OUTPUT = "output";
    /** True when measured is within tolerance of the setpoint (boolean). */
    public static final String AT_TARGET = "atTarget";
    /** Setpoint minus measured (double). */
    public static final String ERROR = "error";
    /** Encoder position (double, ticks unless stated). */
    public static final String POSITION = "position";
    /** Encoder velocity (double, ticks/s unless stated). */
    public static final String VELOCITY = "velocity";
    /** Motor current (double, amps). */
    public static final String CURRENT = "current";
    /** A live controller gain (writable number; meta.gain says which). */
    public static final String GAIN = "gain";
    /** The volts the controller applies to the motor (double, V). */
    public static final String APPLIED_VOLTS = "appliedVolts";
    /** The final target of a profiled move (double, the mechanism's units); equals the setpoint without a profile. */
    public static final String GOAL = "goal";
    /** A Mechanism2d-style view of a mechanism (json). */
    public static final String MECHANISM_VIEW = "mechanismView";

    // ---- drive and odometry

    /** One wheel's power (meta.wheel says which). */
    public static final String WHEEL_POWER = "wheelPower";
    /** One wheel's velocity (meta.wheel says which). */
    public static final String WHEEL_VELOCITY = "wheelVelocity";
    /** Measured chassis speeds [vx, vy, omega] (in/s, in/s, rad/s; meta.relative = field or robot). */
    public static final String CHASSIS_SPEEDS = "chassisSpeeds";
    /** Commanded chassis powers [forward, strafe, turn] (meta.relative). */
    public static final String CHASSIS_COMMAND = "chassisCommand";
    /** Robot heading (degrees). */
    public static final String HEADING = "heading";
    /** Number of AprilTags the pose is checked against (0 = odometry only). */
    public static final String POSE_SOURCE = "poseSource";
    /**
     * The robot's footprint without a pose: {w, l, front, rear, left, right} (double[], inches; front, rear, left, and
     * right are the distances from the pose point to each side), {@code Kinetic/RobotSize} from
     * {@link Kinetic#setRobotSize} and {@link Kinetic#setRobotExtents}. A pose topic's {@code meta.robot} wins over it.
     */
    public static final String ROBOT_SIZE = "robotSize";

    // ---- vision

    /** The camera sees a target (boolean). */
    public static final String VISION_VALID = "visionValid";
    /** Horizontal offset to the target, degrees, positive = target to the RIGHT (Limelight convention). */
    public static final String TX = "tx";
    /** Vertical offset to the target, degrees, positive = target up. */
    public static final String TY = "ty";
    /** Target area, percent of the image. */
    public static final String TA = "ta";
    /** Ids of the AprilTags in view (double[] or string[]). */
    public static final String TAG_IDS = "tagIds";
    /** How many AprilTags are in view. */
    public static final String TAG_COUNT = "tagCount";
    /** Id of the nearest AprilTag. */
    public static final String TAG_ID = "tagId";
    /** Distance to the target, inches. */
    public static final String TARGET_RANGE = "targetRange";
    /** Bearing to the nearest tag, degrees, positive = LEFT (FTC SDK convention). */
    public static final String BEARING = "bearing";
    /** Yaw of the nearest tag, degrees. */
    public static final String TAG_YAW = "tagYaw";
    /** Vision pipeline latency, milliseconds. */
    public static final String LATENCY_MS = "latencyMs";
    /** Camera frames per second. */
    public static final String FPS = "fps";
    /** Camera status text. */
    public static final String VISION_STATUS = "visionStatus";
    /** Robot pose measured by vision (kind "pose", "Field/&lt;camera&gt;"). */
    public static final String VISION_POSE = "visionPose";

    // ---- power and status

    /** Battery voltage (volts). */
    public static final String BATTERY_VOLTS = "batteryVolts";
    /** One line of robot status text. */
    public static final String STATUS = "status";
    /** Status level: ok, info, warn, or error. */
    public static final String STATUS_LEVEL = "statusLevel";
    /** How long one OpMode loop takes (double, milliseconds). */
    public static final String LOOP_TIME = "loopTime";
    /** The SDK's current hub warnings, de-duplicated (string[], "Robot/HubWarnings"). */
    public static final String HUB_WARNINGS = "hubWarnings";

    // ---- game pieces

    /** True while the robot holds a game piece (boolean; a touch, distance, color, or beam-break sensor). */
    public static final String GAME_PIECE = "gamePiece";

    // ---- game counts (the app's Practice page scores them with the season pack; nothing scores points on the robot)

    /**
     * Game pieces the robot holds now (double; a team sensor or an estimate). Optional meta {@link #META_ELEMENT} names
     * the season pack's element. The app shows "Held 3 of 4" against the pack's possession limit:
     * <pre>
     * Kinetic.topic("Intake/Held").role(KineticRoles.HELD_COUNT).meta(KineticRoles.META_ELEMENT, "pollen").put(held);
     * </pre>
     */
    public static final String HELD_COUNT = "heldCount";
    /**
     * Game pieces launched (double, starts at 0 and never goes down during an OpMode). Optional meta
     * {@link #META_ELEMENT}. The app can offer a shot-log row when it rises. With no topic in this role, the app reads a
     * "Shooter/Shots" topic (the simulator's name) as the launch count.
     */
    public static final String LAUNCH_COUNT = "launchCount";
    /**
     * Times a scoring achievement happened (double, starts at 0 and never goes down during an OpMode), for example a
     * tip that a team sensor saw. Meta {@link #META_ACHIEVEMENT} (the season pack's achievement id) is required; meta
     * {@code alliance} ("red" or "blue") is optional. The app offers each rise for one-tap confirmation and ignores a
     * decrease:
     * <pre>
     * Kinetic.topic("Score/Tips").role(KineticRoles.SCORE_COUNT).meta(KineticRoles.META_ACHIEVEMENT, "hiveTip")
     *     .meta("alliance", "red").put(tips);
     * </pre>
     */
    public static final String SCORE_COUNT = "scoreCount";

    // ---- gamepad monitor and Kinetic.controls

    /** A Driver Station gamepad snapshot ({@code double[13]}, "Kinetic/Gamepad1" and "Kinetic/Gamepad2"). */
    public static final String GAMEPAD = "gamepad";
    /** The SDK's {@code Gamepad.Type} name of a Driver Station gamepad (string). */
    public static final String GAMEPAD_TYPE = "gamepadType";
    /** One OpMode's control map from {@code Kinetic.controls(...)} (json, "Kinetic/Controls/&lt;name&gt;"). */
    public static final String CONTROL_MAP = "controlMap";

    // ---- match and driving (Kinetic.alliance, Kinetic.driveMode)

    /**
     * The match-wide alliance (string: "red", "blue", or "" while none is known), {@code Match/Alliance} from
     * {@link Kinetic#alliance()} and {@link Kinetic#setAlliance(String)}. The dashboard writes it while no OpMode runs.
     * Meta {@code default} (true) says that nobody picked it: it is an OpMode's default.
     */
    public static final String MATCH_ALLIANCE = "matchAlliance";
    /**
     * The drive mode the robot code uses (string: "field" or "robot"), {@code Drive/Mode} from
     * {@link Kinetic#driveMode()}; meta {@code request} names the topic the dashboard writes to ask for a mode, and meta
     * {@code reset} the Reset heading button.
     */
    public static final String DRIVE_MODE = "driveMode";

    // ---- path following, field drawings, and commands (the adapters for other FTC libraries set these)

    /**
     * The pose a path follower is driving to now (double[] kind "pose", inches and radians, with meta.frame), for
     * example {@code Field/Target} from {@link Kinetic#targetPose(double, double, double)}, {@code Field/<group>/Target}
     * from Road Runner, or {@code Field/<poseName>Target} from Pedro Pathing. The app draws it as a dashed robot outline
     * labeled "Target".
     */
    public static final String TARGET_POSE = "targetPose";
    /**
     * A path follower's pose error {@code [x, y, heading]} (double[], inches, inches, and radians): the target relative
     * to the robot. The app shows it as an error readout next to the target.
     */
    public static final String POSE_ERROR = "poseError";
    /**
     * A field drawing mirrored from another dashboard (json kind "field", a FieldOverlay with {@code canvas} ops), for
     * example {@code Field/<prefix>/Overlay}; meta.group names its source. The Field widget lists one layer per group.
     */
    public static final String FIELD_OVERLAY = "fieldOverlay";
    /** The names of the commands running now (string[]), for example {@code Commands/Running}. */
    public static final String COMMANDS_RUNNING = "commandsRunning";
    /**
     * The latest command event (string: the event, then the command name, such as "start ScoreHigh"), on a topic such
     * as {@code Commands/Event}. The app lists each change as an event.
     */
    public static final String COMMAND_EVENT = "commandEvent";

    // ---- vision details and pose fusion

    /**
     * How much to trust a vision pose: standard deviations {@code [x, y, heading]} (double[], the camera's length units
     * and radians), for example {@code <camera>/stdDevs}.
     */
    public static final String VISION_STDDEVS = "visionStdDevs";
    /**
     * The total age of the camera frame when it was published (double, milliseconds: capture, processing, and
     * staleness), for example {@code <camera>/captureAgeMs}. The Field widget fades the vision ghost by it.
     */
    public static final String VISION_CAPTURE_AGE = "visionCaptureAge";
    /** The camera's active pipeline index (double), for example {@code <camera>/pipeline}. */
    public static final String PIPELINE_INDEX = "pipelineIndex";
    /**
     * A second robot pose from the same camera (double[] kind "pose"), the one the robot code did not pick, for example
     * the other MegaTag pose of a Limelight. Never the main pose while another pose exists.
     */
    public static final String VISION_POSE_ALT = "visionPoseAlt";
    /**
     * A robot pose that fuses odometry and vision (double[] kind "pose", with meta.frame), for example
     * {@code Field/Fused}. The app draws it as an extra trace, never as the main pose while an odometry pose exists.
     */
    public static final String FUSED_POSE = "fusedPose";
    /**
     * What the pose estimator did with the latest vision measurement (string: "accepted" or the reason it was
     * rejected), for example {@code <estimator>/decision}.
     */
    public static final String VISION_DECISION = "visionDecision";
    /**
     * Where a camera that moves on the robot is now (a turret camera), relative to the robot: a pose in the robot frame
     * (the robot3d.ts POI axes: origin at the tracking point, +X forward, +Y left, +Z up from the floor), not a field
     * pose. The app adds the robot pose to place the camera on the field for the 3D Field Fixed Camera view and the
     * camera check. No builder sets it. Its array layout and units are not fixed yet.
     */
    public static final String CAMERA_POSE = "cameraPose";

    // ---- meta keys

    public static final String META_ROLE = "role";
    public static final String META_GROUP = "group";
    public static final String META_UNITS = "units";
    public static final String META_LABEL = "label";
    public static final String META_DESCRIPTION = "description";
    public static final String META_MIN = "min";
    public static final String META_MAX = "max";
    public static final String META_STEP = "step";
    /** Which wheel: fl, fr, bl, br, l, or r. */
    public static final String META_WHEEL = "wheel";
    /** The drive's type on the topics of a drive: mecanum, xDrive, tank, or swerve ({@link KineticDrive#type}). */
    public static final String META_DRIVE_TYPE = "driveType";
    /**
     * Which gain: kP, kI, kD, kF (PIDF), kS, kV, kA, kG (static, velocity, acceleration, and gravity feedforward), or kCos
     * (the display name of kG for an arm, whose gravity term follows the cosine of the angle).
     */
    public static final String META_GAIN = "gain";
    /** Frame of a speeds or command vector: field or robot. */
    public static final String META_RELATIVE = "relative";
    /** Field frame of a field topic: pedro or ftc. */
    public static final String META_FRAME = "frame";
    /**
     * A season pack's achievement id (for example "hiveTip"), required on a {@link #SCORE_COUNT} topic. On a plain
     * number topic with no role it marks a gauge: a count right now (for example pieces in a goal) whose last value fills
     * that achievement's at-rest count when the practice match is reviewed:
     * <pre>
     * Kinetic.topic("Score/CellCount").meta(KineticRoles.META_ACHIEVEMENT, "cellLeftover").put(inCell);
     * </pre>
     */
    public static final String META_ACHIEVEMENT = "achievement";
    /** A season pack's element id (for example "pollen") on a {@link #HELD_COUNT} or {@link #LAUNCH_COUNT} topic. */
    public static final String META_ELEMENT = "element";
}
