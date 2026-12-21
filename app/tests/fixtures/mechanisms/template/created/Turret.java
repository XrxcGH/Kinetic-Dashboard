package org.firstinspires.ftc.teamcode.subsystems.mechanisms;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.teamcode.RobotConstants;

// Created by Kinetic Mechanism Setup on 2026-12-19 from the starter template's map. Every value it reads is in
// RobotConstants.Mechanisms.Turret; Kinetic never replaces this file.
/**
 * A turret that turns left and right from facing forward, in degrees counterclockwise (seen from above), kept between
 * soft limits so its wires never wrap. Every number comes from {@code RobotConstants.Mechanisms.Turret}
 * (configuration names from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Turret turret = new Turret(hardwareMap);  // once, at INIT, with the turret facing forward (that is 0 degrees)
 *   turret.aim(30);                           // 30 degrees to the left
 *   turret.update();                          // every loop
 * </pre>
 *
 * <p>Zero: the turret has no homing; it must face forward when the first Turret is built, and that encoder reading is
 * 0 degrees. Zero carries over between OpModes (the encoder is never reset; zero is kept in a static field), so TeleOp
 * keeps the autonomous's zero. {@link #zeroHere()} sets it again with the turret facing forward.
 *
 * <p>Soft limits: every target is clamped to {@code MIN_DEG} (clockwise, negative) to {@code MAX_DEG}
 * (counterclockwise), and {@link #manual(double)} power never pushes past them.
 *
 * <p>Control: Kinetic's {@link KineticMechanismControl} (type TURRET) with a trapezoid profile, volt feedforward (kS,
 * kV, kA; no gravity), and PID. Gains, tolerance, and setpoints are read every loop (tunable live); limits, geometry,
 * and the profile when the turret is built. Publishes "Turret/..." through the controller and the drawing
 * "Turret/State" ({@link KineticMechanismView}, seen from above with forward up). The hardware is behind
 * {@link TurretIO}, so unit tests drive this class with a fake.
 */
public class Turret {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Turret";

    /** The named angles; each reads its value from {@code RobotConstants.Mechanisms.Turret} when used. */
    public enum Setpoint {
        FORWARD;

        /** This angle in degrees, from RobotConstants (tunable live). */
        public double degrees() {
            return RobotConstants.Mechanisms.Turret.FORWARD_DEG;
        }
    }

    /** The turret's hardware: its motor's encoder, the battery, and the motor. */
    public interface TurretIO {
        /** The motor's encoder position in ticks (never reset). */
        double positionTicks();

        /** The motor's encoder velocity in ticks per second. */
        double velocityTicksPerSec();

        /** The battery voltage, or NaN with no reading. */
        double batteryVolts();

        /** Sets the motor power, from -1 to 1 (positive turns counterclockwise). */
        void setPower(double power);
    }

    /** The turret's motor and battery on the robot. Throws if the configured name is missing. */
    public static final class TurretIOHardware implements TurretIO {
        private final DcMotorEx motor;
        private final MechanismBattery battery;
        private double lastPower = Double.NaN;

        /** Finds and sets up the turret's motor from RobotConstants. */
        public TurretIOHardware(HardwareMap hardwareMap) {
            motor = hardwareMap.get(DcMotorEx.class, RobotConstants.Hardware.TURRET);
            motor.setDirection(RobotConstants.Mechanisms.Turret.DIRECTION);
            motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); // no encoder reset: zero carries over
            motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
            battery = new MechanismBattery(hardwareMap);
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
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Size of the square drawing canvas in inches. */
    private static final double DRAW_SIZE_IN = 18;
    /** Drawn turret length in inches. */
    private static final double DRAW_LENGTH_IN = 7;
    /** The drawing's angle for forward (up on the canvas). */
    private static final double DRAW_FORWARD_DEG = 90;

    // ------------------------------------------------------------------------------------------------ state

    /** The encoder reading at 0 degrees (facing forward), kept from the autonomous into TeleOp. */
    private static double zeroTicks;
    private static boolean zeroKnown;

    private final TurretIO io;
    private final KineticMechanismControl control;
    private final KineticMechanismView view;
    private final KineticMechanismView.Ligament barrel;
    private Setpoint setpoint;
    private double goalDeg = Double.NaN;
    private double manualPower = Double.NaN;
    private double power;

    /** The turret on the robot (Robot builds it only when {@code Turret.ENABLED} is true). */
    public Turret(HardwareMap hardwareMap) {
        this(new TurretIOHardware(hardwareMap));
    }

    /** The turret on any {@link TurretIO} (tests use a fake). Zero is set here when none was carried over. */
    public Turret(TurretIO io) {
        if (io == null) throw new IllegalArgumentException("Turret needs a TurretIO");
        this.io = io;
        control = new KineticMechanismControl(NAME, KineticMechanismControl.Type.TURRET)
                .units("deg")
                .ticksPerUnit(RobotConstants.Mechanisms.Turret.TICKS_PER_DEG)
                .softLimits(RobotConstants.Mechanisms.Turret.MIN_DEG, RobotConstants.Mechanisms.Turret.MAX_DEG)
                .maxPower(RobotConstants.Mechanisms.Turret.MAX_POWER)
                .profile(RobotConstants.Mechanisms.Turret.MAX_VELOCITY,
                        RobotConstants.Mechanisms.Turret.MAX_ACCELERATION);
        control.gains().gravity(KineticGains.Gravity.NONE);
        applyGains();
        if (!zeroKnown) zeroHere();
        view = Kinetic.mechanismView(NAME, DRAW_SIZE_IN, DRAW_SIZE_IN);
        barrel = view.root("Center", DRAW_SIZE_IN / 2, DRAW_SIZE_IN / 2)
                .ligament("Turret", DRAW_LENGTH_IN, DRAW_FORWARD_DEG).weight(6);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /**
     * Turns to a named angle (followed live when its value is tuned). update() does the turning; the new goal counts
     * at once, so {@link #atTarget()} is false until the turret gets there (a command finishes on the new turn, not
     * the last one).
     */
    public void aim(Setpoint s) {
        if (s == null) return;
        setpoint = s;
        goalDeg = Double.NaN;
        manualPower = Double.NaN;
        control.goTo(s.degrees());
    }

    /** Turns to an angle in degrees (counterclockwise positive), clamped to the soft limits. NaN is ignored. */
    public void aim(double degrees) {
        if (Double.isNaN(degrees) || Double.isInfinite(degrees)) return;
        setpoint = null;
        goalDeg = degrees;
        manualPower = Double.NaN;
        control.goTo(degrees);
    }

    /**
     * Turns at this power (-1 to 1, counterclockwise positive; a driver's stick), clamped to {@code MAX_POWER} and 0
     * toward a soft limit the turret is at or past. Holds no angle: call {@link #aim} to hold one again.
     */
    public void manual(double power) {
        setpoint = null;
        goalDeg = Double.NaN;
        manualPower = Double.isNaN(power) ? 0 : power;
        control.power(manualPower);
    }

    /** Stops driving the motor now (it brakes) and forgets the target. */
    public void stop() {
        setpoint = null;
        goalDeg = Double.NaN;
        manualPower = Double.NaN;
        control.stop();
        send(0);
    }

    /** For autos: starts the turn and finishes at the target (register it with KineticNamedCommands). */
    public KineticCommand command(final Setpoint s) {
        return new KineticCommand() {
            @Override
            public void initialize() {
                aim(s);
            }

            @Override
            public void execute() {
                // the OpMode loop calls update()
            }

            @Override
            public boolean isFinished() {
                return atTarget();
            }

            @Override
            public void end(boolean interrupted) {
                // the turret holds the target
            }
        };
    }

    /** Makes the current angle 0 degrees. Only with the turret facing forward. */
    public void zeroHere() {
        zeroTicks = io.positionTicks();
        zeroKnown = true;
        control.stop(); // forgets the last position, so the jump to zero is not read as motion
    }

    /** Forgets the zero carried between OpModes, so the next Turret built zeroes where it is (tests; a new robot). */
    public static void forgetZero() {
        zeroKnown = false;
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /** Runs the controller and sets the motor power. Call every loop. */
    public void update() {
        applyGains();
        control.tolerance(RobotConstants.Mechanisms.Turret.TOLERANCE_DEG);
        if (setpoint != null) control.goTo(setpoint.degrees());
        else if (!Double.isNaN(goalDeg)) control.goTo(goalDeg);
        else if (!Double.isNaN(manualPower)) control.power(manualPower);
        send(control.update(io.positionTicks() - zeroTicks, io.velocityTicksPerSec(), io.batteryVolts()));
        barrel.angle(DRAW_FORWARD_DEG + control.position()).targetAngle(DRAW_FORWARD_DEG + goal()); // NaN hides
        view.send();
    }

    private void applyGains() {
        control.gains().set(RobotConstants.Mechanisms.Turret.KP, RobotConstants.Mechanisms.Turret.KI,
                RobotConstants.Mechanisms.Turret.KD, RobotConstants.Mechanisms.Turret.KS,
                RobotConstants.Mechanisms.Turret.KV, RobotConstants.Mechanisms.Turret.KA, 0);
    }

    private void send(double p) {
        power = p;
        io.setPower(p);
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /** True when the turn is finished at the target (false while driven by {@link #manual(double)}). */
    public boolean atTarget() {
        return control.atTarget();
    }

    /** The turret's angle in degrees, counterclockwise from forward (from the last update). */
    public double position() {
        return control.position();
    }

    /**
     * The target angle in degrees after the soft limits, or NaN with no aim (before the first, under
     * {@link #manual(double)} power, and after {@link #stop()}).
     */
    public double goal() {
        return setpoint == null && Double.isNaN(goalDeg) ? Double.NaN : control.goal();
    }

    /** The named angle last asked for, or null (a raw angle, manual, or stopped). */
    public Setpoint setpoint() {
        return setpoint;
    }

    /** The power last sent to the motor. */
    public double power() {
        return power;
    }

    /** The controller, for its readouts (error, applied volts, time left). */
    public KineticMechanismControl control() {
        return control;
    }
}
