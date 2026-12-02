package com.kinetic.adapt.fakes.sdk;

import java.util.ArrayList;

/**
 * Fake of SDK 12 {@code AprilTagClusterMetadata} (javap 12.0.0): public final {@code name}, {@code shortName},
 * {@code distanceUnit}, {@code fieldPosition}, {@code fieldOrientation}; the member list {@code clusterMembers} is
 * package-private and {@code getMemberIds()} is protected, as in the SDK. Counts calls to {@code getMemberIds()}.
 */
public class AprilTagClusterMetadata {
    public final String name;
    public final String shortName;
    public final DistanceUnit distanceUnit;
    public final VectorF fieldPosition;
    public final Quaternion fieldOrientation;
    ArrayList<AprilTagClusterMemberMetadata> clusterMembers;
    public int memberIdCalls;

    public AprilTagClusterMetadata(ArrayList<AprilTagClusterMemberMetadata> clusterMembers, String name,
            String shortName, VectorF fieldPosition, DistanceUnit distanceUnit, Quaternion fieldOrientation) {
        this.clusterMembers = clusterMembers;
        this.name = name;
        this.shortName = shortName;
        this.fieldPosition = fieldPosition;
        this.distanceUnit = distanceUnit;
        this.fieldOrientation = fieldOrientation;
    }

    /** A cluster of {@code n} members (ids 1 to n) at {@code (x, y, 0)} with the identity rotation. */
    public static AprilTagClusterMetadata of(String name, int n, float x, float y) {
        ArrayList<AprilTagClusterMemberMetadata> m = new ArrayList<AprilTagClusterMemberMetadata>();
        for (int i = 1; i <= n; i++) m.add(new AprilTagClusterMemberMetadata(i, new VectorF(i, 0, 0), 2));
        return new AprilTagClusterMetadata(m, name, name, new VectorF(x, y, 0), DistanceUnit.INCH, new Quaternion());
    }

    protected boolean containsTagId(int id) {
        for (AprilTagClusterMemberMetadata m : clusterMembers) if (m.id == id) return true;
        return false;
    }

    protected ArrayList<Integer> getMemberIds() {
        memberIdCalls++;
        ArrayList<Integer> ids = new ArrayList<Integer>();
        for (AprilTagClusterMemberMetadata m : clusterMembers) ids.add(m.id);
        return ids;
    }

    protected AprilTagClusterMemberMetadata getMemberMetadata(int id) {
        for (AprilTagClusterMemberMetadata m : clusterMembers) if (m.id == id) return m;
        return null;
    }
}
