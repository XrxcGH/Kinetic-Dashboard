package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code Position}: public fields unit, x, y, z. */
public class Position {
    public DistanceUnit unit;
    public double x, y, z;
    public long acquisitionTime;

    public Position(DistanceUnit unit, double x, double y, double z, long acquisitionTime) {
        this.unit = unit;
        this.x = x;
        this.y = y;
        this.z = z;
        this.acquisitionTime = acquisitionTime;
    }
}
