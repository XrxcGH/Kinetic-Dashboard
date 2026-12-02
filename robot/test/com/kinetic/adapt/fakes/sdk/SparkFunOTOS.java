package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of SDK 12 {@code com.qualcomm.hardware.sparkfun.SparkFunOTOS}: nested {@code Pose2D} (fields x, y, h),
 * getPosVelAcc, getPosition, getVelocity, getLinearUnit, getAngularUnit; counts reads and side-effect calls.
 */
public class SparkFunOTOS {
    public static class Pose2D {
        public double x, y, h;

        public Pose2D() {
        }

        public Pose2D(double x, double y, double h) {
            this.x = x;
            this.y = y;
            this.h = h;
        }
    }

    public DistanceUnit linear = DistanceUnit.METER;
    public AngleUnit angular = AngleUnit.DEGREES;
    public Pose2D pos = new Pose2D(1, -0.5, 90), vel = new Pose2D(0.1, 0.2, 30);
    public int bursts, positionReads, setPositions, resets;

    public DistanceUnit getLinearUnit() {
        return linear;
    }

    public AngleUnit getAngularUnit() {
        return angular;
    }

    public Pose2D getPosition() {
        positionReads++;
        return new Pose2D(pos.x, pos.y, pos.h);
    }

    public Pose2D getVelocity() {
        return new Pose2D(vel.x, vel.y, vel.h);
    }

    public void getPosVelAcc(Pose2D p, Pose2D v, Pose2D a) {
        bursts++;
        p.x = pos.x;
        p.y = pos.y;
        p.h = pos.h;
        v.x = vel.x;
        v.y = vel.y;
        v.h = vel.h;
        a.x = 0;
        a.y = 0;
        a.h = 0;
    }

    public void setPosition(Pose2D p) {
        setPositions++;
    }

    public void resetTracking() {
        resets++;
    }
}
