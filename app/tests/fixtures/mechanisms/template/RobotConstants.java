package org.firstinspires.ftc.teamcode;

import com.kinetic.KineticRoles;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotorSimple;

/**
 * Test fixture: the Kinetic FTC Template's RobotConstants.java (template main 2e770b5), trimmed to the Mechanisms
 * section and its imports. Generic template values only.
 */
@KineticTunable(label = "Robot constants", description = "Every value the team changes, in one file.")
public final class RobotConstants {
    private RobotConstants() {
    }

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
                    role = KineticRoles.SETPOINT, description = "Wheel speed between shots.")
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

            // Geometry (MEASURE; the turret must face forward at INIT, which is 0 degrees)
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
}
