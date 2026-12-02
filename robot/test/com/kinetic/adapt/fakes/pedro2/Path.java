package com.kinetic.adapt.fakes.pedro2;

/** Fake of Pedro 2 {@code Path}: getPoint(double t) returns a Pose. */
public class Path {
    public Pose getPoint(double t) {
        return new Pose(t * 10, t * 20, 0);
    }
}
