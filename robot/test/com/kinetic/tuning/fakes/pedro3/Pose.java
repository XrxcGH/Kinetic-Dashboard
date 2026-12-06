package com.kinetic.tuning.fakes.pedro3;

/** A pose shaped like Pedro Pathing 3's (synthetic): inches and radians, read through x(), y(), and heading(). */
public class Pose {
    private final double x, y, heading;

    public Pose(double x, double y, double heading) {
        this.x = x;
        this.y = y;
        this.heading = heading;
    }

    public Pose(double x, double y) {
        this(x, y, 0);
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
}
