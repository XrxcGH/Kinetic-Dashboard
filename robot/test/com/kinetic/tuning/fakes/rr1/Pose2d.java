package com.kinetic.tuning.fakes.rr1;

/** Road Runner 1.0's Pose2d shape (synthetic): a position and a rotation, with the (x, y, heading) constructor. */
public final class Pose2d {
    public final Vector2d position;
    public final Rotation2d heading;

    public Pose2d(Vector2d position, Rotation2d heading) {
        this.position = position;
        this.heading = heading;
    }

    public Pose2d(double x, double y, double heading) {
        this(new Vector2d(x, y), Rotation2d.exp(heading));
    }
}
