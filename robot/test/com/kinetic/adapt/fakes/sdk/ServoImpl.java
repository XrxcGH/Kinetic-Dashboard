package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code ServoImpl}: getPosition() only. */
public class ServoImpl {
    public double getPosition() {
        return 0.25;
    }

    public void setPosition(double p) {
    }
}
