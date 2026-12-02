package com.kinetic.adapt.fakes.pedro3;

/** Fake of Pedro 3 {@code com.pedropathing.paths.Path}: get(double t) and the heading(double) overload. */
public abstract class Path {
    public abstract double heading(double t);

    public Pose get(double t) {
        return new Pose(10 + 100 * t, 20 + 50 * t, heading(t));
    }
}
