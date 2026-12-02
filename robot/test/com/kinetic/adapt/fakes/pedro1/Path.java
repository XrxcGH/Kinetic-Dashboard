package com.kinetic.adapt.fakes.pedro1;

/** Fake of Pedro 1 {@code Path}: getPoint(double t) returns a Point. */
public class Path {
    public Point getPoint(double t) {
        return new Point(100 * t, 0);
    }
}
