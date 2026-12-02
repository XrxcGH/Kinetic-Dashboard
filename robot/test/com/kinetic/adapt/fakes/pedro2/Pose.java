package com.kinetic.adapt.fakes.pedro2;

/** Fake of Pedro 2 {@code com.pedropathing.geometry.Pose}: getX(), getY(), getHeading(). */
public class Pose {
    private final double x, y, heading;

    public Pose(double x, double y, double heading) {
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
