package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of the FTC SDK {@code AprilTagPoseRaw}: public final {@code x}, {@code y}, {@code z} (the detection's
 * {@code distanceUnit}; camera frame x right, y down, z forward) and the rotation matrix {@code R} (left null here).
 */
public class AprilTagPoseRaw {
    public final double x, y, z;
    public final Object R;

    public AprilTagPoseRaw(double x, double y, double z) {
        this.x = x;
        this.y = y;
        this.z = z;
        this.R = null;
    }
}
