package com.kinetic.sim;

/**
 * Simulator constants shaped like the team's BioBuzzConstants (same group and field names), so dashboard tunables look
 * real. Unlike the team file most fields are not final here, so they can be tuned live; Hardware names stay
 * {@code static final} to show read-only fields. Tuned values change the simulated robot's behavior.
 */
public final class BioBuzzConstants {
    private BioBuzzConstants() {
    }

    /** "Group.NAME" of each constant still marked ADD (final array: editable in place). */
    public static final String[] PLACEHOLDERS = {"Robot.INTAKE_REACH_IN", "Shooter.SHOT_TABLE", "Auto.SETTLE_SEC"};

    public static final class Hardware {
        private Hardware() {
        }

        public static final String FRONT_LEFT_MOTOR = "frontLeft";
        public static final String BACK_LEFT_MOTOR = "backLeft";
        public static final String FRONT_RIGHT_MOTOR = "frontRight";
        public static final String BACK_RIGHT_MOTOR = "backRight";
        public static final String PINPOINT = "pinpoint";
        public static final String IMU = "imu";
        public static final String FLYWHEEL = "flywheel";
        public static final String FEEDER = "feeder";
        public static final String INTAKE_MOTOR = "intakeMotor";
        public static final String LEFT_INTAKE_SERVO = "servoLeft";
        public static final String RIGHT_INTAKE_SERVO = "servoRight";
        public static final String LIMELIGHT = "limelight";
    }

    public static final class Robot {
        private Robot() {
        }

        /** FIXED: robot length (in). */
        public static double LENGTH_IN = 17.5;
        /** FIXED: robot width (in). */
        public static double WIDTH_IN = 16.0;
        /** ADD: intake reach in front of the bumper (in). */
        public static double INTAKE_REACH_IN = 4.0;
        /** TUNE: maximum drive speed (in/s). */
        public static double MAX_SPEED_IN_PER_SEC = 55.0;
        /** TUNE: maximum turn rate (deg/s). */
        public static double MAX_TURN_DEG_PER_SEC = 220.0;
    }

    public static final class Auto {
        private Auto() {
        }

        /** FIXED: the AUTONOMOUS period lasts 30 s (static final: read-only). */
        public static final double AUTO_DURATION_SEC = 30.0;
        /** TUNE: cruise speed along the route (in/s). */
        public static double CRUISE_SPEED_IN_PER_SEC = 32.0;
        /** TUNE: settle time at each shooting pose (s). */
        public static double SETTLE_SEC = 0.4;
        /** TUNE: number of laps of the demo route. */
        public static int LAPS = 2;
    }

    public static final class Shooter {
        private Shooter() {
        }

        public enum ShotCountMode {
            TIMED, DIP, HYBRID
        }

        public enum FeedMode {
            CONTINUOUS, GATED_PER_BALL
        }

        /** TUNE: flywheel speed for the manual launch (right trigger) (ticks/s). */
        public static int MANUAL_TARGET_TPS = 1200;
        /** TUNE: the manual launch feeds only once the flywheel is faster than this (ticks/s). */
        public static int MANUAL_MIN_TPS = 950;
        /** ADD: flywheel speed (ticks/s) by distance (in): {distance_in, velocity_tps}, sorted. */
        public static final double[][] SHOT_TABLE = {{30.0, 1150.0}, {39.0, 1200.0}, {44.0, 1250.0}};
        public static boolean FLYWHEEL_APPLY_PIDF = true;
        /** TUNE: higher P = faster spin-up (the simulated time constant scales with 40 / P). */
        public static double FLYWHEEL_PIDF_P = 40.0;
        public static double FLYWHEEL_PIDF_I = 0.0;
        public static double FLYWHEEL_PIDF_D = 0.0;
        /** TUNE: feedforward; 12.5 is right for the simulated motor, other values leave a steady-state error. */
        public static double FLYWHEEL_PIDF_F = 12.5;
        /** TUNE: idle speed between volleys (ticks/s). */
        public static double FLYWHEEL_IDLE_TPS = 0.0;
        public static double AT_SPEED_BELOW_FRAC = 0.06;
        public static double AT_SPEED_ABOVE_FRAC = 0.06;
        public static double AT_SPEED_FLOOR_TPS = 20.0;
        /** VERIFY: feeder power while pushing a ball. */
        public static double FEEDER_FORWARD_POWER = 0.3;
        public static ShotCountMode SHOT_COUNT_MODE = ShotCountMode.HYBRID;
        public static FeedMode FEED_MODE = FeedMode.GATED_PER_BALL;
        /** TUNE: speed dip per ball (fraction of target). */
        public static double SHOT_DIP_FRAC = 0.05;
        /** TUNE: seconds between balls while feeding. */
        public static double FEED_SECONDS_PER_SHOT = 0.5;
    }

    public static final class Vision {
        private Vision() {
        }

        public enum CameraSpaceConvention {
            OPENCV_RIGHT_DOWN_FORWARD, FTC_X_RIGHT_Y_UP
        }

        public static final String DEVICE_NAME = "limelight";
        public static CameraSpaceConvention CAMERA_SPACE_CONVENTION = CameraSpaceConvention.OPENCV_RIGHT_DOWN_FORWARD;
        /** VERIFY: the camera is mounted upside down; true flips tx/ty. */
        public static boolean CAMERA_RESULTS_ROLLED_180 = true;
        public static double CAMERA_FORWARD_IN = -3.655;
        public static double CAMERA_LEFT_IN = 0.0;
        public static double CAMERA_HEIGHT_IN = 14.25;
        /** VERIFY: camera yaw relative to the robot (deg); 180 = looking backward. */
        public static double CAMERA_YAW_DEG = 180.0;
        public static double CAMERA_PITCH_UP_DEG = 40.0;
        /** TUNE: per-axis pipeline exposure, as an int[] example. */
        public static int[] PIPELINE_EXPOSURE = {1200, 800};
    }
}
