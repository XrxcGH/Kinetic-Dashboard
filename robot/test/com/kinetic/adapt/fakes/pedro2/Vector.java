package com.kinetic.adapt.fakes.pedro2;

/** Fake of Pedro 2 {@code Vector}: getXComponent(), getYComponent(), and getTheta() (the direction, not omega). */
public class Vector {
    private final double x, y;

    public Vector(double x, double y) {
        this.x = x;
        this.y = y;
    }

    public double getXComponent() {
        return x;
    }

    public double getYComponent() {
        return y;
    }

    public double getTheta() {
        return Math.atan2(y, x);
    }

    public double getMagnitude() {
        return Math.hypot(x, y);
    }
}
