package com.kinetic.adapt.fakes.pedro3;

/** Fake of Pedro 3 {@code AtomicPath} (a concrete Path subclass: get(double) is inherited). */
public class AtomicPath extends Path {
    @Override
    public double heading(double t) {
        return 0.5 * t;
    }
}
