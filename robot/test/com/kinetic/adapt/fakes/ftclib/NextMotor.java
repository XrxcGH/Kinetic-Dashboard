package com.kinetic.adapt.fakes.ftclib;

/** Synthetic NextFTC-shaped motor: takes power through {@code setThrottle(double)} only. */
public class NextMotor {
    public double throttle = Double.NaN;
    public int calls;

    public void setThrottle(double t) {
        calls++;
        throttle = t;
    }
}
