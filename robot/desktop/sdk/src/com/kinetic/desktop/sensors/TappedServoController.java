package com.kinetic.desktop.sensors;

import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.ServoControllerEx;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;

/**
 * A hub's servo controller as one PWM device sees it (a REV Blinkin, a SPARK Mini): every call goes to the hub's own
 * controller, and after each command to this device's port the tap runs (to record a Blinkin's pattern, or to say once
 * that a device is not simulated yet).
 */
final class TappedServoController implements ServoControllerEx {
    /** Called after each command to the tapped port. */
    interface Tap {
        void commanded(TappedServoController controller, int port);
    }

    private final ServoControllerEx hub;
    private final int port;
    private volatile Tap tap;

    TappedServoController(ServoControllerEx hub, int port) {
        this.hub = hub;
        this.port = port;
    }

    void setTap(Tap t) {
        tap = t;
    }

    private void tapped(int servo) {
        Tap t = tap;
        if (t != null && servo == port) t.commanded(this, servo);
    }

    @Override public void pwmEnable() { hub.pwmEnable(); tapped(port); }
    @Override public void pwmDisable() { hub.pwmDisable(); tapped(port); }
    @Override public PwmStatus getPwmStatus() { return hub.getPwmStatus(); }
    @Override public void setServoPosition(int servo, double position) { hub.setServoPosition(servo, position); tapped(servo); }
    @Override public double getServoPosition(int servo) { return hub.getServoPosition(servo); }
    @Override public void forgetLastKnownPosition(int servo) { hub.forgetLastKnownPosition(servo); }
    @Override public void setServoPwmRange(int servo, PwmControl.PwmRange range) { hub.setServoPwmRange(servo, range); }
    @Override public PwmControl.PwmRange getServoPwmRange(int servo) { return hub.getServoPwmRange(servo); }
    @Override public void setServoPwmEnable(int servo) { hub.setServoPwmEnable(servo); tapped(servo); }
    @Override public void setServoPwmDisable(int servo) { hub.setServoPwmDisable(servo); tapped(servo); }
    @Override public boolean isServoPwmEnabled(int servo) { return hub.isServoPwmEnabled(servo); }
    @Override public void setServoType(int servo, ServoConfigurationType servoType) { hub.setServoType(servo, servoType); }
    @Override public void setPulseWidth(int servo, double usPulseWidth) { hub.setPulseWidth(servo, usPulseWidth); tapped(servo); }
    @Override public double getPulseWidth(int servo) { return hub.getPulseWidth(servo); }
    @Override public Manufacturer getManufacturer() { return hub.getManufacturer(); }
    @Override public String getDeviceName() { return hub.getDeviceName(); }
    @Override public String getConnectionInfo() { return hub.getConnectionInfo(); }
    @Override public int getVersion() { return hub.getVersion(); }
    @Override public void resetDeviceConfigurationForOpMode() { hub.resetDeviceConfigurationForOpMode(); }
    @Override public void close() { hub.close(); }

    /** The hub's controller underneath. */
    ServoControllerEx hub() {
        return hub;
    }

    int port() {
        return port;
    }
}
