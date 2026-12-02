package com.kinetic.adapt.fakes.pedro2;

/** Fake of Pedro 2 {@code Follower}: getPose(), getVelocity(), getAngularVelocity(), getCurrentPath(). */
public class Follower {
    public Path path = new Path();
    public int updates;

    public Pose getPose() {
        return new Pose(1, 2, 0.3);
    }

    public Vector getVelocity() {
        return new Vector(3, 4);
    }

    public double getAngularVelocity() {
        return 0.7;
    }

    public Path getCurrentPath() {
        return path;
    }

    public boolean isBusy() {
        return true;
    }

    public void update() {
        updates++;
    }
}
