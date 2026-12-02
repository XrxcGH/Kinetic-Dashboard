// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// In the SDK this class extends ServoImpl and has public constructors that take a servo controller. The stub implements
// Servo directly and has no public constructor (team code gets one from hardwareMap.get(ServoImplEx.class, name)).
package com.qualcomm.robotcore.hardware;

public class ServoImplEx implements Servo, PwmControl {
    protected ServoImplEx() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public Manufacturer getManufacturer() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public String getDeviceName() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public String getConnectionInfo() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public int getVersion() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void resetDeviceConfigurationForOpMode() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void close() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public int getPortNumber() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setDirection(Direction direction) {
        throw new RuntimeException("Stub!");
    }

    @Override
    public Direction getDirection() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setPosition(double position) {
        throw new RuntimeException("Stub!");
    }

    @Override
    public double getPosition() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void scaleRange(double min, double max) {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setPwmRange(PwmRange range) {
        throw new RuntimeException("Stub!");
    }

    @Override
    public PwmRange getPwmRange() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setPwmEnable() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setPwmDisable() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public boolean isPwmEnabled() {
        throw new RuntimeException("Stub!");
    }

    @Override
    public void setPulseWidth(double usPulse) {
        throw new RuntimeException("Stub!");
    }

    @Override
    public double getPulseWidth() {
        throw new RuntimeException("Stub!");
    }
}
