package com.kinetic.adapt.fakes.sdk;

/**
 * Fake of SDK 12 {@code com.qualcomm.hardware.gobilda.GoBildaPinpointDriver}: unit-argument getters (both getHeading
 * overloads), getDeviceStatus(), and counted side-effect methods. Stores millimeters and radians like the device.
 */
public class GoBildaPinpointDriver {
    public enum DeviceStatus {
        NOT_READY, READY, CALIBRATING, FAULT_NO_PODS_DETECTED
    }

    public double xMm = 254, yMm = -508, headingRad = -0.5, vxMm = 25.4, vyMm = 50.8, omega = 1.25;
    public int updates, setPositions, resets;

    public void update() {
        updates++;
    }

    public void setPosition(Object pose) {
        setPositions++;
    }

    public void resetPosAndIMU() {
        resets++;
    }

    public DeviceStatus getDeviceStatus() {
        return DeviceStatus.READY;
    }

    public double getPosX(DistanceUnit u) {
        return xMm / u.mm();
    }

    public double getPosY(DistanceUnit u) {
        return yMm / u.mm();
    }

    /** Unnormalized heading: deliberately different (one extra turn) so a test sees which overload was used. */
    public double getHeading(UnnormalizedAngleUnit u) {
        double h = headingRad + 2 * Math.PI;
        return u == UnnormalizedAngleUnit.RADIANS ? h : Math.toDegrees(h);
    }

    public double getHeading(AngleUnit u) {
        return u == AngleUnit.RADIANS ? headingRad : Math.toDegrees(headingRad);
    }

    public double getVelX(DistanceUnit u) {
        return vxMm / u.mm();
    }

    public double getVelY(DistanceUnit u) {
        return vyMm / u.mm();
    }

    public double getHeadingVelocity(UnnormalizedAngleUnit u) {
        return u == UnnormalizedAngleUnit.RADIANS ? omega : Math.toDegrees(omega);
    }
}
