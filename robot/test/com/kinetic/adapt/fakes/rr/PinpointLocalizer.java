package com.kinetic.adapt.fakes.rr;

/** Fake of a Road Runner 1.0 quickstart localizer: getPose(), setPose(), update() (counted). */
public class PinpointLocalizer {
    public Pose2d pose = new Pose2d(-24, 48, Math.PI);
    public int updates, setPoses;

    public Pose2d getPose() {
        return pose;
    }

    public void setPose(Pose2d p) {
        setPoses++;
        pose = p;
    }

    public PoseVelocity2d update() {
        updates++;
        return new PoseVelocity2d(new Vector2d(0, 0), 0);
    }
}
