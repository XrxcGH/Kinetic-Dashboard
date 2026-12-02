package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code AprilTagDetection}: abstract, no {@code id} (it moved to the single detection). */
public abstract class AprilTagDetection {
    public final AprilTagPoseFtc ftcPose;
    public final Object rawPose;
    public final Pose3D robotPose;
    public final long frameAcquisitionNanoTime;
    public final DistanceUnit distanceUnit;

    public AprilTagDetection(AprilTagPoseFtc ftcPose, Object rawPose, Pose3D robotPose, long frameAcquisitionNanoTime,
            DistanceUnit distanceUnit) {
        this.ftcPose = ftcPose;
        this.rawPose = rawPose;
        this.robotPose = robotPose;
        this.frameAcquisitionNanoTime = frameAcquisitionNanoTime;
        this.distanceUnit = distanceUnit;
    }
}
