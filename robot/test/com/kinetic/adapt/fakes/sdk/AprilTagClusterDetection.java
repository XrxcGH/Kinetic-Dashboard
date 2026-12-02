package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code AprilTagClusterDetection}: no id. */
public class AprilTagClusterDetection extends AprilTagDetection {
    public final int percentClusterFound;

    public AprilTagClusterDetection(int percent, AprilTagPoseFtc ftcPose, long stamp, DistanceUnit unit) {
        super(ftcPose, null, null, stamp, unit);
        this.percentClusterFound = percent;
    }
}
