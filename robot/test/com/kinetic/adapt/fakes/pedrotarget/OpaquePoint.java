package com.kinetic.adapt.fakes.pedrotarget;

/** A closest-point object with no x, y, getPose(), or pose(): the target is skipped and logged once. */
public class OpaquePoint {
    public double tValue() {
        return 0.5;
    }
}
