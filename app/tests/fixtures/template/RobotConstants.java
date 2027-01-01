// SPDX-License-Identifier: Apache-2.0
package org.firstinspires.ftc.teamcode;

import com.kinetic.KineticRoles;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotorSimple;

/**
 * Every value a team changes, in one file. Logic classes read these constants and hold no numbers of their own.
 *
 * <p>Contents (nested classes, in order) and who reads them:
 * <ul>
 *   <li>{@link Team}: team number, team name, and robot name (for people and for the Kinetic app; no robot code reads
 *       them).</li>
 *   <li>{@link Setup}: which hardware the robot has, one constant per choice (hardware/, and the INIT report).</li>
 *   <li>{@link Hardware}: every Robot Controller configuration name, by role (every subsystem; matches
 *       docs/HARDWARE.md).</li>
 *   <li>{@link Drive}: drive motor directions, wheel and gearing facts, battery reading, and TeleOp speeds
 *       (subsystems/drive).</li>
 *   <li>{@link Localizer}: which localizer, and its offsets, scalars, and encoder directions
 *       (subsystems/localization).</li>
 *   <li>{@link Mechanisms}: one section per example mechanism: Lift, Arm, Flywheel, Turret, Intake, and Claw
 *       (subsystems/mechanisms, Robot, and Superstructure).</li>
 *   <li>{@link Vision}: camera backend, pipeline, camera position on the robot, and pose fusion
 *       (subsystems/vision and subsystems/localization).</li>
 *   <li>{@link Field}: the default alliance (Robot, RobotState, and opmodes/AutoMain).</li>
 *   <li>{@link Controls}: deadbands and the driver and operator buttons (opmodes/TeleOpMain; matches
 *       docs/CONTROLS.md).</li>
 *   <li>{@link Auto}: the auto to run when nobody picks one, and the commands' time limit (opmodes/AutoMain and
 *       Superstructure).</li>
 * </ul>
 *
 * <p>Not here: the Kinetic follower's gains and constraints, robot size, track width, wheelbase, max wheel speed, and
 * strafe multiplier. They live in {@code TeamCode/src/main/assets/kinetic/kinetic.project.json}, where the Auto Builder
 * and Drive Tuning already read and write them.
 *
 * <p>Markers in the comments: MEASURE means measure it on your robot before you trust it; TUNE means find it with a
 * Kinetic tuner (Drive Tuning, the Mechanisms page, or the Vision page). Every tunable field carries
 * {@code @KineticTunable}, so the Kinetic app shows its label, units, and range, refuses a value outside the range, and
 * refuses changes to geometry, gearing, and limits while an OpMode is running. The values here are the defaults: a
 * value tuned live in the app becomes the new default when you write it back to this file (the app's Write to code, or
 * by hand) and redeploy.
 *
 * <p>Rules for this file: one field per line, a plain literal on the right (the app's writer replaces literals), and no
 * {@code final} on a tunable field (javac copies a final value into the code, so it could not be tuned).
 */
@KineticTunable(label = "Robot constants", description = "Every value the team changes, in one file.")
public final class RobotConstants {
    private RobotConstants() {
    }

    // ------------------------------------------------------------------------------------------------ shared types

    /** An alliance. */
    public enum Alliance {
        RED, BLUE
    }

    /** A Control Hub face, named as the SDK's RevHubOrientationOnRobot names it. */
    public enum HubFacing {
        UP, DOWN, FORWARD, BACKWARD, LEFT, RIGHT
    }

    /** A goBILDA Pinpoint pod direction, named as the Pinpoint driver names it. */
    public enum EncoderDirection {
        FORWARD, REVERSED
    }

    /** A gamepad control, named after the SDK's Gamepad fields. NONE leaves an action unbound. */
    public enum Button {
        NONE, A, B, X, Y, DPAD_UP, DPAD_DOWN, DPAD_LEFT, DPAD_RIGHT, LEFT_BUMPER, RIGHT_BUMPER, LEFT_TRIGGER,
        RIGHT_TRIGGER, LEFT_STICK_BUTTON, RIGHT_STICK_BUTTON, BACK, START
    }

    // ------------------------------------------------------------------------------------------------ Team

    /** Placeholders the New project dialog (or you) replaces. Not tunable. */
    @KineticTunable(exclude = true)
    public static final class Team {
        private Team() {
        }

        /** Your FTC team number. A String, because a Java int literal that starts with 0 is octal. */
        public static final String NUMBER = "00000";
        /** Your team name. */
        public static final String NAME = "XXXX";
        /** Your robot's name. */
        public static final String ROBOT_NAME = "Robot";
    }

    // ------------------------------------------------------------------------------------------------ Setup

    /**
     * Which hardware the robot has: one constant per choice. The INIT report on the Driver Station shows what each
     * choice gives, and INIT stops with the whole list of problems when the active configuration does not match.
     *
     * <p>Also here, where they already were: the drivetrain ({@code robot.drivetrain} in kinetic.project.json, set in
     * the Auto Builder's Project settings), {@link Localizer#TYPE}, and {@link Vision#BACKEND}.
     */
    @KineticTunable(label = "Setup", description = "Which hardware the robot has, one constant per choice.")
    public static final class Setup {
        private Setup() {
        }

        // The drive gearmotor, by Kinetic's motor catalog id: gobilda-5203-6000, -1150, -435, -312, -223, -117, or -60;
        // rev-hd-hex; rev-hd-hex-20-spur or rev-hd-hex-40-spur; rev-hd-hex-up-5, -up-20, or -up-60. "sdk" reads the
        // ticks and free speed from the motor type set in the Driver Station configuration (the REV spur, Core Hex,
        // NeveRest, Tetrix, Matrix, and Studica types; not the goBILDA or UltraPlanetary types, which cover many
        // ratios). "custom": type Drive.TICKS_PER_REV yourself. While Drive.TICKS_PER_REV is 0, the drive takes this
        // motor's ticks; a typed value wins, and the INIT report warns when it is more than 5% from this motor's.
        @KineticTunable(label = "Drive motor", whileRunning = false,
                description = "The drive gearmotor: a Kinetic catalog id, sdk (the configured motor type), or custom.")
        public static String DRIVE_MOTOR = "gobilda-5203-312";

        // The odometry pods, for the Pinpoint and dead wheels: gobilda-4bar or gobilda-swingarm (the two pods the
        // Pinpoint driver knows), or custom. While Localizer.PINPOINT_POD_TICKS_PER_MM is 0, the Pinpoint takes the
        // driver's own setting for this pod; while Localizer.DEAD_WHEEL_TICKS_PER_IN is 0, dead wheels take this pod's
        // ticks per inch. "custom": type the field your localizer uses. A typed value always wins.
        @KineticTunable(label = "Odometry pod", whileRunning = false,
                description = "The odometry pod: gobilda-4bar, gobilda-swingarm, or custom (type the ticks yourself).")
        public static String ODOMETRY_POD = "gobilda-4bar";
    }

    // ------------------------------------------------------------------------------------------------ Hardware

    /**
     * Every Robot Controller configuration name, by role. Each must match the name in the Driver Station's active
     * configuration exactly (capitals and spaces count). docs/HARDWARE.md lists the same names. Not tunable: a device
     * is found once, at INIT. A device a disabled mechanism or an unused localizer would use need not be configured.
     */
    @KineticTunable(exclude = true)
    public static final class Hardware {
        private Hardware() {
        }

        // Drive motors
        public static final String FRONT_LEFT = "frontLeft";
        public static final String FRONT_RIGHT = "frontRight";
        public static final String BACK_LEFT = "backLeft";
        public static final String BACK_RIGHT = "backRight";

        // Localization sensors (only the one Localizer.TYPE uses must be configured)
        /** The Control Hub's built-in IMU (the SDK's default configuration names it "imu"). */
        public static final String IMU = "imu";
        public static final String PINPOINT = "pinpoint";
        public static final String OTOS = "otos";
        /**
         * Dead-wheel encoders are read through a motor port: name each after the motor configured on the port its
         * encoder plugs into, or configure the port under this name when no motor uses it.
         */
        public static final String PAR_LEFT = "parLeft";
        public static final String PAR_RIGHT = "parRight";
        public static final String PERP = "perp";

        // Cameras (only the one Vision.BACKEND uses must be configured)
        public static final String LIMELIGHT = "limelight";
        public static final String WEBCAM = "Webcam 1";

        // Mechanisms (only enabled mechanisms must be configured)
        public static final String LIFT_LEFT = "liftLeft";
        public static final String LIFT_RIGHT = "liftRight";
        public static final String LIFT_LIMIT = "liftDown";
        public static final String ARM = "arm";
        public static final String ARM_LIMIT = "armDown";
        public static final String FLYWHEEL = "flywheel";
        public static final String FLYWHEEL_FOLLOWER = "flywheel2";
        public static final String TURRET = "turret";
        public static final String INTAKE = "intake";
        public static final String INTAKE_SERVO_LEFT = "intakeLeft";
        public static final String INTAKE_SERVO_RIGHT = "intakeRight";
        public static final String INTAKE_SENSOR = "intakeSensor";
        public static final String CLAW = "claw";

        // Signals
        public static final String LED = "led";
    }

    // ------------------------------------------------------------------------------------------------ Drive

    /**
     * Drive hardware facts for every drivetrain, battery reading, and TeleOp speeds. Follower gains, constraints, and
     * robot size are in kinetic.project.json, not here.
     */
    @KineticTunable(label = "Drive",
            description = "Drive motor directions, wheel and gearing facts, battery reading, and TeleOp speeds.")
    public static final class Drive {
        private Drive() {
        }

        // Motor directions (MEASURE: every wheel must spin forward when the robot drives forward)
        @KineticTunable(label = "Front left direction", whileRunning = false,
                description = "Front left motor direction; flip it if that wheel spins backward on a forward drive.")
        public static DcMotorSimple.Direction FRONT_LEFT_DIRECTION = DcMotorSimple.Direction.REVERSE;
        @KineticTunable(label = "Front right direction", whileRunning = false,
                description = "Front right motor direction; flip it if that wheel spins backward on a forward drive.")
        public static DcMotorSimple.Direction FRONT_RIGHT_DIRECTION = DcMotorSimple.Direction.FORWARD;
        @KineticTunable(label = "Back left direction", whileRunning = false,
                description = "Back left motor direction; flip it if that wheel spins backward on a forward drive.")
        public static DcMotorSimple.Direction BACK_LEFT_DIRECTION = DcMotorSimple.Direction.REVERSE;
        @KineticTunable(label = "Back right direction", whileRunning = false,
                description = "Back right motor direction; flip it if that wheel spins backward on a forward drive.")
        public static DcMotorSimple.Direction BACK_RIGHT_DIRECTION = DcMotorSimple.Direction.FORWARD;

        // Wheels and gearing (MEASURE: from your parts list)
        @KineticTunable(label = "Wheel diameter", units = "in", min = 1, max = 8, step = 0.01, whileRunning = false,
                description = "Drive wheel diameter (goBILDA 104 mm mecanum wheels are 4.094 in).")
        public static double WHEEL_DIAMETER_IN = 4.094;
        // 0: from Setup.DRIVE_MOTOR (537.7 for the gobilda-5203-312 example). A typed value replaces it.
        @KineticTunable(label = "Ticks per revolution", units = "ticks", min = 0, max = 10000, step = 0.1,
                whileRunning = false,
                description = "Encoder ticks per turn of the motor's output shaft; 0 takes the drive motor's "
                        + "(a goBILDA 312 RPM motor is 537.7).")
        public static double TICKS_PER_REV = 0;
        @KineticTunable(label = "Gear ratio", units = "ratio", min = 0.01, max = 100, step = 0.01, whileRunning = false,
                description = "Motor output turns per wheel turn: 1 for direct drive, above 1 when geared down, "
                        + "below 1 when geared up.")
        public static double GEAR_RATIO = 1.0;

        // Battery (volts-mode feedforward in kinetic.project.json divides by the filtered battery voltage)
        @KineticTunable(label = "Battery filter", units = "share", min = 0.01, max = 1, step = 0.01,
                description = "How much of each new battery reading the filtered voltage takes; 1 uses each reading. "
                        + "Mecanum and X-drive only.")
        public static double BATTERY_FILTER = 0.1;
        @KineticTunable(label = "Battery read spacing", units = "loops", min = 1, max = 50, step = 1,
                description = "The drive reads the battery once every this many loops (each read costs bus time). "
                        + "Mecanum and X-drive only.")
        public static int BATTERY_EVERY_LOOPS = 5;

        // TeleOp
        @KineticTunable(label = "TeleOp drive speed", units = "power", min = 0, max = 1, step = 0.05,
                description = "Highest drive power in TeleOp, from 0 to 1.")
        public static double TELEOP_DRIVE_SPEED = 1.0;
        @KineticTunable(label = "TeleOp turn speed", units = "power", min = 0, max = 1, step = 0.05,
                description = "Highest turn power in TeleOp, from 0 to 1.")
        public static double TELEOP_TURN_SPEED = 0.8;
        @KineticTunable(label = "Slow mode scale", units = "scale", min = 0.05, max = 1, step = 0.05,
                description = "Drive and turn powers are multiplied by this while slow mode is held.")
        public static double SLOW_MODE_SCALE = 0.4;
        @KineticTunable(label = "Field-centric drive",
                description = "The TeleOp drive mode until the driver's toggle or the app's Drive mode card picks one. "
                        + "True: the sticks drive relative to the field; false: relative to the robot.")
        public static boolean FIELD_CENTRIC = true;
    }

    // ------------------------------------------------------------------------------------------------ Localizer

    /**
     * Which localizer tracks the robot's pose, and its setup. Only the section for {@link #TYPE} is used. Drive Tuning
     * measures the offsets, scalars, and ticks per inch (TUNE).
     */
    @KineticTunable(label = "Localizer", description = "Which localizer tracks the pose, and its offsets and scalars.")
    public static final class Localizer {
        private Localizer() {
        }

        @KineticTunable(label = "Localizer type", whileRunning = false,
                description = "One of pinpoint, otos, deadWheels3, deadWheels2 (two dead wheels and the IMU), or "
                        + "driveEncoders (no sensor: the drive motors and the IMU). auto takes what is configured.")
        public static String TYPE = "pinpoint";

        // goBILDA Pinpoint (offsets in the Pinpoint's convention: x pod left of center is positive, y pod forward of
        // center is positive)
        @KineticTunable(label = "Pinpoint x pod offset", units = "in", min = -24, max = 24, step = 0.05,
                whileRunning = false,
                description = "How far left of the tracking center the forward (x) pod is; right is negative.")
        public static double PINPOINT_X_POD_OFFSET_IN = 0.0;
        @KineticTunable(label = "Pinpoint y pod offset", units = "in", min = -24, max = 24, step = 0.05,
                whileRunning = false,
                description = "How far forward of the tracking center the strafe (y) pod is; behind is negative.")
        public static double PINPOINT_Y_POD_OFFSET_IN = 0.0;
        // 0: the Pinpoint driver's own setting for Setup.ODOMETRY_POD. Drive Tuning or a typed value replaces it.
        @KineticTunable(label = "Pinpoint pod resolution", units = "ticks/mm", min = 0, max = 100, step = 0.0001,
                whileRunning = false,
                description = "Pod ticks per millimeter; 0 takes the odometry pod's (19.894 for a goBILDA 4-bar pod, "
                        + "13.263 for a swingarm pod).")
        public static double PINPOINT_POD_TICKS_PER_MM = 0;
        @KineticTunable(label = "Pinpoint x pod direction", whileRunning = false,
                description = "Flip it if x counts down when the robot drives forward.")
        public static EncoderDirection PINPOINT_X_DIRECTION = EncoderDirection.FORWARD;
        @KineticTunable(label = "Pinpoint y pod direction", whileRunning = false,
                description = "Flip it if y counts down when the robot strafes left.")
        public static EncoderDirection PINPOINT_Y_DIRECTION = EncoderDirection.FORWARD;

        // SparkFun OTOS (offset in the robot frame the localizer and Drive Tuning use: x forward, y left, heading
        // counterclockwise, from the tracking center)
        @KineticTunable(label = "OTOS x offset", units = "in", min = -24, max = 24, step = 0.05, whileRunning = false,
                description = "How far forward of the tracking center the OTOS is; behind is negative.")
        public static double OTOS_OFFSET_X_IN = 0.0;
        @KineticTunable(label = "OTOS y offset", units = "in", min = -24, max = 24, step = 0.05, whileRunning = false,
                description = "How far left of the tracking center the OTOS is; right is negative.")
        public static double OTOS_OFFSET_Y_IN = 0.0;
        @KineticTunable(label = "OTOS heading offset", units = "deg", min = -180, max = 180, step = 0.5,
                whileRunning = false,
                description = "The angle from the robot's front to the OTOS's X arrow, counterclockwise.")
        public static double OTOS_OFFSET_HEADING_DEG = 0.0;
        @KineticTunable(label = "OTOS linear scalar", units = "scale", min = 0.872, max = 1.127, step = 0.001,
                whileRunning = false,
                description = "Corrects the OTOS distance: the true distance divided by the distance it reports.")
        public static double OTOS_LINEAR_SCALAR = 1.0;
        @KineticTunable(label = "OTOS angular scalar", units = "scale", min = 0.872, max = 1.127, step = 0.001,
                whileRunning = false,
                description = "Corrects the OTOS heading: the true turn divided by the turn it reports.")
        public static double OTOS_ANGULAR_SCALAR = 1.0;

        // Dead wheels (robot frame: x forward, y left, from the tracking center)
        // 0: from Setup.ODOMETRY_POD (505.317 for a goBILDA 4-bar pod). Drive Tuning or a typed value replaces it.
        @KineticTunable(label = "Dead wheel ticks per inch", units = "ticks/in", min = 0, max = 5000, step = 0.1,
                whileRunning = false,
                description = "Encoder ticks per inch of travel; 0 takes the odometry pod's (a goBILDA 4-bar pod is "
                        + "about 505.3).")
        public static double DEAD_WHEEL_TICKS_PER_IN = 0;
        @KineticTunable(label = "Left parallel pod y", units = "in", min = -24, max = 24, step = 0.05,
                whileRunning = false,
                description = "How far left of the tracking center the left parallel pod is (the two-wheel pod too).")
        public static double PAR_LEFT_Y_IN = 6.0;
        @KineticTunable(label = "Right parallel pod y", units = "in", min = -24, max = 24, step = 0.05,
                whileRunning = false,
                description = "How far left of the tracking center the right parallel pod is (negative: to the right).")
        public static double PAR_RIGHT_Y_IN = -6.0;
        @KineticTunable(label = "Perpendicular pod x", units = "in", min = -24, max = 24, step = 0.05,
                whileRunning = false,
                description = "How far forward of the tracking center the perpendicular pod is; behind is negative.")
        public static double PERP_X_IN = -4.0;
        @KineticTunable(label = "Left parallel pod direction", whileRunning = false,
                description = "Flip it if the left parallel pod counts down when the robot drives forward.")
        public static DcMotorSimple.Direction PAR_LEFT_DIRECTION = DcMotorSimple.Direction.FORWARD;
        @KineticTunable(label = "Right parallel pod direction", whileRunning = false,
                description = "Flip it if the right parallel pod counts down when the robot drives forward.")
        public static DcMotorSimple.Direction PAR_RIGHT_DIRECTION = DcMotorSimple.Direction.FORWARD;
        @KineticTunable(label = "Perpendicular pod direction", whileRunning = false,
                description = "Flip it if the perpendicular pod counts down when the robot strafes left.")
        public static DcMotorSimple.Direction PERP_DIRECTION = DcMotorSimple.Direction.FORWARD;

        // IMU (the hub IMU named "imu": the heading for deadWheels2 and driveEncoders; the others have their own)
        @KineticTunable(label = "Hub logo facing", whileRunning = false,
                description = "Which way the REV logo on the Control Hub faces.")
        public static HubFacing IMU_LOGO_FACING = HubFacing.UP;
        @KineticTunable(label = "Hub USB facing", whileRunning = false,
                description = "Which way the Control Hub's USB ports face.")
        public static HubFacing IMU_USB_FACING = HubFacing.FORWARD;
    }

    // ------------------------------------------------------------------------------------------------ Mechanisms

    /**
     * The example mechanisms. Each section has the same parts (Hardware, Geometry, Limits, Feedforward, Feedback,
     * Profile, and Setpoints; a part that does not apply is left out) and an ENABLED switch, off by default: Robot
     * builds only enabled mechanisms, so an unused example never needs a configured device. Configuration names are in
     * {@link Hardware}. Gains are volts with the motors in RUN_WITHOUT_ENCODER; find them on the Mechanisms page
     * (TUNE).
     */
    @KineticTunable(label = "Mechanisms", description = "The example mechanisms; each is off until you enable it.")
    public static final class Mechanisms {
        private Mechanisms() {
        }

        /** A linear slide lifted by one or two motors, in inches above its bottom stop. */
        @KineticTunable(label = "Lift", description = "Linear slide, in inches above its bottom stop.")
        public static final class Lift {
            private Lift() {
            }

            @KineticTunable(label = "Lift enabled", whileRunning = false,
                    description = "True: Robot builds the lift at INIT; false: the lift is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Lift left motor direction", whileRunning = false,
                    description = "Flip it if the lift goes down when the left motor gets positive power.")
            public static DcMotorSimple.Direction LEFT_DIRECTION = DcMotorSimple.Direction.FORWARD;
            @KineticTunable(label = "Lift has a right motor", whileRunning = false,
                    description = "True: a second motor drives the lift with the left one.")
            public static boolean HAS_RIGHT_MOTOR = true;
            @KineticTunable(label = "Lift right motor direction", whileRunning = false,
                    description = "Flip it if the right motor fights the left one.")
            public static DcMotorSimple.Direction RIGHT_DIRECTION = DcMotorSimple.Direction.REVERSE;
            @KineticTunable(label = "Lift has a limit switch", whileRunning = false,
                    description = "True: homing stops at the bottom limit switch; false: homing stops on a stall.")
            public static boolean HAS_LIMIT_SWITCH = true;
            @KineticTunable(label = "Lift switch reads when pressed", whileRunning = false,
                    description = "What getState() reads while the switch is pressed (a REV Touch Sensor reads false).")
            public static boolean LIMIT_PRESSED_STATE = false;

            // Geometry (MEASURE)
            @KineticTunable(label = "Lift ticks per inch", units = "ticks/in", min = 1, max = 2000, step = 0.1,
                    whileRunning = false,
                    description = "Encoder ticks per inch of travel (a 312 RPM motor on a 38 mm spool is about 114.4).")
            public static double TICKS_PER_IN = 114.4;

            // Limits
            @KineticTunable(label = "Lift lowest", units = "in", min = -5, max = 100, step = 0.1, whileRunning = false,
                    description = "Lowest position the lift is sent to (a soft limit).")
            public static double MIN_IN = 0.0;
            @KineticTunable(label = "Lift highest", units = "in", min = 0, max = 100, step = 0.1, whileRunning = false,
                    description = "Highest position the lift is sent to (a soft limit).")
            public static double MAX_IN = 25.0;
            @KineticTunable(label = "Lift max power", units = "power", min = 0, max = 1, step = 0.05,
                    whileRunning = false, description = "Highest power the lift motors get, from 0 to 1.")
            public static double MAX_POWER = 0.8;
            @KineticTunable(label = "Lift homing volts", units = "V", min = 0, max = 6, step = 0.1,
                    whileRunning = false, description = "Volts that drive the lift down to find its bottom stop.")
            public static double HOME_VOLTS = 1.5;
            @KineticTunable(label = "Lift homing timeout", units = "s", min = 1, max = 15, step = 0.5,
                    whileRunning = false, description = "Homing gives up and stops the motors after this long.")
            public static double HOME_TIMEOUT_S = 5.0;
            @KineticTunable(label = "Lift stall speed", units = "ticks/s", min = 1, max = 500, step = 1,
                    whileRunning = false, description = "With no limit switch, the lift counts as stalled below this.")
            public static double HOME_STALL_TPS = 20.0;
            @KineticTunable(label = "Lift stall time", units = "s", min = 0.1, max = 2, step = 0.05,
                    whileRunning = false, description = "With no limit switch, homing ends after a stall this long.")
            public static double HOME_STALL_S = 0.3;

            // Feedforward (TUNE)
            @KineticTunable(label = "Lift kS", units = "V", min = 0, max = 3, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that just overcome friction.")
            public static double KS = 0.1;
            @KineticTunable(label = "Lift kG", units = "V", min = 0, max = 6, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that hold the lift still against gravity.")
            public static double KG = 0.6;
            @KineticTunable(label = "Lift kV", units = "V/(in/s)", min = 0, max = 2, step = 0.001,
                    role = KineticRoles.GAIN, description = "Volts per inch per second of lift speed.")
            public static double KV = 0.3;
            @KineticTunable(label = "Lift kA", units = "V/(in/s^2)", min = 0, max = 1, step = 0.001,
                    role = KineticRoles.GAIN, description = "Volts per inch per second squared of lift acceleration.")
            public static double KA = 0.0;

            // Feedback (TUNE)
            @KineticTunable(label = "Lift kP", units = "V/in", min = 0, max = 10, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts per inch of position error.")
            public static double KP = 0.8;
            @KineticTunable(label = "Lift kI", units = "V/(in*s)", min = 0, max = 5, step = 0.001,
                    role = KineticRoles.GAIN, description = "Volts per inch-second of summed error; usually 0.")
            public static double KI = 0.0;
            @KineticTunable(label = "Lift kD", units = "V/(in/s)", min = 0, max = 2, step = 0.001,
                    role = KineticRoles.GAIN, description = "Volts per inch per second of error change.")
            public static double KD = 0.02;
            @KineticTunable(label = "Lift tolerance", units = "in", min = 0.05, max = 5, step = 0.05,
                    description = "The lift is at its target within this distance.")
            public static double TOLERANCE_IN = 0.5;

            // Profile
            @KineticTunable(label = "Lift max velocity", units = "in/s", min = 1, max = 100, step = 1,
                    whileRunning = false, description = "Fastest speed a profiled lift move plans for.")
            public static double MAX_VELOCITY = 25.0;
            @KineticTunable(label = "Lift max acceleration", units = "in/s^2", min = 1, max = 500, step = 1,
                    whileRunning = false, description = "Fastest speed change a profiled lift move plans for.")
            public static double MAX_ACCELERATION = 80.0;

            // Setpoints
            @KineticTunable(label = "Lift stow", units = "in", min = -5, max = 100, step = 0.1,
                    role = KineticRoles.SETPOINT, description = "Lift position for driving around.")
            public static double STOW_IN = 0.5;
            @KineticTunable(label = "Lift intake", units = "in", min = -5, max = 100, step = 0.1,
                    role = KineticRoles.SETPOINT, description = "Lift position for picking up a game piece.")
            public static double INTAKE_IN = 1.0;
            @KineticTunable(label = "Lift score", units = "in", min = -5, max = 100, step = 0.1,
                    role = KineticRoles.SETPOINT, description = "Lift position for scoring.")
            public static double SCORE_IN = 22.0;
        }

        /** A motor-driven arm that swings up from a bottom stop, in degrees. */
        @KineticTunable(label = "Arm", description = "Rotating arm, in degrees up from its bottom stop.")
        public static final class Arm {
            private Arm() {
            }

            @KineticTunable(label = "Arm enabled", whileRunning = false,
                    description = "True: Robot builds the arm at INIT; false: the arm is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Arm motor direction", whileRunning = false,
                    description = "Flip it if the arm swings down when the motor gets positive power.")
            public static DcMotorSimple.Direction DIRECTION = DcMotorSimple.Direction.FORWARD;
            @KineticTunable(label = "Arm has a limit switch", whileRunning = false,
                    description = "True: homing stops at the bottom limit switch; false: homing stops on a stall.")
            public static boolean HAS_LIMIT_SWITCH = false;
            @KineticTunable(label = "Arm switch reads when pressed", whileRunning = false,
                    description = "What getState() reads while the switch is pressed (a REV Touch Sensor reads false).")
            public static boolean LIMIT_PRESSED_STATE = false;

            // Geometry (MEASURE)
            @KineticTunable(label = "Arm ticks per degree", units = "ticks/deg", min = 0.1, max = 100, step = 0.01,
                    whileRunning = false,
                    description = "Encoder ticks per degree of swing (a 117 RPM motor turning the arm directly: 3.96).")
            public static double TICKS_PER_DEG = 3.96;
            @KineticTunable(label = "Arm horizontal angle", units = "deg", min = -180, max = 360, step = 0.5,
                    whileRunning = false,
                    description = "The arm's angle when it points straight out, level with the floor (for kG).")
            public static double HORIZONTAL_DEG = 30.0;

            // Limits
            @KineticTunable(label = "Arm lowest", units = "deg", min = -180, max = 360, step = 0.5,
                    whileRunning = false, description = "Lowest angle the arm is sent to (a soft limit).")
            public static double MIN_DEG = 0.0;
            @KineticTunable(label = "Arm highest", units = "deg", min = -180, max = 360, step = 0.5,
                    whileRunning = false, description = "Highest angle the arm is sent to (a soft limit).")
            public static double MAX_DEG = 180.0;
            @KineticTunable(label = "Arm max power", units = "power", min = 0, max = 1, step = 0.05,
                    whileRunning = false, description = "Highest power the arm motor gets, from 0 to 1.")
            public static double MAX_POWER = 0.7;
            @KineticTunable(label = "Arm homing volts", units = "V", min = 0, max = 6, step = 0.1,
                    whileRunning = false, description = "Volts that drive the arm down while it finds its bottom stop.")
            public static double HOME_VOLTS = 1.5;
            @KineticTunable(label = "Arm homing timeout", units = "s", min = 1, max = 15, step = 0.5,
                    whileRunning = false, description = "Homing gives up and stops the motor after this long.")
            public static double HOME_TIMEOUT_S = 4.0;
            @KineticTunable(label = "Arm stall speed", units = "ticks/s", min = 1, max = 500, step = 1,
                    whileRunning = false, description = "With no limit switch, the arm counts as stalled below this.")
            public static double HOME_STALL_TPS = 20.0;
            @KineticTunable(label = "Arm stall time", units = "s", min = 0.1, max = 2, step = 0.05,
                    whileRunning = false, description = "With no limit switch, homing ends after a stall this long.")
            public static double HOME_STALL_S = 0.3;

            // Feedforward (TUNE)
            @KineticTunable(label = "Arm kS", units = "V", min = 0, max = 3, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that just overcome friction.")
            public static double KS = 0.15;
            @KineticTunable(label = "Arm kG", units = "V", min = 0, max = 6, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that hold the arm level against gravity (kCos in other libraries).")
            public static double KG = 0.9;
            @KineticTunable(label = "Arm kV", units = "V/(deg/s)", min = 0, max = 1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second of arm speed.")
            public static double KV = 0.02;
            @KineticTunable(label = "Arm kA", units = "V/(deg/s^2)", min = 0, max = 0.1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second squared of arm acceleration.")
            public static double KA = 0.0;

            // Feedback (TUNE)
            @KineticTunable(label = "Arm kP", units = "V/deg", min = 0, max = 2, step = 0.001, role = KineticRoles.GAIN,
                    description = "Volts per degree of angle error.")
            public static double KP = 0.04;
            @KineticTunable(label = "Arm kI", units = "V/(deg*s)", min = 0, max = 1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree-second of summed error; usually 0.")
            public static double KI = 0.0;
            @KineticTunable(label = "Arm kD", units = "V/(deg/s)", min = 0, max = 0.5, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second of error change.")
            public static double KD = 0.001;
            @KineticTunable(label = "Arm tolerance", units = "deg", min = 0.1, max = 20, step = 0.1,
                    description = "The arm is at its target within this angle.")
            public static double TOLERANCE_DEG = 2.0;

            // Profile
            @KineticTunable(label = "Arm max velocity", units = "deg/s", min = 1, max = 1000, step = 1,
                    whileRunning = false, description = "Fastest speed a profiled arm move plans for.")
            public static double MAX_VELOCITY = 180.0;
            @KineticTunable(label = "Arm max acceleration", units = "deg/s^2", min = 1, max = 5000, step = 1,
                    whileRunning = false, description = "Fastest speed change a profiled arm move plans for.")
            public static double MAX_ACCELERATION = 360.0;

            // Setpoints
            @KineticTunable(label = "Arm stow", units = "deg", min = -180, max = 360, step = 0.5,
                    role = KineticRoles.SETPOINT, description = "Arm angle for driving around.")
            public static double STOW_DEG = 5.0;
            @KineticTunable(label = "Arm intake", units = "deg", min = -180, max = 360, step = 0.5,
                    role = KineticRoles.SETPOINT, description = "Arm angle for picking up a game piece.")
            public static double INTAKE_DEG = 15.0;
            @KineticTunable(label = "Arm score", units = "deg", min = -180, max = 360, step = 0.5,
                    role = KineticRoles.SETPOINT, description = "Arm angle for scoring.")
            public static double SCORE_DEG = 120.0;
        }

        /** A shooter wheel run at a set speed, in revolutions per minute of the wheel. */
        @KineticTunable(label = "Flywheel", description = "Shooter wheel speed control, in wheel RPM.")
        public static final class Flywheel {
            private Flywheel() {
            }

            @KineticTunable(label = "Flywheel enabled", whileRunning = false,
                    description = "True: Robot builds the flywheel at INIT; false: the flywheel is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Flywheel motor direction", whileRunning = false,
                    description = "Flip it if the wheel spins backward on positive power.")
            public static DcMotorSimple.Direction DIRECTION = DcMotorSimple.Direction.FORWARD;
            @KineticTunable(label = "Flywheel has a second motor", whileRunning = false,
                    description = "True: a second motor drives the wheel with the first one.")
            public static boolean HAS_FOLLOWER = false;
            @KineticTunable(label = "Second motor direction", whileRunning = false,
                    description = "Flip it if the second motor fights the first one.")
            public static DcMotorSimple.Direction FOLLOWER_DIRECTION = DcMotorSimple.Direction.REVERSE;

            // Geometry (MEASURE)
            @KineticTunable(label = "Flywheel ticks per motor turn", units = "ticks", min = 1, max = 10000, step = 0.1,
                    whileRunning = false,
                    description = "Encoder ticks per turn of the motor shaft (28 for a bare goBILDA or REV motor).")
            public static double TICKS_PER_REV = 28.0;
            @KineticTunable(label = "Flywheel gear ratio", units = "ratio", min = 0.1, max = 20, step = 0.01,
                    whileRunning = false,
                    description = "Motor turns per flywheel turn: 1 for direct drive, above 1 when geared down, "
                            + "below 1 when geared up (0.5 when the wheel turns twice per motor turn).")
            public static double GEAR_RATIO = 1.0;

            // Limits
            @KineticTunable(label = "Flywheel max power", units = "power", min = 0, max = 1, step = 0.05,
                    whileRunning = false, description = "Highest power the flywheel motors get, from 0 to 1.")
            public static double MAX_POWER = 1.0;
            @KineticTunable(label = "Flywheel max speed", units = "rpm", min = 100, max = 10000, step = 10,
                    whileRunning = false, description = "Highest wheel speed the flywheel is sent to.")
            public static double MAX_RPM = 5000.0;

            // Feedforward (TUNE)
            @KineticTunable(label = "Flywheel kS", units = "V", min = 0, max = 3, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that just overcome friction.")
            public static double KS = 0.1;
            @KineticTunable(label = "Flywheel kV", units = "V/rpm", min = 0, max = 0.05, step = 0.00001,
                    role = KineticRoles.GAIN, description = "Volts per RPM of wheel speed.")
            public static double KV = 0.002;
            @KineticTunable(label = "Flywheel kA", units = "V/(rpm/s)", min = 0, max = 0.01, step = 0.00001,
                    role = KineticRoles.GAIN, description = "Volts per RPM per second of speed change.")
            public static double KA = 0.0;

            // Feedback (TUNE)
            @KineticTunable(label = "Flywheel kP", units = "V/rpm", min = 0, max = 0.1, step = 0.00001,
                    role = KineticRoles.GAIN, description = "Volts per RPM of speed error.")
            public static double KP = 0.001;
            @KineticTunable(label = "Flywheel kI", units = "V/(rpm*s)", min = 0, max = 0.1, step = 0.00001,
                    role = KineticRoles.GAIN, description = "Volts per RPM-second of summed error; usually 0.")
            public static double KI = 0.0;
            @KineticTunable(label = "Flywheel kD", units = "V/(rpm/s)", min = 0, max = 0.01, step = 0.00001,
                    role = KineticRoles.GAIN, description = "Volts per RPM per second of error change; usually 0.")
            public static double KD = 0.0;
            @KineticTunable(label = "Flywheel tolerance", units = "rpm", min = 1, max = 1000, step = 1,
                    description = "The flywheel is at speed within this many RPM, so feeding may start.")
            public static double TOLERANCE_RPM = 50.0;

            // Profile
            @KineticTunable(label = "Flywheel ramp", units = "rpm/s", min = 10, max = 100000, step = 10,
                    whileRunning = false, description = "Fastest change of the speed target, to spare the battery.")
            public static double RAMP_RPM_PER_S = 5000.0;

            // Setpoints
            @KineticTunable(label = "Flywheel idle speed", units = "rpm", min = 0, max = 10000, step = 10,
                    role = KineticRoles.SETPOINT,
                    description = "Nothing uses it yet: spin Setpoint.IDLE in Superstructure to use it.")
            public static double IDLE_RPM = 1000.0;
            @KineticTunable(label = "Flywheel shot speed", units = "rpm", min = 0, max = 10000, step = 10,
                    role = KineticRoles.SETPOINT, description = "Wheel speed for a shot.")
            public static double SHOT_RPM = 3000.0;
        }

        /** A turret that turns left and right from where it starts, in degrees. */
        @KineticTunable(label = "Turret", description = "Turret angle, in degrees counterclockwise from forward.")
        public static final class Turret {
            private Turret() {
            }

            @KineticTunable(label = "Turret enabled", whileRunning = false,
                    description = "True: Robot builds the turret at INIT; false: the turret is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Turret motor direction", whileRunning = false,
                    description = "Flip it if the turret turns clockwise (seen from above) on positive power.")
            public static DcMotorSimple.Direction DIRECTION = DcMotorSimple.Direction.FORWARD;

            // Geometry (MEASURE). The turret must face forward at the first INIT after the robot starts: that is 0 degrees.
            // Later INITs keep that zero. INIT shows the angle; hold OPERATOR_REHOME for 1 second there to set it again, or
            // OPERATOR_TURRET_ZERO in TeleOp.
            @KineticTunable(label = "Turret ticks per degree", units = "ticks/deg", min = 0.1, max = 100, step = 0.01,
                    whileRunning = false, description = "Encoder ticks per degree of turret rotation.")
            public static double TICKS_PER_DEG = 3.0;

            // Limits
            @KineticTunable(label = "Turret right limit", units = "deg", min = -360, max = 360, step = 0.5,
                    whileRunning = false, description = "Farthest clockwise angle (negative), so wires never wrap.")
            public static double MIN_DEG = -90.0;
            @KineticTunable(label = "Turret left limit", units = "deg", min = -360, max = 360, step = 0.5,
                    whileRunning = false, description = "Farthest counterclockwise angle, so wires never wrap.")
            public static double MAX_DEG = 90.0;
            @KineticTunable(label = "Turret max power", units = "power", min = 0, max = 1, step = 0.05,
                    whileRunning = false, description = "Highest power the turret motor gets, from 0 to 1.")
            public static double MAX_POWER = 0.6;

            // Feedforward (TUNE)
            @KineticTunable(label = "Turret kS", units = "V", min = 0, max = 3, step = 0.01, role = KineticRoles.GAIN,
                    description = "Volts that just overcome friction.")
            public static double KS = 0.1;
            @KineticTunable(label = "Turret kV", units = "V/(deg/s)", min = 0, max = 1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second of turret speed.")
            public static double KV = 0.01;
            @KineticTunable(label = "Turret kA", units = "V/(deg/s^2)", min = 0, max = 0.1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second squared of acceleration.")
            public static double KA = 0.0;

            // Feedback (TUNE)
            @KineticTunable(label = "Turret kP", units = "V/deg", min = 0, max = 2, step = 0.001,
                    role = KineticRoles.GAIN, description = "Volts per degree of angle error.")
            public static double KP = 0.1;
            @KineticTunable(label = "Turret kI", units = "V/(deg*s)", min = 0, max = 1, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree-second of summed error; usually 0.")
            public static double KI = 0.0;
            @KineticTunable(label = "Turret kD", units = "V/(deg/s)", min = 0, max = 0.5, step = 0.0001,
                    role = KineticRoles.GAIN, description = "Volts per degree per second of error change.")
            public static double KD = 0.0;
            @KineticTunable(label = "Turret tolerance", units = "deg", min = 0.1, max = 20, step = 0.1,
                    description = "The turret is at its target within this angle.")
            public static double TOLERANCE_DEG = 1.5;

            // Profile
            @KineticTunable(label = "Turret max velocity", units = "deg/s", min = 1, max = 1000, step = 1,
                    whileRunning = false, description = "Fastest speed a profiled turret move plans for.")
            public static double MAX_VELOCITY = 180.0;
            @KineticTunable(label = "Turret max acceleration", units = "deg/s^2", min = 1, max = 5000, step = 1,
                    whileRunning = false, description = "Fastest speed change a profiled turret move plans for.")
            public static double MAX_ACCELERATION = 480.0;

            // Setpoints
            @KineticTunable(label = "Turret forward", units = "deg", min = -360, max = 360, step = 0.5,
                    role = KineticRoles.SETPOINT, description = "Turret angle that faces the front of the robot.")
            public static double FORWARD_DEG = 0.0;
        }

        /** A roller intake run by one motor or by two continuous-rotation servos, open loop. */
        @KineticTunable(label = "Intake", description = "Roller intake powers, open loop.")
        public static final class Intake {
            private Intake() {
            }

            @KineticTunable(label = "Intake enabled", whileRunning = false,
                    description = "True: Robot builds the intake at INIT; false: the intake is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Intake uses servos", whileRunning = false,
                    description = "True: two continuous-rotation servos turn the rollers; false: one motor does.")
            public static boolean USE_SERVOS = false;
            @KineticTunable(label = "Intake motor direction", whileRunning = false,
                    description = "Flip it if the motor pushes game pieces out on positive power.")
            public static DcMotorSimple.Direction DIRECTION = DcMotorSimple.Direction.FORWARD;
            @KineticTunable(label = "Left servo direction", whileRunning = false,
                    description = "Flip it if the left servo pushes game pieces out on positive power.")
            public static DcMotorSimple.Direction LEFT_SERVO_DIRECTION = DcMotorSimple.Direction.FORWARD;
            @KineticTunable(label = "Right servo direction", whileRunning = false,
                    description = "Flip it if the right servo pushes game pieces out on positive power.")
            public static DcMotorSimple.Direction RIGHT_SERVO_DIRECTION = DcMotorSimple.Direction.REVERSE;
            @KineticTunable(label = "Intake has a piece sensor", whileRunning = false,
                    description = "True: a distance sensor tells when the intake holds a game piece.")
            public static boolean HAS_SENSOR = false;

            // Limits
            @KineticTunable(label = "Intake max power", units = "power", min = 0, max = 1, step = 0.05,
                    whileRunning = false, description = "Highest power the rollers get, from 0 to 1.")
            public static double MAX_POWER = 1.0;
            @KineticTunable(label = "Piece detect distance", units = "cm", min = 0.5, max = 30, step = 0.5,
                    description = "The intake holds a game piece when the sensor reads closer than this.")
            public static double SENSOR_DISTANCE_CM = 4.0;

            // Setpoints (powers from -1 to 1; positive pulls game pieces in)
            @KineticTunable(label = "Intake in power", units = "power", min = -1, max = 1, step = 0.05,
                    description = "Roller power while intaking.")
            public static double IN_POWER = 0.9;
            @KineticTunable(label = "Intake out power", units = "power", min = -1, max = 1, step = 0.05,
                    description = "Roller power while ejecting (negative pushes game pieces out).")
            public static double OUT_POWER = -0.6;
            @KineticTunable(label = "Intake hold power", units = "power", min = -1, max = 1, step = 0.05,
                    description = "Roller power that keeps a held game piece in place; 0 for none.")
            public static double HOLD_POWER = 0.1;
        }

        /** A servo claw with an open and a closed position. */
        @KineticTunable(label = "Claw", description = "Servo claw positions.")
        public static final class Claw {
            private Claw() {
            }

            @KineticTunable(label = "Claw enabled", whileRunning = false,
                    description = "True: Robot builds the claw at INIT; false: the claw is left out.")
            public static boolean ENABLED = false;

            // Hardware
            @KineticTunable(label = "Claw servo reversed", whileRunning = false,
                    description = "True: the servo runs reversed, so every position turns it the other way.")
            public static boolean REVERSED = false;

            // Limits (servo positions from 0 to 1; keep the claw from straining against its stops)
            @KineticTunable(label = "Claw lowest position", units = "position", min = 0, max = 1, step = 0.01,
                    whileRunning = false, description = "Lowest servo position the claw is sent to.")
            public static double MIN_POSITION = 0.0;
            @KineticTunable(label = "Claw highest position", units = "position", min = 0, max = 1, step = 0.01,
                    whileRunning = false, description = "Highest servo position the claw is sent to.")
            public static double MAX_POSITION = 1.0;

            // Profile
            @KineticTunable(label = "Claw move time", units = "s", min = 0, max = 2, step = 0.05,
                    description = "How long the claw takes to open or close; commands wait this long.")
            public static double MOVE_TIME_S = 0.25;

            // Setpoints (MEASURE)
            @KineticTunable(label = "Claw open", units = "position", min = 0, max = 1, step = 0.01,
                    role = KineticRoles.SETPOINT, description = "Servo position with the claw open.")
            public static double OPEN_POSITION = 0.6;
            @KineticTunable(label = "Claw closed", units = "position", min = 0, max = 1, step = 0.01,
                    role = KineticRoles.SETPOINT, description = "Servo position with the claw closed on a game piece.")
            public static double CLOSED_POSITION = 0.3;
        }
    }

    // ------------------------------------------------------------------------------------------------ Vision

    /**
     * The camera and how its AprilTag poses correct the localizer. The camera position uses the FTC SDK's
     * {@code setCameraPose} convention: x right, y forward, and z up from the robot's center on the floor; yaw 0 faces
     * forward and +90 faces left; pitch -90 is a level camera facing forward.
     */
    @KineticTunable(label = "Vision",
            description = "Camera backend, pipeline, webcam size, camera position, and pose fusion.")
    public static final class Vision {
        private Vision() {
        }

        @KineticTunable(label = "Vision enabled", whileRunning = false,
                description = "True: Robot starts the camera at INIT; false: vision is left out.")
        public static boolean ENABLED = false;
        @KineticTunable(label = "Vision backend", whileRunning = false,
                description = "One of limelight (a Limelight 3A), webcam (a USB webcam and the SDK "
                        + "AprilTag code), or auto (the one that is in the configuration).")
        public static String BACKEND = "webcam";
        @KineticTunable(label = "Limelight pipeline", units = "index", min = 0, max = 9, step = 1, whileRunning = false,
                description = "The Limelight pipeline to run (an AprilTag pipeline).")
        public static int PIPELINE = 0;
        @KineticTunable(label = "Webcam width", units = "px", min = 160, max = 1920, step = 1, whileRunning = false,
                description = "The webcam image width; use a size your webcam supports (640 by 480 for most).")
        public static int WEBCAM_WIDTH_PX = 640;
        @KineticTunable(label = "Webcam height", units = "px", min = 120, max = 1080, step = 1, whileRunning = false,
                description = "The webcam image height; use a size your webcam supports (640 by 480 for most).")
        public static int WEBCAM_HEIGHT_PX = 480;

        // Camera position on the robot (MEASURE, or use the Vision page's camera pose helper)
        @KineticTunable(label = "Camera right", units = "in", min = -24, max = 24, step = 0.05, whileRunning = false,
                description = "How far right of the robot's center the camera lens is; left is negative.")
        public static double CAMERA_RIGHT_IN = 0.0;
        @KineticTunable(label = "Camera forward", units = "in", min = -24, max = 24, step = 0.05, whileRunning = false,
                description = "How far forward of the robot's center the camera lens is; behind is negative.")
        public static double CAMERA_FORWARD_IN = 6.0;
        @KineticTunable(label = "Camera height", units = "in", min = 0, max = 24, step = 0.05, whileRunning = false,
                description = "How far above the floor the camera lens is.")
        public static double CAMERA_UP_IN = 8.0;
        @KineticTunable(label = "Camera yaw", units = "deg", min = -180, max = 180, step = 0.5, whileRunning = false,
                description = "Which way the camera points: 0 is forward, 90 is left, and -90 is right.")
        public static double CAMERA_YAW_DEG = 0.0;
        @KineticTunable(label = "Camera pitch", units = "deg", min = -180, max = 180, step = 0.5, whileRunning = false,
                description = "Camera tilt: -90 is level, above -90 tilts up, and below -90 tilts down.")
        public static double CAMERA_PITCH_DEG = -90.0;
        @KineticTunable(label = "Camera roll", units = "deg", min = -180, max = 180, step = 0.5, whileRunning = false,
                description = "Camera rotation around its lens axis: 0 is upright.")
        public static double CAMERA_ROLL_DEG = 0.0;

        // Pose fusion (TUNE on the Vision page)
        @KineticTunable(label = "Pose fusion",
                description = "True: AprilTag poses correct the localizer; false: they are only shown in the app.")
        public static boolean FUSION_ENABLED = false;
        @KineticTunable(label = "Vision position trust", units = "in", min = 0.1, max = 100, step = 0.1,
                description = "Standard deviation of a vision position; smaller trusts vision more.")
        public static double FUSION_XY_STD_DEV_IN = 2.0;
        @KineticTunable(label = "Vision heading trust", units = "deg", min = 0.1, max = 180, step = 0.1,
                description = "Standard deviation of a vision heading; smaller trusts vision more.")
        public static double FUSION_HEADING_STD_DEV_DEG = 5.0;
        // Odometry trust for the pose estimator (its defaults are 1 in and 0.05 rad, which is 2.865 deg); larger
        // values let vision correct the pose more
        @KineticTunable(label = "Odometry position trust", units = "in", min = 0.01, max = 100, step = 0.01,
                description = "Standard deviation of the odometry position one second after a vision fix.")
        public static double FUSION_ODOMETRY_XY_STD_DEV_IN = 1.0;
        @KineticTunable(label = "Odometry heading trust", units = "deg", min = 0.01, max = 180, step = 0.01,
                description = "Standard deviation of the odometry heading one second after a vision fix.")
        public static double FUSION_ODOMETRY_HEADING_STD_DEV_DEG = 2.865;
        @KineticTunable(label = "Max frame age", units = "ms", min = 10, max = 2000, step = 10,
                description = "A vision result older than this is ignored.")
        public static double MAX_FRAME_AGE_MS = 250.0;
    }

    // ------------------------------------------------------------------------------------------------ Field

    /** The field and the default alliance. */
    @KineticTunable(label = "Field", description = "The default alliance.")
    public static final class Field {
        private Field() {
        }

        /**
         * The alliance when nobody picks one: the auto runs for it (KineticAuto.Options.defaultAlliance), and the robot
         * uses it until the match-wide alliance is known (Kinetic.alliance(): a pick in INIT, the app's alliance chip,
         * or the alliance an auto ran for, which TeleOp keeps).
         */
        @KineticTunable(label = "Default alliance", whileRunning = false,
                description = "The alliance when nobody picks one: the auto's, and the robot's until an alliance is "
                        + "picked or an auto runs.")
        public static Alliance ALLIANCE = Alliance.RED;
    }

    // ------------------------------------------------------------------------------------------------ Controls

    /** Deadbands, the operator's gamepad, and the buttons each action uses. docs/CONTROLS.md lists the same buttons. */
    @KineticTunable(label = "Controls",
            description = "Deadbands, the slow-mode trigger, and the button for each action.")
    public static final class Controls {
        private Controls() {
        }

        // Deadbands
        @KineticTunable(label = "Stick deadband", units = "stick", min = 0, max = 0.5, step = 0.01,
                description = "Stick readings closer to center than this count as zero.")
        public static double STICK_DEADBAND = 0.05;
        @KineticTunable(label = "Trigger threshold", units = "trigger", min = 0.05, max = 0.95, step = 0.05,
                description = "A trigger counts as pressed past this reading.")
        public static double TRIGGER_THRESHOLD = 0.5;

        // Driver (always gamepad 1)
        @KineticTunable(label = "Driver: slow mode", whileRunning = false,
                description = "Held: the drive runs at the slow mode scale.")
        public static Button DRIVER_SLOW_MODE = Button.RIGHT_TRIGGER;
        @KineticTunable(label = "Driver: reset heading", whileRunning = false,
                description = "Pressed: the robot's current heading becomes forward for field-centric drive.")
        public static Button DRIVER_RESET_HEADING = Button.BACK;
        @KineticTunable(label = "Driver: field-centric toggle", whileRunning = false,
                description = "Pressed: switches between field-centric and robot-centric drive.")
        public static Button DRIVER_TOGGLE_FIELD_CENTRIC = Button.LEFT_STICK_BUTTON;

        // Operator (gamepad 2, or gamepad 1 when one person drives and operates: then keep the two sets of buttons
        // apart, as the defaults are)
        @KineticTunable(label = "Operator gamepad", units = "gamepad", min = 1, max = 2, step = 1, whileRunning = false,
                description = "The gamepad the operator's buttons are on: 2, or 1 when one driver runs the robot.")
        public static int OPERATOR_GAMEPAD = 2;
        @KineticTunable(label = "Operator: intake", whileRunning = false,
                description = "Pressed: the superstructure goes to its intake state.")
        public static Button OPERATOR_INTAKE = Button.RIGHT_BUMPER;
        @KineticTunable(label = "Operator: eject", whileRunning = false,
                description = "Held: the superstructure ejects the held game piece.")
        public static Button OPERATOR_EJECT = Button.LEFT_BUMPER;
        @KineticTunable(label = "Operator: score", whileRunning = false,
                description = "Pressed: the superstructure goes to its score state.")
        public static Button OPERATOR_SCORE = Button.Y;
        @KineticTunable(label = "Operator: stow", whileRunning = false,
                description = "Pressed: the superstructure goes to its stow state.")
        public static Button OPERATOR_STOW = Button.A;
        @KineticTunable(label = "Operator: rehome", whileRunning = false,
                description = "Held for 1 second: every mechanism stops, then the lift and arm move down to find zero.")
        public static Button OPERATOR_REHOME = Button.DPAD_DOWN;
        @KineticTunable(label = "Operator: turret faces forward", whileRunning = false,
                description = "Held for 1 second while the turret faces forward and stands still: that angle is 0 degrees.")
        public static Button OPERATOR_TURRET_ZERO = Button.DPAD_UP;
    }

    // ------------------------------------------------------------------------------------------------ Auto

    /**
     * The auto to run when nobody picks one, in the app or (in competition mode) with gamepad 1 during INIT. The app's
     * auto chooser also starts on it. The alliance to run when nobody picks one is {@link Field#ALLIANCE}.
     */
    @KineticTunable(label = "Auto", description = "The auto to run when nobody picks one.")
    public static final class Auto {
        private Auto() {
        }

        @KineticTunable(label = "Default auto",
                description = "The Auto Builder auto to run when nobody picks one; empty runs the first auto.")
        public static String DEFAULT_AUTO = "";
        @KineticTunable(label = "Command time limit", units = "s", min = 0.5, max = 30, step = 0.5,
                description = "In an auto, the intake, score, stow, and eject commands stop waiting after this long.")
        public static double COMMAND_TIMEOUT_S = 5.0;
    }
}
