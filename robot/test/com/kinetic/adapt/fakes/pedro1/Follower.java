package com.kinetic.adapt.fakes.pedro1;

/** Fake of Pedro 1 {@code Follower}: no angular velocity getter. */
public class Follower {
    public Path path = new Path();

    public Pose getPose() {
        return new Pose();
    }

    public Vector getVelocity() {
        return new Vector();
    }

    public Path getCurrentPath() {
        return path;
    }
}
