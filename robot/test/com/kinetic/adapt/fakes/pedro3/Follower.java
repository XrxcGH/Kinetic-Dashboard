package com.kinetic.adapt.fakes.pedro3;

/** Fake of Pedro 3 {@code com.pedropathing.follower.Follower} with call counters for side-effect methods. */
public class Follower {
    public Pose pose = new Pose(72, 36, Math.PI / 2);
    public Velocity velocity = new Velocity(5, -3, 0.25);
    public Path path;
    public int updates, follows, setPoses;

    public Pose pose() {
        return pose;
    }

    public Velocity velocity() {
        return velocity;
    }

    public Path currentPath() {
        return path;
    }

    public boolean isBusy() {
        return path != null;
    }

    public void update() {
        updates++;
    }

    public void followPath(Path p) {
        follows++;
    }

    public void setPose(Pose p) {
        setPoses++;
    }
}
