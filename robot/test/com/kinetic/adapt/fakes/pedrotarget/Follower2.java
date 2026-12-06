package com.kinetic.adapt.fakes.pedrotarget;

import com.kinetic.adapt.fakes.pedro2.Pose;

/**
 * Fake of a Pedro 2.x {@code Follower}: {@code getClosestPose()} returns a {@link PathPoint}, and
 * {@code getClosestPointHeadingGoal()} gives the heading the follower drives to.
 */
public class Follower2 {
    public Object path;
    public PathPoint closest = new PathPoint(new Pose(50, 60, 0));
    public double headingGoal = 1.25;

    public Pose getPose() {
        return new Pose(1, 2, 0.3);
    }

    public Object getCurrentPath() {
        return path;
    }

    public PathPoint getClosestPose() {
        return closest;
    }

    public double getClosestPointHeadingGoal() {
        return headingGoal;
    }
}
