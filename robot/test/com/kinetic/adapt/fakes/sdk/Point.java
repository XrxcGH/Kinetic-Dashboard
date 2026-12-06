package com.kinetic.adapt.fakes.sdk;

/** Stand-in for OpenCV {@code org.opencv.core.Point}: public {@code x}, {@code y}. */
public class Point {
    public double x, y;

    public Point(double x, double y) {
        this.x = x;
        this.y = y;
    }
}
