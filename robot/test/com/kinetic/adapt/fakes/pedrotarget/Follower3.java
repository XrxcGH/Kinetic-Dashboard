package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro3.Pose;

/** Fake of a Pedro 3 {@code Follower} with {@code closestPose()} returning a Pose (Pedro core 3.x member names). */
public class Follower3 {
    public Pose pose = new Pose(10, 20, 0);
    public Pose closest = new Pose(30, 40, 0.5);
    public Object path;

    public Pose pose() {
        return pose;
    }

    public Object currentPath() {
        return path;
    }

    public Pose closestPose() {
        return closest;
    }
}
