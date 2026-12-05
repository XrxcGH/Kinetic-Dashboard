package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro2.Pose;

/** A follower with a pose and a path but no closest-point member: no target, one log line. */
public class FollowerNoTarget {
    public Object path = new Object();

    public Pose getPose() {
        return new Pose(1, 2, 0.3);
    }

    public Object getCurrentPath() {
        return path;
    }
}
