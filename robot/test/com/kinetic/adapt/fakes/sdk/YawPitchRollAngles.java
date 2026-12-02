package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code YawPitchRollAngles}: getYaw(), getYaw(AngleUnit); stores degrees. */
public class YawPitchRollAngles {
    private final double yawDeg;

    public YawPitchRollAngles(AngleUnit unit, double yaw, double pitch, double roll, long acquisitionTime) {
        this.yawDeg = unit == AngleUnit.DEGREES ? yaw : Math.toDegrees(yaw);
    }

    public double getYaw() {
        return yawDeg;
    }

    public double getYaw(AngleUnit u) {
        return u == AngleUnit.DEGREES ? yawDeg : Math.toRadians(yawDeg);
    }
}
