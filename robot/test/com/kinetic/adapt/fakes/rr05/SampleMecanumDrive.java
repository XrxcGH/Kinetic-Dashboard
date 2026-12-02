package com.kinetic.adapt.fakes.rr05;

/** Fake of a Road Runner 0.5 {@code SampleMecanumDrive}: getPoseEstimate(), update() (counted). */
public class SampleMecanumDrive {
    public int updates;

    public Pose2d getPoseEstimate() {
        return new Pose2d(3, 4, 0.5);
    }

    public void update() {
        updates++;
    }
}
