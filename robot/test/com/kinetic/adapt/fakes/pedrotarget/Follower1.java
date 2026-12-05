package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro1.Pose;

/** Fake of a Pedro 1.x {@code Follower}: {@code getClosestPose()} returns a Pose (getX, getY, getHeading). */
public class Follower1 {
    public Object path;

    public Pose getPose() {
        return new Pose();
    }

    public Object getCurrentPath() {
        return path;
    }

    public Pose getClosestPose() {
        return new Pose();
    }
}
