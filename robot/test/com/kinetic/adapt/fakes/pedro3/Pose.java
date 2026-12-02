package com.kinetic.adapt.fakes.pedro3;

/** Fake of Pedro 3 {@code com.pedropathing.math.Pose}: methods x(), y(), heading(); private fields. */
public class Pose {
    private final double x, y, heading;

    public Pose(double x, double y, double heading) {
        this.x = x;
        this.y = y;
        this.heading = heading;
    }

    public double x() {
        return x;
    }

    public double y() {
        return y;
    }

    public double heading() {
        return heading;
    }

    public Pose withX(double nx) {
        return new Pose(nx, y, heading);
    }
}
