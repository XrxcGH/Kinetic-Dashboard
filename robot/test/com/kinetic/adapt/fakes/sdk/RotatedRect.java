package com.kinetic.adapt.fakes.sdk;

/** Stand-in for OpenCV {@code org.opencv.core.RotatedRect}: public {@code center}, {@code size}, {@code angle}. */
public class RotatedRect {
    public Point center;
    public Size size;
    public double angle;

    public RotatedRect(Point center, Size size, double angle) {
        this.center = center;
        this.size = size;
        this.angle = angle;
    }
}
