package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.ServoControllerEx;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;

import java.util.Locale;

/**
 * A simulated hub's servo ports (six on a Control Hub or Expansion Hub), under FIRST's own {@code ServoImplEx},
 * {@code CRServoImpl}, and {@code CRServoImplEx}. Like the hub, it turns a position (0 to 1) into a pulse width over
 * the port's PWM range and turns the port's output on when it gets a position. A continuous-rotation servo is the same
 * port: FIRST's CR servo class maps power -1..1 to position 0..1, so {@link ServoPort#crPower()} reads it back. The
 * plant (FS4) reads the commands through {@link #port(int)}.
 */
public class SimServoController implements ServoControllerEx {
    private final LynxModule module;
    private final SimHub hub;
    private final ServoPort[] ports;
    private final String name;

    /** One servo port's commands. */
    public final class ServoPort {
        public final int index;
        volatile double position = Double.NaN; // last commanded; NaN until the code sets one
        volatile double pulseWidthUs;
        volatile boolean pwmEnabled;
        volatile PwmControl.PwmRange range = PwmControl.PwmRange.defaultRange;
        volatile ServoConfigurationType type;

        ServoPort(int index) {
            this.index = index;
        }

        /** The last commanded position, 0 to 1, or NaN if the code never set one this OpMode. */
        public double position() { return position; }
        /** The commanded pulse width in microseconds (0 before any command). */
        public double pulseWidthUs() { return pulseWidthUs; }
        public boolean isPwmEnabled() { return pwmEnabled; }
        public PwmControl.PwmRange pwmRange() { return range; }
        public ServoConfigurationType servoType() { return type; }

        /** The port as a continuous-rotation servo: power -1 to 1 (0 with the output off or no command yet). */
        public double crPower() {
            if (!pwmEnabled || Double.isNaN(position)) return 0.0;
            return Math.max(-1.0, Math.min(1.0, position * 2.0 - 1.0));
        }
    }

    public SimServoController(String name, LynxModule module, int portCount) {
        this.name = name;
        this.module = module;
        this.hub = module == null ? new SimHub(0) : SimHub.of(module);
        this.ports = new ServoPort[portCount];
        for (int i = 0; i < portCount; i++) ports[i] = new ServoPort(i);
    }

    /** A Control Hub or Expansion Hub's six servo ports. */
    public SimServoController(String name, LynxModule module) {
        this(name, module, 6);
    }

    public ServoPort port(int index) {
        if (index < 0 || index >= ports.length) {
            throw new IllegalArgumentException(String.format(Locale.US, "servo %d is invalid; valid servos are %d..%d",
                    index, 0, ports.length - 1));
        }
        return ports[index];
    }

    public int portCount() {
        return ports.length;
    }

    /** The hub module (Kinetic's hub health reads it by reflection, as from FIRST's LynxServoController). */
    public LynxModule getModule() {
        return module;
    }

    public SimHub hub() {
        return hub;
    }

    // ------------------------------------------------------------------------------------------------ ServoController

    @Override
    public synchronized void pwmEnable() {
        for (ServoPort p : ports) p.pwmEnabled = true;
        hub.write();
    }

    @Override
    public synchronized void pwmDisable() {
        for (ServoPort p : ports) p.pwmEnabled = false;
        hub.write();
    }

    @Override
    public synchronized PwmStatus getPwmStatus() {
        boolean on = false, off = false;
        for (ServoPort p : ports) {
            if (p.pwmEnabled) on = true;
            else off = true;
        }
        return on && off ? PwmStatus.MIXED : on ? PwmStatus.ENABLED : PwmStatus.DISABLED;
    }

    @Override
    public synchronized void setServoPosition(int servo, double position) {
        ServoPort p = port(servo);
        if (position < 0.0 || position > 1.0 || Double.isNaN(position)) {
            throw new IllegalArgumentException(String.format(Locale.US, "illegal servo position %f; must be in interval [%f,%f]",
                    position, 0.0, 1.0));
        }
        p.position = position;
        p.pulseWidthUs = Math.max(1.0, Math.min(65535.0,
                p.range.usPulseLower + position * (p.range.usPulseUpper - p.range.usPulseLower)));
        p.pwmEnabled = true;
        hub.write();
    }

    @Override
    public synchronized double getServoPosition(int servo) {
        ServoPort p = port(servo);
        if (!Double.isNaN(p.position)) return p.position;
        double span = p.range.usPulseUpper - p.range.usPulseLower;
        double fromPulse = span == 0 ? 0 : (p.pulseWidthUs - p.range.usPulseLower) / span;
        return Math.max(0.0, Math.min(1.0, fromPulse));
    }

    @Override
    public synchronized void forgetLastKnownPosition(int servo) {
        port(servo).position = Double.NaN;
    }

    // ------------------------------------------------------------------------------------------------ ServoControllerEx

    @Override
    public synchronized void setServoPwmRange(int servo, PwmControl.PwmRange range) {
        ServoPort p = port(servo);
        if (range == null) throw new IllegalArgumentException("range may not be null");
        p.range = range;
        if (!Double.isNaN(p.position)) setServoPosition(servo, p.position);
    }

    @Override
    public synchronized PwmControl.PwmRange getServoPwmRange(int servo) {
        return port(servo).range;
    }

    @Override
    public synchronized void setServoPwmEnable(int servo) {
        port(servo).pwmEnabled = true;
        hub.write();
    }

    @Override
    public synchronized void setServoPwmDisable(int servo) {
        port(servo).pwmEnabled = false;
        hub.write();
    }

    @Override
    public synchronized boolean isServoPwmEnabled(int servo) {
        return port(servo).pwmEnabled;
    }

    @Override
    public synchronized void setServoType(int servo, ServoConfigurationType servoType) {
        port(servo).type = servoType;
    }

    @Override
    public synchronized void setPulseWidth(int servo, double usPulseWidth) {
        ServoPort p = port(servo);
        p.pulseWidthUs = usPulseWidth;
        p.position = Double.NaN;
        p.pwmEnabled = true;
        hub.write();
    }

    @Override
    public synchronized double getPulseWidth(int servo) {
        return port(servo).pulseWidthUs;
    }

    // ------------------------------------------------------------------------------------------------ HardwareDevice

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated hub servo controller (" + name + ")";
    }

    @Override
    public String getConnectionInfo() {
        return module != null ? module.getConnectionInfo() : "simulated";
    }

    @Override
    public int getVersion() {
        return 1;
    }

    /** As the hub at the start of each OpMode: outputs off, positions forgotten, default PWM range. */
    @Override
    public synchronized void resetDeviceConfigurationForOpMode() {
        for (ServoPort p : ports) {
            p.pwmEnabled = false;
            p.position = Double.NaN;
            p.range = PwmControl.PwmRange.defaultRange;
        }
    }

    @Override
    public void close() {
        pwmDisable();
    }
}
