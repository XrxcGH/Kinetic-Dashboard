package com.kinetic.adapt.fakes.sdk;

import java.util.ArrayList;

/** Cluster metadata whose members are reachable only through the protected {@code getMemberIds()} (no list field). */
public class MethodOnlyClusterMetadata {
    public final VectorF fieldPosition = new VectorF(10, 20, 0);
    public final Quaternion fieldOrientation = new Quaternion();
    private final int members;
    public int memberIdCalls;

    public MethodOnlyClusterMetadata(int members) {
        this.members = members;
    }

    protected ArrayList<Integer> getMemberIds() {
        memberIdCalls++;
        ArrayList<Integer> ids = new ArrayList<Integer>();
        for (int i = 1; i <= members; i++) ids.add(i);
        return ids;
    }
}
