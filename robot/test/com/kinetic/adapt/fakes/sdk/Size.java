package com.kinetic.adapt.fakes.sdk;

/** Stand-in for OpenCV {@code org.opencv.core.Size}: public {@code width}, {@code height}. */
public class Size {
    public double width, height;

    public Size(double width, double height) {
        this.width = width;
        this.height = height;
    }
}
