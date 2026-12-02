package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code VectorF} (RobotCore 12.0.0): protected {@code data}, public {@code getData()}. */
public class VectorF {
    protected float[] data;

    public VectorF(float... data) {
        this.data = data;
    }

    public float[] getData() {
        return data;
    }

    public int length() {
        return data.length;
    }

    public float get(int i) {
        return data[i];
    }
}
