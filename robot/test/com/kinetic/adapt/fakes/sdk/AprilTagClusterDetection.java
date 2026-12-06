package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of SDK 12 {@code AprilTagClusterDetection}: {@code percentClusterFound} and {@code metadata}
 * ({@code AprilTagClusterMetadata}, null from the short constructor); no id and no decision margin.
 */
public class AprilTagClusterDetection extends AprilTagDetection {
    public final int percentClusterFound;
    public final AprilTagClusterMetadata metadata;

    public AprilTagClusterDetection(int percent, AprilTagPoseFtc ftcPose, long stamp, DistanceUnit unit) {
        this(percent, null, ftcPose, null, null, stamp, unit);
    }

    /** With metadata, an {@code AprilTagPoseRaw}, and a robot pose. */
    public AprilTagClusterDetection(int percent, AprilTagClusterMetadata metadata, AprilTagPoseFtc ftcPose,
            AprilTagPoseRaw rawPose, Pose3D robotPose, long stamp, DistanceUnit unit) {
        super(ftcPose, rawPose, robotPose, stamp, unit);
        this.percentClusterFound = percent;
        this.metadata = metadata;
    }
}
