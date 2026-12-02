package com.kinetic.adapt.fakes.rr;

/** Fake of Road Runner 1.0 {@code Pose2d}: public final fields position and heading. */
public final class Pose2d {
    public final Vector2d position;
    public final Rotation2d heading;

    public Pose2d(double x, double y, double heading) {
        this.position = new Vector2d(x, y);
        this.heading = Rotation2d.exp(heading);
    }
}
