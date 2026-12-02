package com.kinetic.adapt.fakes.ftclib;

/**
 * Synthetic FTCLib-shaped motor wrapper: the SDK motor in the public field {@code motor}, {@code set(double)} and
 * {@code get()} (which Kinetic must never call), its own encoder position, and {@code getCorrectedVelocity()}. No
 * getPower(), setPower(double), or public getVelocity().
 */
public class Motor {
    public SdkMotor motor;
    public int getCalls, setCalls;

    public Motor() {
    }

    public Motor(SdkMotor motor) {
        this.motor = motor;
    }

    public double get() {
        getCalls++;
        throw new IllegalStateException("get() must never be called");
    }

    public void set(double output) {
        setCalls++;
        throw new IllegalStateException("set(double) must never be called");
    }

    public int getCurrentPosition() {
        return motor.getCurrentPosition() + 1000; // the wrapper's encoder offset, so the test can tell them apart
    }

    public double getCorrectedVelocity() {
        return motor.getVelocity() * 2;
    }
}
