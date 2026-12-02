package com.kinetic.adapt.fakes.rr;

/** Fake of Road Runner 1.0 {@code PoseVelocity2d}: fields linearVel (Vector2d) and angVel. */
public final class PoseVelocity2d {
    public final Vector2d linearVel;
    public final double angVel;

    public PoseVelocity2d(Vector2d linearVel, double angVel) {
        this.linearVel = linearVel;
        this.angVel = angVel;
    }
}
