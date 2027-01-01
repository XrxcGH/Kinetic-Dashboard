package com.kinetic.adapt.fakes.ftclib;

/**
 * Synthetic odometry with the member names FTCLib's {@code Odometry} uses (written for these tests, only the names are the library's):
 * {@code getPose()} returns a {@link Pose2d} with {@code getX()}, {@code getY()}, {@code getHeading()} (radians), and
 * {@code getRotation()}. {@link Meters} is the WPILib-style shape whose {@code getPoseMeters()} returns a
 * {@link RotationOnlyPose} (heading only through {@code getRotation().getRadians()}). {@code updatePose()} counts its
 * calls, so a test can check Kinetic never calls it.
 */
public class Odometry {
    /** A pose: x and y in the odometry's own unit, heading in radians. */
    public static class Pose2d {
        private final double x, y, heading;

        public Pose2d(double x, double y, double heading) {
            this.x = x;
            this.y = y;
            this.heading = heading;
        }

        public double getX() {
            return x;
        }

        public double getY() {
            return y;
        }

        public double getHeading() {
            return heading;
        }

        public Rotation2d getRotation() {
            return new Rotation2d(heading);
        }
    }

    /** A rotation: {@code getRadians()} and {@code getDegrees()}. */
    public static class Rotation2d {
        private final double radians;

        public Rotation2d(double radians) {
            this.radians = radians;
        }

        public double getRadians() {
            return radians;
        }

        public double getDegrees() {
            return Math.toDegrees(radians);
        }
    }

    /** A pose with no {@code getHeading()}: its heading comes from {@code getRotation()}. */
    public static class RotationOnlyPose {
        private final double x, y;
        private final Rotation2d rotation;

        public RotationOnlyPose(double x, double y, double radians) {
            this.x = x;
            this.y = y;
            this.rotation = new Rotation2d(radians);
        }

        public double getX() {
            return x;
        }

        public double getY() {
            return y;
        }

        public Rotation2d getRotation() {
            return rotation;
        }
    }

    /** WPILib-style odometry: {@code getPoseMeters()} only. */
    public static class Meters {
        public RotationOnlyPose pose = new RotationOnlyPose(0, 0, 0);

        public RotationOnlyPose getPoseMeters() {
            return pose;
        }
    }

    public Pose2d pose = new Pose2d(0, 0, 0);
    public int updateCalls;

    public Pose2d getPose() {
        return pose;
    }

    public void updatePose() {
        updateCalls++;
    }
}
