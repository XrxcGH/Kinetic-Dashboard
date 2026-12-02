package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code AprilTagClusterMemberMetadata} (javap 12.0.0). */
public class AprilTagClusterMemberMetadata {
    public final int id;
    public final VectorF positionInClusterPlane;
    public final double tagsize;

    public AprilTagClusterMemberMetadata(int id, VectorF positionInClusterPlane, double tagsize) {
        this.id = id;
        this.positionInClusterPlane = positionInClusterPlane;
        this.tagsize = tagsize;
    }
}
