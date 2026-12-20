package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorControllerEx;
import com.qualcomm.robotcore.hardware.PIDCoefficients;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;
import com.qualcomm.robotcore.hardware.configuration.ExpansionHubMotorControllerParamsState;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;

import java.util.EnumMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * A simulated hub's motor ports, under FIRST's own {@code DcMotorImplEx} (which stays the real class and keeps every
 * {@code DcMotor} behavior: direction, run-mode bookkeeping, power scaling). The controller only holds state, as the
 * hub's firmware would: what the code commanded (power or velocity, mode, target, zero-power behavior, PIDF) and what
 * the encoder reads. A plant (FS4) reads the commands through {@link #port(int)} and writes the encoder, velocity, and
 * current back. Reads of position, velocity, busy, and over-current go through the hub's bulk cache, as on a robot.
 */
public class SimMotorController implements DcMotorControllerEx {
    /** REV hubs reject coefficients this large for RUN_TO_POSITION; kept for parity with the hub's defaults. */
    public static final PIDFCoefficients DEFAULT_VELOCITY_PIDF = new PIDFCoefficients(10.0, 3.0, 0.0, 0.0);
    public static final PIDFCoefficients DEFAULT_POSITION_PIDF = new PIDFCoefficients(10.0, 0.0, 0.0, 0.0);
    /** The hub's default RUN_TO_POSITION tolerance, in encoder ticks. */
    public static final int DEFAULT_TARGET_TOLERANCE = 5;

    private final LynxModule module;
    private final SimHub hub;
    private final MotorPort[] ports;
    private final String name;

    /** One motor port: commands from the code, readings from the plant. */
    public final class MotorPort {
        public final int index;
        volatile MotorConfigurationType type; // set by DcMotorImpl's constructor
        volatile MotorConfigurationType configuredType; // the first type set: each OpMode starts with it again
        volatile boolean powerKnown; // FIRST's LastKnown power: a repeated identical setPower is not sent
        volatile DcMotor.RunMode mode = DcMotor.RunMode.RUN_WITHOUT_ENCODER;
        volatile DcMotor.ZeroPowerBehavior zeroPowerBehavior = DcMotor.ZeroPowerBehavior.FLOAT;
        volatile boolean enabled = true;
        volatile double power;
        volatile boolean velocityCommanded;
        volatile double velocityCommand; // ticks per second
        volatile int targetPosition;
        volatile int targetTolerance = DEFAULT_TARGET_TOLERANCE;
        volatile double currentAlertAmps = 0.0;
        final Map<DcMotor.RunMode, PIDFCoefficients> pidf = new EnumMap<DcMotor.RunMode, PIDFCoefficients>(DcMotor.RunMode.class);
        // plant side
        volatile double encoderTicks;
        volatile double encoderOffset;
        volatile double velocityTicksPerSecond;
        volatile double currentAmps;
        volatile Boolean busyOverride;

        MotorPort(int index) {
            this.index = index;
            pidf.put(DcMotor.RunMode.RUN_USING_ENCODER, copy(DEFAULT_VELOCITY_PIDF));
            pidf.put(DcMotor.RunMode.RUN_TO_POSITION, copy(DEFAULT_POSITION_PIDF));
        }

        // ---- commands (read by the plant)
        public MotorConfigurationType motorType() { return type; }
        public DcMotor.RunMode mode() { return mode; }
        public DcMotor.ZeroPowerBehavior zeroPowerBehavior() { return zeroPowerBehavior; }
        public boolean isEnabled() { return enabled; }
        /** The commanded power, -1 to 1 (0 when disabled). With a velocity command, the velocity as a fraction of the motor's top speed. */
        public double power() { return enabled ? SimMotorController.this.getMotorPower(index) : 0.0; }
        /** True when the last command was a velocity ({@code setVelocity}), not a power. */
        public boolean isVelocityCommanded() { return velocityCommanded; }
        /** The commanded velocity in encoder ticks per second (meaningful when {@link #isVelocityCommanded()}). */
        public double velocityCommand() { return velocityCommand; }
        public int targetPosition() { return targetPosition; }
        public int targetTolerance() { return targetTolerance; }
        public PIDFCoefficients pidf(DcMotor.RunMode m) { PIDFCoefficients c = pidf.get(m); return c == null ? null : copy(c); }

        // ---- readings (written by the plant)
        /** The raw encoder count, continuous across STOP_AND_RESET_ENCODER (the code sees it less the reset offset). */
        public double encoderTicks() { return encoderTicks; }
        /** The raw count at the last STOP_AND_RESET_ENCODER (what the code's count is measured from). */
        public double encoderOffset() { return encoderOffset; }
        /** Sets the reset offset (a hub that restarts after a brownout counts from zero again). */
        public void setEncoderOffset(double ticks) { encoderOffset = ticks; }
        public void setEncoderTicks(double ticks) { encoderTicks = ticks; }
        public double velocity() { return velocityTicksPerSecond; }
        public void setVelocity(double ticksPerSecond) { velocityTicksPerSecond = ticksPerSecond; }
        public double current() { return currentAmps; }
        public void setCurrent(double amps) { currentAmps = amps; }
        /** RUN_TO_POSITION busy from the plant's own controller; null (default) uses |target - position| > tolerance. */
        public void setBusy(Boolean busy) { busyOverride = busy; }

        int position() { return (int) Math.round(encoderTicks - encoderOffset); }

        boolean busy() {
            if (mode != DcMotor.RunMode.RUN_TO_POSITION) return false;
            Boolean b = busyOverride;
            if (b != null) return b;
            return Math.abs(targetPosition - position()) > targetTolerance;
        }
    }

    public SimMotorController(String name, LynxModule module, int portCount) {
        this.name = name;
        this.module = module;
        this.hub = module == null ? new SimHub(0) : SimHub.of(module);
        this.ports = new MotorPort[portCount];
        for (int i = 0; i < portCount; i++) ports[i] = new MotorPort(i);
        hub.addBulkSource(new SimHub.BulkSource() {
            @Override
            public void snapshot(Map<String, Object> into) {
                for (MotorPort p : ports) {
                    into.put(key("position", p.index), p.position());
                    into.put(key("velocity", p.index), (int) Math.round(p.velocityTicksPerSecond));
                    into.put(key("busy", p.index), p.busy());
                    into.put(key("overCurrent", p.index), overCurrent(p));
                }
            }
        });
    }

    /** A Control Hub or Expansion Hub's four motor ports. */
    public SimMotorController(String name, LynxModule module) {
        this(name, module, 4);
    }

    public MotorPort port(int index) {
        validate(index);
        return ports[index];
    }

    public int portCount() {
        return ports.length;
    }

    /** The hub module (Kinetic's hub health reads it by reflection, as from FIRST's LynxDcMotorController). */
    public LynxModule getModule() {
        return module;
    }

    public SimHub hub() {
        return hub;
    }

    private String key(String what, int port) {
        return "motor" + System.identityHashCode(this) + "." + port + "." + what;
    }

    private Object cached(String what, final MotorPort p, Callable<Object> fresh) {
        return hub.read(key(what, p.index), fresh);
    }

    private void validate(int port) {
        if (port < 0 || port >= ports.length) {
            throw new IllegalArgumentException(String.format(Locale.US, "motor %d is invalid; valid motors are %d..%d",
                    port, 0, ports.length - 1));
        }
    }

    private static PIDFCoefficients copy(PIDFCoefficients c) {
        return new PIDFCoefficients(c);
    }

    private static boolean overCurrent(MotorPort p) {
        return p.currentAlertAmps > 0 && p.currentAmps > p.currentAlertAmps;
    }

    private double ticksPerRev(MotorPort p) {
        double t = p.type == null ? 0 : p.type.getTicksPerRev();
        return t > 0 ? t : 1.0;
    }

    private double maxTicksPerSecond(MotorPort p) {
        double t = p.type == null ? 0 : p.type.getAchieveableMaxTicksPerSecond();
        return t > 0 ? t : 1.0;
    }

    // ------------------------------------------------------------------------------------------------ DcMotorController

    /**
     * As FIRST's {@code LynxDcMotorController}: the type's Expansion Hub velocity and position PIDF (when it has values
     * other than the defaults) become the port's coefficients, and the first type set is the one each OpMode starts with.
     */
    @Override
    public synchronized void setMotorType(int motor, MotorConfigurationType motorType) {
        MotorPort p = port(motor);
        p.type = motorType;
        if (p.configuredType == null) p.configuredType = motorType;
        applyTypePidf(p, motorType);
    }

    private static void applyTypePidf(MotorPort p, MotorConfigurationType t) {
        if (t == null) return;
        if (t.hasExpansionHubVelocityParams()) {
            ExpansionHubMotorControllerParamsState v = t.getHubVelocityParams();
            if (!v.isDefault()) p.pidf.put(DcMotor.RunMode.RUN_USING_ENCODER, v.getPidfCoefficients());
        }
        if (t.hasExpansionHubPositionParams()) {
            ExpansionHubMotorControllerParamsState s = t.getHubPositionParams();
            if (!s.isDefault()) p.pidf.put(DcMotor.RunMode.RUN_TO_POSITION, s.getPidfCoefficients());
        }
    }

    @Override
    public synchronized MotorConfigurationType getMotorType(int motor) {
        return port(motor).type;
    }

    @Override
    public synchronized void setMotorMode(int motor, DcMotor.RunMode mode) {
        MotorPort p = port(motor);
        hub.write();
        p.powerKnown = false;
        if (mode == DcMotor.RunMode.STOP_AND_RESET_ENCODER) {
            p.encoderOffset = p.encoderTicks;
            p.power = 0;
            p.velocityCommanded = false;
            p.velocityCommand = 0;
        }
        p.mode = mode;
    }

    @Override
    public synchronized DcMotor.RunMode getMotorMode(int motor) {
        return port(motor).mode;
    }

    /** As FIRST's controller, a power equal to the last one sent (with no mode or velocity command between) is not sent. */
    @Override
    public synchronized void setMotorPower(int motor, double power) {
        MotorPort p = port(motor);
        double clipped = Math.max(-1.0, Math.min(1.0, power));
        if (p.powerKnown && !p.velocityCommanded && p.power == clipped) return;
        hub.write();
        p.power = clipped;
        p.powerKnown = true;
        p.velocityCommanded = false;
        p.velocityCommand = 0;
    }

    @Override
    public synchronized double getMotorPower(int motor) {
        MotorPort p = port(motor);
        if (p.velocityCommanded) return Math.max(-1.0, Math.min(1.0, p.velocityCommand / maxTicksPerSecond(p)));
        return p.power;
    }

    @Override
    public boolean isBusy(int motor) {
        final MotorPort p = port(motor);
        return (Boolean) cached("busy", p, new Callable<Object>() {
            @Override
            public Object call() {
                return p.busy();
            }
        });
    }

    @Override
    public synchronized void setMotorZeroPowerBehavior(int motor, DcMotor.ZeroPowerBehavior zeroPowerBehavior) {
        if (zeroPowerBehavior == DcMotor.ZeroPowerBehavior.UNKNOWN) {
            throw new IllegalArgumentException("zeroPowerBehavior may not be UNKNOWN");
        }
        hub.write();
        port(motor).zeroPowerBehavior = zeroPowerBehavior;
    }

    @Override
    public synchronized DcMotor.ZeroPowerBehavior getMotorZeroPowerBehavior(int motor) {
        return port(motor).zeroPowerBehavior;
    }

    @Override
    public synchronized boolean getMotorPowerFloat(int motor) {
        MotorPort p = port(motor);
        return p.zeroPowerBehavior == DcMotor.ZeroPowerBehavior.FLOAT && getMotorPower(motor) == 0.0;
    }

    @Override
    public synchronized void setMotorTargetPosition(int motor, int position) {
        setMotorTargetPosition(motor, position, DEFAULT_TARGET_TOLERANCE);
    }

    @Override
    public synchronized int getMotorTargetPosition(int motor) {
        return port(motor).targetPosition;
    }

    @Override
    public int getMotorCurrentPosition(int motor) {
        final MotorPort p = port(motor);
        return (Integer) cached("position", p, new Callable<Object>() {
            @Override
            public Object call() {
                return p.position();
            }
        });
    }

    /**
     * As the hub at the start of each OpMode: RUN_WITHOUT_ENCODER, FLOAT, power 0, and the configured motor type with its
     * PIDF (the firmware defaults where the type has none), as FIRST's controller does.
     */
    @Override
    public synchronized void resetDeviceConfigurationForOpMode(int motor) {
        MotorPort p = port(motor);
        p.mode = DcMotor.RunMode.RUN_WITHOUT_ENCODER;
        p.zeroPowerBehavior = DcMotor.ZeroPowerBehavior.FLOAT;
        p.power = 0;
        p.powerKnown = false;
        p.velocityCommanded = false;
        p.velocityCommand = 0;
        p.enabled = true;
        p.pidf.put(DcMotor.RunMode.RUN_USING_ENCODER, copy(DEFAULT_VELOCITY_PIDF));
        p.pidf.put(DcMotor.RunMode.RUN_TO_POSITION, copy(DEFAULT_POSITION_PIDF));
        if (p.configuredType != null) p.type = p.configuredType;
        applyTypePidf(p, p.type);
    }

    // ------------------------------------------------------------------------------------------------ DcMotorControllerEx

    @Override
    public synchronized void setMotorEnable(int motor) {
        hub.write();
        port(motor).enabled = true;
        port(motor).powerKnown = false;
    }

    @Override
    public synchronized void setMotorDisable(int motor) {
        hub.write();
        port(motor).enabled = false;
        port(motor).powerKnown = false;
    }

    @Override
    public synchronized boolean isMotorEnabled(int motor) {
        return port(motor).enabled;
    }

    /** As FIRST's controller, a velocity command outside RUN_USING_ENCODER and RUN_TO_POSITION switches to RUN_USING_ENCODER. */
    @Override
    public synchronized void setMotorVelocity(int motor, double ticksPerSecond) {
        MotorPort p = port(motor);
        if (p.mode != DcMotor.RunMode.RUN_USING_ENCODER && p.mode != DcMotor.RunMode.RUN_TO_POSITION) {
            setMotorMode(motor, DcMotor.RunMode.RUN_USING_ENCODER);
        }
        hub.write();
        p.powerKnown = false;
        p.velocityCommanded = true;
        p.velocityCommand = ticksPerSecond;
    }

    @Override
    public synchronized void setMotorVelocity(int motor, double angularRate, AngleUnit unit) {
        MotorPort p = port(motor);
        double degreesPerSecond = AngleUnit.DEGREES.fromUnit(unit, angularRate);
        setMotorVelocity(motor, degreesPerSecond / 360.0 * ticksPerRev(p));
    }

    @Override
    public double getMotorVelocity(int motor) {
        final MotorPort p = port(motor);
        return (Integer) cached("velocity", p, new Callable<Object>() {
            @Override
            public Object call() {
                return (int) Math.round(p.velocityTicksPerSecond);
            }
        });
    }

    @Override
    public double getMotorVelocity(int motor, AngleUnit unit) {
        MotorPort p = port(motor);
        double degreesPerSecond = getMotorVelocity(motor) / ticksPerRev(p) * 360.0;
        return unit.fromDegrees(degreesPerSecond);
    }

    @Override
    public synchronized void setPIDCoefficients(int motor, DcMotor.RunMode mode, PIDCoefficients pidCoefficients) {
        setPIDFCoefficients(motor, mode, new PIDFCoefficients(pidCoefficients.p, pidCoefficients.i, pidCoefficients.d, 0.0));
    }

    @Override
    public synchronized void setPIDFCoefficients(int motor, DcMotor.RunMode mode, PIDFCoefficients pidfCoefficients) {
        if (mode != DcMotor.RunMode.RUN_USING_ENCODER && mode != DcMotor.RunMode.RUN_TO_POSITION) {
            throw new IllegalArgumentException(String.format(Locale.US, "motor %d: mode %s is invalid as PID Mode", motor, mode));
        }
        hub.write();
        port(motor).pidf.put(mode, copy(pidfCoefficients));
    }

    @Override
    public synchronized PIDCoefficients getPIDCoefficients(int motor, DcMotor.RunMode mode) {
        PIDFCoefficients c = getPIDFCoefficients(motor, mode);
        return new PIDCoefficients(c.p, c.i, c.d);
    }

    @Override
    public synchronized PIDFCoefficients getPIDFCoefficients(int motor, DcMotor.RunMode mode) {
        PIDFCoefficients c = port(motor).pidf.get(mode);
        return c == null ? new PIDFCoefficients() : copy(c);
    }

    @Override
    public synchronized void setMotorTargetPosition(int motor, int position, int tolerance) {
        MotorPort p = port(motor);
        hub.write();
        p.targetPosition = position;
        p.targetTolerance = tolerance;
    }

    /** A motor's current is its own hub command (an ADC read, never in a bulk read). */
    @Override
    public double getMotorCurrent(int motor, CurrentUnit unit) {
        MotorPort p = port(motor);
        hub.adcRead();
        return unit.convert(p.currentAmps, CurrentUnit.AMPS);
    }

    @Override
    public double getMotorCurrentAlert(int motor, CurrentUnit unit) {
        return unit.convert(port(motor).currentAlertAmps, CurrentUnit.AMPS);
    }

    @Override
    public void setMotorCurrentAlert(int motor, double current, CurrentUnit unit) {
        port(motor).currentAlertAmps = CurrentUnit.AMPS.convert(current, unit);
    }

    @Override
    public boolean isMotorOverCurrent(int motor) {
        final MotorPort p = port(motor);
        return (Boolean) cached("overCurrent", p, new Callable<Object>() {
            @Override
            public Object call() {
                return overCurrent(p);
            }
        });
    }

    // ------------------------------------------------------------------------------------------------ HardwareDevice

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated hub motor controller (" + name + ")";
    }

    @Override
    public String getConnectionInfo() {
        return module != null ? module.getConnectionInfo() : "simulated";
    }

    @Override
    public int getVersion() {
        return 1;
    }

    @Override
    public void resetDeviceConfigurationForOpMode() {
        for (int i = 0; i < ports.length; i++) resetDeviceConfigurationForOpMode(i);
    }

    @Override
    public void close() {
        for (MotorPort p : ports) {
            p.power = 0;
            p.velocityCommanded = false;
        }
    }
}
