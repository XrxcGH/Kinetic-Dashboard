package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of the full SDK 12 {@code AprilTagClusterDetection} (javap 12.0.0): {@code percentClusterFound} and
 * {@code metadata} (an {@code AprilTagClusterMetadata}, or any object to test other shapes); no id and no decision
 * margin.
 */
public class AprilTagClusterDetectionMeta extends AprilTagDetection {
    public final int percentClusterFound;
    public final Object metadata;

    public AprilTagClusterDetectionMeta(int percentClusterFound, Object metadata, AprilTagPoseFtc ftcPose,
            Pose3D robotPose, long stamp, DistanceUnit unit) {
        super(ftcPose, null, robotPose, stamp, unit);
        this.percentClusterFound = percentClusterFound;
        this.metadata = metadata;
    }
}
