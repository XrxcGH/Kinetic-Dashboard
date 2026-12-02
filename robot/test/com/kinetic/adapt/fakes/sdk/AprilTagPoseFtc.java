package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code AprilTagPoseFtc}: public final fields. */
public class AprilTagPoseFtc {
    public final double x, y, z, yaw, pitch, roll, range, bearing, elevation;

    public AprilTagPoseFtc(double x, double y, double z, double yaw, double pitch, double roll, double range,
            double bearing, double elevation) {
        this.x = x;
        this.y = y;
        this.z = z;
        this.yaw = yaw;
        this.pitch = pitch;
        this.roll = roll;
        this.range = range;
        this.bearing = bearing;
        this.elevation = elevation;
    }
}
