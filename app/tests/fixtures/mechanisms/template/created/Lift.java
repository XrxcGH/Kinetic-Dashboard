package org.firstinspires.ftc.teamcode.subsystems.mechanisms;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommands;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.teamcode.RobotConstants;

// Created by Kinetic Mechanism Setup on 2026-12-19 from the starter template's map. Every value it reads is in
// RobotConstants.Mechanisms.Lift; Kinetic never replaces this file.
/**
 * A linear slide lifted by one or two motors, in inches above its bottom stop. Every number comes from
 * {@code RobotConstants.Mechanisms.Lift} (configuration names from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Lift lift = new Lift(hardwareMap);        // once, at INIT (Robot builds it when Lift.ENABLED is true)
 *   lift.goTo(Lift.Setpoint.SCORE);           // any time: the move starts once zero is known
 *   lift.update();                            // every loop after START: homes first, then moves
 * </pre>
 *
 * <p>Control: Kinetic's {@link KineticMechanismControl} (type LIFT) with a trapezoid profile ({@code MAX_VELOCITY},
 * {@code MAX_ACCELERATION}), volt feedforward with a constant gravity term (kS, kG, kV, kA), and PID (kP, kI, kD). The
 * gains and the setpoints are read every loop, so a value tuned live in the Kinetic app takes effect at once; limits,
 * geometry, and the profile are read when the lift is built.
 *
 * <p>Homing: the first {@link #update()} drives down at {@code HOME_VOLTS} until the bottom limit switch reads pressed
 * ({@code HAS_LIMIT_SWITCH}) or, with no switch, until the encoder stalls; that position is zero. Homing moves the lift,
 * so call update() only after START (no motor may move during INIT). Zero carries over: the encoder is never reset and
 * zero is kept in a static field, so TeleOp keeps the zero that the autonomous found. While the switch reads pressed,
 * the lift never drives further down.
 *
 * <p>The motors run in RUN_WITHOUT_ENCODER (the gains are volts; the hub's own speed loop would stack under this one)
 * and brake at zero power. Publishes "Lift/..." through the controller (Setpoint, Goal, Measured, Output, AtTarget,
 * Error, Velocity, and AppliedVolts) and the drawing "Lift/State" ({@link KineticMechanismView}).
 *
 * <p>The hardware is behind {@link LiftIO}, so unit tests drive this class with a fake.
 */
public class Lift {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Lift";

    /** The named positions; each reads its value from {@code RobotConstants.Mechanisms.Lift} when used. */
    public enum Setpoint {
        STOW, INTAKE, SCORE;

        /** This position in inches, from RobotConstants (tunable live). */
        public double inches() {
            switch (this) {
                case INTAKE:
                    return RobotConstants.Mechanisms.Lift.INTAKE_IN;
                case SCORE:
                    return RobotConstants.Mechanisms.Lift.SCORE_IN;
                case STOW:
                default:
                    return RobotConstants.Mechanisms.Lift.STOW_IN;
            }
        }
    }

    /** The lift's hardware: the encoder on the left motor, the bottom limit switch, the battery, and the motors. */
    public interface LiftIO {
        /** The left motor's encoder position in ticks (never reset). */
        double positionTicks();

        /** The left motor's encoder velocity in ticks per second. */
        double velocityTicksPerSec();

        /** True while the bottom limit switch reads pressed; false with no switch. */
        boolean limitPressed();

        /** The battery voltage, or NaN with no reading. */
        double batteryVolts();

        /** Sets both motors to this power, from -1 to 1 (positive lifts). */
        void setPower(double power);
    }

    /** The lift's motors, limit switch, and battery on the robot. Throws if a configured name is missing. */
    public static final class LiftIOHardware implements LiftIO {
        private final DcMotorEx left;
        private final DcMotorEx right;
        private final DigitalChannel limit;
        private final MechanismBattery battery;
        private double lastPower = Double.NaN;

        /** Finds and sets up the lift's devices from RobotConstants. */
        public LiftIOHardware(HardwareMap hardwareMap) {
            left = motor(hardwareMap, RobotConstants.Hardware.LIFT_LEFT, RobotConstants.Mechanisms.Lift.LEFT_DIRECTION);
            right = RobotConstants.Mechanisms.Lift.HAS_RIGHT_MOTOR
                    ? motor(hardwareMap, RobotConstants.Hardware.LIFT_RIGHT,
                    RobotConstants.Mechanisms.Lift.RIGHT_DIRECTION)
                    : null;
            if (RobotConstants.Mechanisms.Lift.HAS_LIMIT_SWITCH) {
                limit = hardwareMap.get(DigitalChannel.class, RobotConstants.Hardware.LIFT_LIMIT);
                limit.setMode(DigitalChannel.Mode.INPUT);
            } else {
                limit = null;
            }
            battery = new MechanismBattery(hardwareMap);
        }

        private static DcMotorEx motor(HardwareMap hardwareMap, String name, DcMotorSimple.Direction direction) {
            DcMotorEx m = hardwareMap.get(DcMotorEx.class, name);
            m.setDirection(direction);
            m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); // no encoder reset: zero carries over
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
            return m;
        }

        @Override
        public double positionTicks() {
            return left.getCurrentPosition();
        }

        @Override
        public double velocityTicksPerSec() {
            return left.getVelocity();
        }

        @Override
        public boolean limitPressed() {
            return limit != null && limit.getState() == RobotConstants.Mechanisms.Lift.LIMIT_PRESSED_STATE;
        }

        @Override
        public double batteryVolts() {
            return battery.volts();
        }

        @Override
        public void setPower(double power) {
            if (power == lastPower) return; // each write costs bus time
            lastPower = power;
            left.setPower(power);
            if (right != null) right.setPower(power);
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Width of the drawing canvas in inches. */
    private static final double DRAW_WIDTH_IN = 12;
    /** Drawn height of the fixed stage (the lift's travel is added on top). */
    private static final double DRAW_BASE_IN = 4;

    // ------------------------------------------------------------------------------------------------ state

    /** The encoder reading at zero, kept from the autonomous into TeleOp. */
    private static double zeroTicks;
    private static boolean zeroKnown;

    private final LiftIO io;
    private final KineticMechanismControl control;
    private final Homing homing = new Homing();
    private final KineticMechanismView view;
    private final KineticMechanismView.Ligament stage;
    private Setpoint setpoint;
    private double goalIn = Double.NaN;
    private double power;

    /** The lift on the robot (Robot builds it only when {@code Lift.ENABLED} is true). */
    public Lift(HardwareMap hardwareMap) {
        this(new LiftIOHardware(hardwareMap));
    }

    /** The lift on any {@link LiftIO} (tests use a fake). */
    public Lift(LiftIO io) {
        if (io == null) throw new IllegalArgumentException("Lift needs a LiftIO");
        this.io = io;
        control = new KineticMechanismControl(NAME, KineticMechanismControl.Type.LIFT)
                .units("in")
                .ticksPerUnit(RobotConstants.Mechanisms.Lift.TICKS_PER_IN)
                .softLimits(RobotConstants.Mechanisms.Lift.MIN_IN, RobotConstants.Mechanisms.Lift.MAX_IN)
                .maxPower(RobotConstants.Mechanisms.Lift.MAX_POWER)
                .profile(RobotConstants.Mechanisms.Lift.MAX_VELOCITY, RobotConstants.Mechanisms.Lift.MAX_ACCELERATION);
        control.gains().gravity(KineticGains.Gravity.STATIC);
        applyGains();
        if (zeroKnown) homing.markHomed();
        double top = Math.max(RobotConstants.Mechanisms.Lift.MAX_IN, 0);
        view = Kinetic.mechanismView(NAME, DRAW_WIDTH_IN, DRAW_BASE_IN + top + 2);
        stage = view.root("Base", DRAW_WIDTH_IN / 2, 1).ligament("Stage", DRAW_BASE_IN, 90).minLength(DRAW_BASE_IN)
                .weight(6);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /**
     * Moves to a named position (followed live when its value is tuned). update() does the moving; the new goal counts
     * at once, so {@link #atTarget()} is false until the lift gets there (a command finishes on the new move, not the
     * last one).
     */
    public void goTo(Setpoint s) {
        if (s == null) return;
        setpoint = s;
        goalIn = Double.NaN;
        control.goTo(s.inches());
    }

    /** Moves to a position in inches, kept inside {@code MIN_IN} to {@code MAX_IN}. NaN is ignored. */
    public void goTo(double inches) {
        if (Double.isNaN(inches) || Double.isInfinite(inches)) return;
        setpoint = null;
        goalIn = inches;
        control.goTo(inches);
    }

    /** Stops driving the motors now (they brake) and forgets the target. Homing still runs on the next update(). */
    public void stop() {
        setpoint = null;
        goalIn = Double.NaN;
        control.stop();
        send(0);
    }

    /** For autos: starts the move and finishes at the target (register it with KineticNamedCommands). */
    public KineticCommand command(final Setpoint s) {
        return new KineticCommand() {
            @Override
            public void initialize() {
                goTo(s);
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
                // the lift holds the target
            }
        };
    }

    /** Sets zero here. Only with the lift resting on its bottom stop. */
    public void zeroHere() {
        setZero(io.positionTicks());
    }

    /** Forgets zero, so the next update() homes again (for example after a belt slipped). */
    public void rehome() {
        zeroKnown = false;
        control.stop();
        homing.restart();
    }

    /** Forgets the zero carried between OpModes, so the next Lift built homes (tests; a new robot). */
    public static void forgetZero() {
        zeroKnown = false;
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /** Homes when zero is not known, else runs the controller and sets the motor power. Call every loop after START. */
    public void update() {
        double pos = io.positionTicks();
        double vel = io.velocityTicksPerSec();
        double batt = io.batteryVolts();
        boolean bottom = RobotConstants.Mechanisms.Lift.HAS_LIMIT_SWITCH && io.limitPressed();
        if (!homing.homed()) {
            Homing.State s = homing.step(KineticCommands.nowS(), RobotConstants.Mechanisms.Lift.HAS_LIMIT_SWITCH,
                    bottom, vel, RobotConstants.Mechanisms.Lift.HOME_STALL_TPS,
                    RobotConstants.Mechanisms.Lift.HOME_STALL_S, RobotConstants.Mechanisms.Lift.HOME_TIMEOUT_S);
            if (s == Homing.State.HOMED) {
                setZero(pos);
                send(0);
            } else if (s == Homing.State.HOMING) {
                send(MechanismBattery.clamp(-RobotConstants.Mechanisms.Lift.HOME_VOLTS
                        / MechanismBattery.orNominal(batt), RobotConstants.Mechanisms.Lift.MAX_POWER));
            } else {
                send(0);
            }
            draw();
            return;
        }
        applyGains();
        control.tolerance(RobotConstants.Mechanisms.Lift.TOLERANCE_IN).limitReverse(bottom);
        if (setpoint != null) control.goTo(setpoint.inches());
        else if (!Double.isNaN(goalIn)) control.goTo(goalIn);
        send(control.update(pos - zeroTicks, vel, batt));
        draw();
    }

    private void send(double p) {
        power = p;
        io.setPower(p);
    }

    private void applyGains() {
        control.gains().set(RobotConstants.Mechanisms.Lift.KP, RobotConstants.Mechanisms.Lift.KI,
                RobotConstants.Mechanisms.Lift.KD, RobotConstants.Mechanisms.Lift.KS,
                RobotConstants.Mechanisms.Lift.KV, RobotConstants.Mechanisms.Lift.KA,
                RobotConstants.Mechanisms.Lift.KG);
    }

    private void setZero(double ticks) {
        zeroTicks = ticks;
        zeroKnown = true;
        homing.markHomed();
        control.stop(); // forgets the last position, so the jump to zero is not read as motion
    }

    private void draw() {
        boolean homed = homing.homed();
        double goal = goal();
        stage.length(homed ? DRAW_BASE_IN + control.position() : Double.NaN)
                .targetLength(homed && !Double.isNaN(goal) ? DRAW_BASE_IN + goal : Double.NaN);
        view.send();
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /** True when zero is known and the move is finished at the target. */
    public boolean atTarget() {
        return homing.homed() && control.atTarget();
    }

    /** True once zero is known. */
    public boolean isHomed() {
        return homing.homed();
    }

    /** True when homing gave up after {@code HOME_TIMEOUT_S} (the motors are off; check the lift, then rehome()). */
    public boolean homingFailed() {
        return homing.state() == Homing.State.FAILED;
    }

    /** Where the lift is, in inches above zero (from the last update). */
    public double position() {
        return control.position();
    }

    /**
     * The target in inches (clamped to the limits), or NaN with no target (before the first move after homing, and
     * after {@link #stop()}).
     */
    public double goal() {
        return setpoint == null && Double.isNaN(goalIn) ? Double.NaN : control.goal();
    }

    /** The named position last asked for, or null (a raw position, or stopped). */
    public Setpoint setpoint() {
        return setpoint;
    }

    /** The power last sent to the motors (homing included). */
    public double power() {
        return power;
    }

    /** The controller, for its readouts (error, applied volts, time left). */
    public KineticMechanismControl control() {
        return control;
    }
}
