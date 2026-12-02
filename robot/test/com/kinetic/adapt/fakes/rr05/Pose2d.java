package com.kinetic.adapt.fakes.rr05;

/** Fake of Road Runner 0.5 {@code Pose2d}: getX(), getY(), getHeading() (private Kotlin fields). */
public final class Pose2d {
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
}
