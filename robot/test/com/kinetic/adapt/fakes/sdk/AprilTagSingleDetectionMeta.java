package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of the full SDK 12 {@code AprilTagSingleDetection} (javap 12.0.0) with its {@code metadata} and a settable
 * {@code decisionMargin}; {@code corners} and {@code center} (OpenCV points) are left out. The older
 * {@link AprilTagSingleDetection} fake has no {@code metadata} field and stands for SDKs without one.
 */
public class AprilTagSingleDetectionMeta extends AprilTagDetection {
    public final int id;
    public final int hamming;
    public final float decisionMargin;
    public final AprilTagMetadata metadata;

    public AprilTagSingleDetectionMeta(int id, float decisionMargin, AprilTagMetadata metadata, AprilTagPoseFtc ftcPose,
            Pose3D robotPose, long stamp, DistanceUnit unit) {
        super(ftcPose, null, robotPose, stamp, unit);
        this.id = id;
        this.hamming = 0;
        this.decisionMargin = decisionMargin;
        this.metadata = metadata;
    }
}
