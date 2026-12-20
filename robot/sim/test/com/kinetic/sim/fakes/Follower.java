// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Pedro Pathing 3's Follower (synthetic): built from the configs, with the setters Drive Tuning's live
 * apply may call through the {@code follower} root, and a count of how many were built.
 */
public final class Follower {
    public static int built;

    public final HardwareMap hardwareMap;
    public final ForesightConfig foresight;
    public final MecanumConfig drivetrain;
    public final PinpointConfig localizer;
    private double xVelocity, yVelocity;
    private boolean teleopDrive;

    public Follower(HardwareMap hardwareMap, ForesightConfig foresight, MecanumConfig drivetrain, PinpointConfig localizer) {
        built++;
        this.hardwareMap = hardwareMap;
        this.foresight = foresight;
        this.drivetrain = drivetrain;
        this.localizer = localizer;
        // reading the configs runs their checks, as the library's constructors do
        xVelocity = foresight.maxAchievableForwardVelocity.get();
        yVelocity = foresight.maxAchievableStrafeVelocity.get();
        drivetrain.powerThreshold.get();
        localizer.xPodOffset.get();
        if (hardwareMap != null) hardwareMap.get(GoBildaPinpointDriver.class, localizer.hardwareMapName.get());
    }

    public void setXVelocity(double v) {
        xVelocity = v;
    }

    public double getXVelocity() {
        return xVelocity;
    }

    public void setYVelocity(double v) {
        yVelocity = v;
    }

    public double getYVelocity() {
        return yVelocity;
    }

    public void startTeleopDrive() {
        teleopDrive = true;
    }

    public boolean isTeleopDrive() {
        return teleopDrive;
    }
}
