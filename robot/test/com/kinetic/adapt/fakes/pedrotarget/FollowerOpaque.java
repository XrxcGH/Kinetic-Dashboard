package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro2.Pose;

/** A follower whose {@code getClosestPose()} returns an object Kinetic cannot read as a pose. */
public class FollowerOpaque {
    public Object path = new Object();

    public Pose getPose() {
        return new Pose(1, 2, 0.3);
    }

    public Object getCurrentPath() {
        return path;
    }

    public OpaquePoint getClosestPose() {
        return new OpaquePoint();
    }
}
