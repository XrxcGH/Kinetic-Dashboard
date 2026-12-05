package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro2.Pose;

/** Fake of Pedro 2.x {@code PathPoint}: a t value and a Pose, read through {@code getPose()}. */
public class PathPoint {
    public final double tValue = 0.5;
    private final Pose pose;

    public PathPoint(Pose pose) {
        this.pose = pose;
    }

    public Pose getPose() {
        return pose;
    }
}
