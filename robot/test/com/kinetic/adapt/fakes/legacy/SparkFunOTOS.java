package com.kinetic.adapt.fakes.legacy;

/** Fake of an OTOS driver without getPosVelAcc and without unit getters (inches and degrees assumed). */
public class SparkFunOTOS {
    public static class Pose2D {
        public double x, y, h;

        public Pose2D(double x, double y, double h) {
            this.x = x;
            this.y = y;
            this.h = h;
        }
    }

    public Pose2D getPosition() {
        return new Pose2D(10, 20, 180);
    }

    public Pose2D getVelocity() {
        return new Pose2D(1, 2, 90);
    }
}
