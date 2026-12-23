// The starter template's Flywheel.java as text, with the placeholders templateClasses.ts lists.
export const TEMPLATE_FLYWHEEL_JAVA = `package @PKG@;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

import @ROOT@.RobotConstants;
import @ROOT@.util.Units;

@HEADER@
/**
 * A shooter wheel held at a set speed, in revolutions per minute of the wheel. Every number comes from
 * {@code RobotConstants.Mechanisms.Flywheel} (configuration names from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Flywheel flywheel = new Flywheel(hardwareMap);   // once, at INIT (Robot builds it when Flywheel.ENABLED is true)
 *   flywheel.spin(Flywheel.Setpoint.SHOT);           // spin up
 *   flywheel.update();                               // every loop
 *   if (flywheel.atSpeed()) feed();                  // feed only at speed
 * </pre>
 *
 * <p>Control: Kinetic's {@link KineticMechanismControl} (type FLYWHEEL) in velocity mode: volt feedforward (kS, kV,
 * kA) plus PID on the speed error, with the speed target ramped at {@code RAMP_RPM_PER_S} so a spin-up does not pull
 * the battery down. The controller works in wheel revolutions (its graphs show rev/s); this class converts the RPM
 * values in RobotConstants (speeds, tolerance, ramp, and the per-RPM gains) on the way in and out. {@code GEAR_RATIO}
 * is motor turns per wheel turn (the same meaning as {@code Drive.GEAR_RATIO}: above 1 when geared down, below 1 when
 * geared up), so one wheel revolution is {@code TICKS_PER_REV * GEAR_RATIO} encoder ticks. Gains, tolerance, and
 * setpoints are read every loop (tunable live); the rest when the flywheel is built.
 *
 * <p>At speed: {@link #atSpeed()} is true once the ramp reached the target and the wheel is within
 * {@code TOLERANCE_RPM} of it. {@link #stop()} lets the wheel coast down (the motors FLOAT at zero power, so they
 * never brake against the wheel's momentum).
 *
 * <p>Publishes "Flywheel/..." through the controller and the drawing "Flywheel/State" ({@link KineticMechanismView}).
 * The hardware is behind {@link FlywheelIO}, so unit tests drive this class with a fake.
 */
public class Flywheel {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Flywheel";

@SETPOINTS@

    /** The flywheel's hardware: the encoder on the first motor, the battery, and the motors. */
    public interface FlywheelIO {
        /** The first motor's encoder position in ticks. */
        double positionTicks();

        /** The first motor's encoder velocity in ticks per second. */
        double velocityTicksPerSec();

        /** The battery voltage, or NaN with no reading. */
        double batteryVolts();

        /** Sets every flywheel motor to this power, from -1 to 1 (positive spins the wheel forward). */
        void setPower(double power);
    }

    /** The flywheel's motors and battery on the robot. Throws if a configured name is missing. */
    public static final class FlywheelIOHardware implements FlywheelIO {
        private final DcMotorEx motor;
        private final DcMotorEx follower;
        private final MechanismBattery battery;
        private double lastPower = Double.NaN;

        /** Finds and sets up the flywheel's motors from RobotConstants. */
        public FlywheelIOHardware(HardwareMap hardwareMap) {
            motor = motor(hardwareMap, RobotConstants.Hardware.FLYWHEEL, RobotConstants.Mechanisms.Flywheel.DIRECTION);
            follower = RobotConstants.Mechanisms.Flywheel.HAS_FOLLOWER
                    ? motor(hardwareMap, RobotConstants.Hardware.FLYWHEEL_FOLLOWER,
                    RobotConstants.Mechanisms.Flywheel.FOLLOWER_DIRECTION)
                    : null;
            battery = new MechanismBattery(hardwareMap);
        }

        private static DcMotorEx motor(HardwareMap hardwareMap, String name, DcMotorSimple.Direction direction) {
            DcMotorEx m = hardwareMap.get(DcMotorEx.class, name);
            m.setDirection(direction);
            m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT); // coast down instead of braking the wheel
            return m;
        }

        @Override
        public double positionTicks() {
            return motor.getCurrentPosition();
        }

        @Override
        public double velocityTicksPerSec() {
            return motor.getVelocity();
        }

        @Override
        public double batteryVolts() {
            return battery.volts();
        }

        @Override
        public void setPower(double power) {
            if (power == lastPower) return; // each write costs bus time
            lastPower = power;
            motor.setPower(power);
            if (follower != null) follower.setPower(power);
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Size of the square drawing canvas in inches. */
    private static final double DRAW_SIZE_IN = 10;
    /** Drawn wheel radius in inches. */
    private static final double DRAW_RADIUS_IN = 3;

    // ------------------------------------------------------------------------------------------------ state

    private final FlywheelIO io;
    private final KineticMechanismControl control;
    private final KineticMechanismView view;
    private final KineticMechanismView.Wheel wheel;
    private Setpoint setpoint;
    private double targetRpm = Double.NaN;
    private double power;

    /** The flywheel on the robot (Robot builds it only when {@code Flywheel.ENABLED} is true). */
    public Flywheel(HardwareMap hardwareMap) {
        this(new FlywheelIOHardware(hardwareMap));
    }

    /** The flywheel on any {@link FlywheelIO} (tests use a fake). */
    public Flywheel(FlywheelIO io) {
        if (io == null) throw new IllegalArgumentException("Flywheel needs a FlywheelIO");
        this.io = io;
        double gear = RobotConstants.Mechanisms.Flywheel.GEAR_RATIO;
        control = new KineticMechanismControl(NAME, KineticMechanismControl.Type.FLYWHEEL)
                .units("rev")
                .ticksPerUnit(gear > 0 ? RobotConstants.Mechanisms.Flywheel.TICKS_PER_REV * gear
                        : RobotConstants.Mechanisms.Flywheel.TICKS_PER_REV)
                .maxPower(RobotConstants.Mechanisms.Flywheel.MAX_POWER)
                .velocityRamp(perSecond(RobotConstants.Mechanisms.Flywheel.RAMP_RPM_PER_S));
        applyGains();
        view = Kinetic.mechanismView(NAME, DRAW_SIZE_IN, DRAW_SIZE_IN);
        wheel = view.root("Axle", DRAW_SIZE_IN / 2, DRAW_SIZE_IN / 2).wheel("Wheel", DRAW_RADIUS_IN);
    }

    /** RPM (or RPM per second) to revolutions per second (or per second squared). */
    private static double perSecond(double rpm) {
        return rpm / Units.SECONDS_PER_MINUTE;
    }

    // ------------------------------------------------------------------------------------------------ commands

    /**
     * Spins at a named speed (followed live when its value is tuned). update() does the work; the new speed counts at
     * once, so {@link #atSpeed()} is false until the wheel gets there (a command finishes on the new speed, not the
     * last one).
     */
    public void spin(Setpoint s) {
        if (s == null) return;
        setpoint = s;
        targetRpm = Double.NaN;
        control.velocity(perSecond(targetRpm()));
    }

    /** Spins at this wheel speed in RPM, kept within ±{@code MAX_RPM}. NaN is ignored. */
    public void spinRpm(double rpm) {
        if (Double.isNaN(rpm) || Double.isInfinite(rpm)) return;
        setpoint = null;
        targetRpm = rpm;
        control.velocity(perSecond(targetRpm()));
    }

    /** Stops driving the wheel now: it coasts down. */
    public void stop() {
        setpoint = null;
        targetRpm = Double.NaN;
        control.stop();
        send(0);
    }

    /** For autos: spins up and finishes at speed (register it with KineticNamedCommands). */
    public KineticCommand command(final Setpoint s) {
        return new KineticCommand() {
            @Override
            public void initialize() {
                spin(s);
            }

            @Override
            public void execute() {
                // the OpMode loop calls update()
            }

            @Override
            public boolean isFinished() {
                return atSpeed();
            }

            @Override
            public void end(boolean interrupted) {
                // the wheel keeps spinning
            }
        };
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /** Runs the speed controller and sets the motor power. Call every loop. */
    public void update() {
        applyGains();
        control.tolerance(perSecond(RobotConstants.Mechanisms.Flywheel.TOLERANCE_RPM));
        double rpm = targetRpm();
        if (!Double.isNaN(rpm)) control.velocity(perSecond(rpm));
        send(control.update(io.positionTicks(), io.velocityTicksPerSec(), io.batteryVolts()));
        wheel.speed(rpm()).targetSpeed(rpm);
        view.send();
    }

    /** The speed target in RPM after the ±MAX_RPM clamp, or NaN when stopped. */
    public double targetRpm() {
        double rpm = setpoint != null ? setpoint.rpm() : targetRpm;
        if (Double.isNaN(rpm)) return rpm;
        double max = Math.abs(RobotConstants.Mechanisms.Flywheel.MAX_RPM);
        return Math.max(-max, Math.min(max, rpm));
    }

    /**
     * Copies the RPM-based gains into the controller's per-revolution units: kV, kP, kD, and kA are volts per RPM-based
     * unit, so each is multiplied by 60 (a revolution per second is 60 RPM); kI (volts per RPM-second) likewise; kS
     * stays in volts. A flywheel has no gravity term.
     */
    private void applyGains() {
        double perRev = Units.SECONDS_PER_MINUTE;
        control.gains().set(RobotConstants.Mechanisms.Flywheel.KP * perRev,
                RobotConstants.Mechanisms.Flywheel.KI * perRev, RobotConstants.Mechanisms.Flywheel.KD * perRev,
                RobotConstants.Mechanisms.Flywheel.KS, RobotConstants.Mechanisms.Flywheel.KV * perRev,
                RobotConstants.Mechanisms.Flywheel.KA * perRev, 0);
    }

    private void send(double p) {
        power = p;
        io.setPower(p);
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /** True when the ramp reached the target and the wheel is within {@code TOLERANCE_RPM} of it. */
    public boolean atSpeed() {
        return control.atTarget();
    }

    /** The wheel speed in RPM (from the last update). */
    public double rpm() {
        return control.velocity() * Units.SECONDS_PER_MINUTE;
    }

    /** The named speed last asked for, or null (a raw speed, or stopped). */
    public Setpoint setpoint() {
        return setpoint;
    }

    /** The power last sent to the motors. */
    public double power() {
        return power;
    }

    /** The controller, for its readouts (error, applied volts). */
    public KineticMechanismControl control() {
        return control;
    }
}
`;
