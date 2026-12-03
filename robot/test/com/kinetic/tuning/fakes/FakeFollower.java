package com.kinetic.tuning.fakes;

/** A team follower with setters and getters, built by a static factory (synthetic). */
public final class FakeFollower {
    public final FakeHardwareMap hardwareMap;
    private double xVelocity = 50;
    public double offsetX, offsetY;
    public boolean enabled = true;

    public FakeFollower(FakeHardwareMap hw) {
        hardwareMap = hw;
    }

    public void setXVelocity(double v) {
        xVelocity = v;
    }

    public double getXVelocity() {
        return xVelocity;
    }

    public void setOffsets(double x, double y) {
        offsetX = x;
        offsetY = y;
    }

    public void setEnabled(boolean on) {
        enabled = on;
    }

    public double scale(double v) {
        return v * 2;
    }
}
