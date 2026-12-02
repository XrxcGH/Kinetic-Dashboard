package com.kinetic.adapt.fakes.sdk;

/** Cluster metadata with a field pose but no member list or member method (a shape Kinetic cannot count). */
public class OpaqueClusterMetadata {
    public final VectorF fieldPosition = new VectorF(10, 20, 0);
    public final Quaternion fieldOrientation = new Quaternion();
}
