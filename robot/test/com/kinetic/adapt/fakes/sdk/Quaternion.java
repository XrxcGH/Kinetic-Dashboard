package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code Quaternion} (RobotCore 12.0.0): public float {@code w, x, y, z}. */
public class Quaternion {
    public float w;
    public float x;
    public float y;
    public float z;
    public long acquisitionTime;

    /** The identity rotation. */
    public Quaternion() {
        this(1, 0, 0, 0, 0);
    }

    public Quaternion(float w, float x, float y, float z, long acquisitionTime) {
        this.w = w;
        this.x = x;
        this.y = y;
        this.z = z;
        this.acquisitionTime = acquisitionTime;
    }
}
