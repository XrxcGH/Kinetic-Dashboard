package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code AprilTagSingleDetection}: public final int id. */
public class AprilTagSingleDetection extends AprilTagDetection {
    public final int id;
    public final int hamming;
    public final float decisionMargin;

    public AprilTagSingleDetection(int id, AprilTagPoseFtc ftcPose, Pose3D robotPose, long stamp, DistanceUnit unit) {
        this(id, 50, ftcPose, null, robotPose, stamp, unit);
    }

    /** With a decision margin and an {@code AprilTagPoseRaw}. */
    public AprilTagSingleDetection(int id, float decisionMargin, AprilTagPoseFtc ftcPose, AprilTagPoseRaw rawPose,
            Pose3D robotPose, long stamp, DistanceUnit unit) {
        super(ftcPose, rawPose, robotPose, stamp, unit);
        this.id = id;
        this.hamming = 0;
        this.decisionMargin = decisionMargin;
    }
}
