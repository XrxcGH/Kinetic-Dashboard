package com.kinetic.adapt.fakes.rr;

/** Fake of the 2024 Road Runner quickstart {@code MecanumDrive}: public final field localizer. */
public final class MecanumDrive {
    public final PinpointLocalizer localizer = new PinpointLocalizer();
    public int updates;

    public PoseVelocity2d updatePoseEstimate() {
        updates++;
        return localizer.update();
    }
}
