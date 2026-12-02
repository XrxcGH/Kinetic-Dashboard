package com.kinetic.adapt.fakes.ftclib;

/**
 * Synthetic SolversLib-shaped motor: {@code getRawPower()}, a non-public {@code getVelocity()}, a public
 * {@code getCorrectedVelocity()}, its own position, and {@code get()} (which Kinetic must never call). No inner field.
 */
public class SolversMotor {
    public int getCalls;

    public double get() {
        getCalls++;
        throw new IllegalStateException("get() must never be called");
    }

    public double getRawPower() {
        return -0.4;
    }

    protected double getVelocity() {
        throw new IllegalStateException("not public; must not be read");
    }

    public double getCorrectedVelocity() {
        return 640;
    }

    public int getCurrentPosition() {
        return 77;
    }
}
