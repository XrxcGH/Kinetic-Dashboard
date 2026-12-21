// The starter template's mechanism classes as text, for path A's rule 2 "missing class" (MECHANISM-TOOLS-SPEC §4.2.2
// row A, §4.2.5 rule 2, §6.2; item 11 S56).  Each is the Kinetic FTC Template's own subsystems/mechanisms/<Section>.java
// (template main 2e770b5, the path B shape on KineticMechanismControl), so a re-created class keeps the API that the
// template's Robot, Superstructure, and tests call.  codegen.ts generateTemplateClass fills the placeholders:
// @PKG@ (the class's package), @ROOT@ (the package of RobotConstants), @HEADER@ (the dated "created by Kinetic" line),
// and @SETPOINTS@ (the Setpoint enum, built from the setpoint members the template's map lists).  Data only: no
// imports, no logic.  Generic names only (the template's own); no team data.

const TEMPLATE_LIFT_JAVA = `package @PKG@;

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

import @ROOT@.RobotConstants;

@HEADER@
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

@SETPOINTS@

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
`;

const TEMPLATE_ARM_JAVA = `package @PKG@;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticInput;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommands;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareMap;

import @ROOT@.RobotConstants;

@HEADER@
/**
 * A motor-driven arm that swings up from a bottom stop, in degrees, written in the IO layer shape: the hardware is
 * read into an {@link ArmInputs} object once per loop, the inputs are published with {@code Kinetic.inputs}, and the
 * control reads only the inputs. Every number comes from {@code RobotConstants.Mechanisms.Arm} (configuration names
 * from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Arm arm = new Arm(hardwareMap);           // once, at INIT (or new Arm(io) with any ArmIO: a fake, a simulation)
 *   arm.goTo(Arm.Setpoint.SCORE);             // any time: the move starts once zero is known
 *   arm.update();                             // every loop after START: inputs, homing, control, output
 * </pre>
 *
 * <p>Each {@link #update()}: {@code io.updateInputs(inputs)}, then {@code Kinetic.inputs("Arm", inputs)} (the topics
 * "Arm/positionTicks", "Arm/velocityTicks", "Arm/batteryVolts", "Arm/limitPressed", and "Arm/motorVolts"), then homing
 * or the controller, then {@code io.setVolts(...)}. Because the control never touches the hardware, the same class
 * runs on the robot ({@link ArmIOHardware}), in unit tests (a fake {@link ArmIO}), and against a simulated arm. No
 * AdvantageKit and no annotation processor: plain Java 8, so it also works in OnBot Java.
 *
 * <p>Control: Kinetic's {@link KineticMechanismControl} (type ARM) with a trapezoid profile, volt feedforward with a
 * cosine gravity term (kG, which other libraries call kCos, scaled by the cosine of the angle from
 * {@code HORIZONTAL_DEG}), and PID. Gains and setpoints are read every loop (tunable live); limits, geometry, and the
 * profile are read when the arm is built.
 *
 * <p>Homing: the first update() drives down at {@code HOME_VOLTS} until the bottom limit switch reads pressed
 * ({@code HAS_LIMIT_SWITCH}) or, with no switch, until the encoder stalls on the bottom stop; that angle is zero.
 * Homing moves the arm, so call update() only after START. Zero carries over between OpModes (the encoder is never
 * reset; zero is kept in a static field). While the switch reads pressed, the arm never drives further down.
 *
 * <p>Publishes "Arm/..." through the controller (Setpoint, Goal, Measured, Output, AtTarget, Error, Velocity, and
 * AppliedVolts), the inputs above, and the drawing "Arm/State" ({@link KineticMechanismView}).
 */
public class Arm {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Arm";

@SETPOINTS@

    // ------------------------------------------------------------------------------------------------ IO layer

    /**
     * Everything the arm reads from its hardware in one loop. Public fields, so {@code Kinetic.inputs} publishes each
     * one as "Arm/&lt;field&gt;" (only changed values are sent). The names differ from the controller's own leaves
     * (Position, Velocity, AppliedVolts) so the two never mix in the app.
     */
    public static class ArmInputs {
        /** The motor's encoder position in ticks (never reset; zero is applied by the Arm). */
        @KineticInput(units = "ticks")
        public double positionTicks;
        /** The motor's encoder velocity in ticks per second. */
        @KineticInput(units = "ticks/s")
        public double velocityTicks;
        /** The battery voltage, or NaN with no reading yet. */
        @KineticInput(units = "V")
        public double batteryVolts = Double.NaN;
        /** True while the bottom limit switch reads pressed; false with no switch. */
        public boolean limitPressed;
        /** The volts last sent to the motor (power times the battery volts). */
        @KineticInput(units = "V")
        public double motorVolts;
    }

    /** The arm's hardware: fills the inputs and takes the output in volts. */
    public interface ArmIO {
        /** Reads every sensor into {@code inputs} (called once per loop, before anything reads them). */
        void updateInputs(ArmInputs inputs);

        /**
         * Drives the motor at this many volts (positive swings up): the power is the volts divided by the battery
         * volts reported in the last {@link #updateInputs}, clamped to -1..1.
         */
        void setVolts(double volts);
    }

    /** The arm's motor, limit switch, and battery on the robot. Throws if a configured name is missing. */
    public static final class ArmIOHardware implements ArmIO {
        private final DcMotorEx motor;
        private final DigitalChannel limit;
        private final MechanismBattery battery;
        private double batteryVolts = Double.NaN;
        private double lastPower = Double.NaN;
        private double motorVolts;

        /** Finds and sets up the arm's devices from RobotConstants. */
        public ArmIOHardware(HardwareMap hardwareMap) {
            motor = hardwareMap.get(DcMotorEx.class, RobotConstants.Hardware.ARM);
            motor.setDirection(RobotConstants.Mechanisms.Arm.DIRECTION);
            motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); // no encoder reset: zero carries over
            motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
            if (RobotConstants.Mechanisms.Arm.HAS_LIMIT_SWITCH) {
                limit = hardwareMap.get(DigitalChannel.class, RobotConstants.Hardware.ARM_LIMIT);
                limit.setMode(DigitalChannel.Mode.INPUT);
            } else {
                limit = null;
            }
            battery = new MechanismBattery(hardwareMap);
        }

        @Override
        public void updateInputs(ArmInputs inputs) {
            inputs.positionTicks = motor.getCurrentPosition();
            inputs.velocityTicks = motor.getVelocity();
            batteryVolts = battery.volts();
            inputs.batteryVolts = batteryVolts;
            inputs.limitPressed = limit != null
                    && limit.getState() == RobotConstants.Mechanisms.Arm.LIMIT_PRESSED_STATE;
            inputs.motorVolts = motorVolts;
        }

        @Override
        public void setVolts(double volts) {
            double batt = MechanismBattery.orNominal(batteryVolts);
            double power = MechanismBattery.clamp(volts / batt, 1);
            motorVolts = power * batt;
            if (power == lastPower) return; // each write costs bus time
            lastPower = power;
            motor.setPower(power);
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Size of the square drawing canvas in inches (the arm swings around its middle). */
    private static final double DRAW_SIZE_IN = 30;
    /** Drawn arm length in inches. */
    private static final double DRAW_LENGTH_IN = 12;

    // ------------------------------------------------------------------------------------------------ state

    /** The encoder reading at zero, kept from the autonomous into TeleOp. */
    private static double zeroTicks;
    private static boolean zeroKnown;

    private final ArmIO io;
    private final ArmInputs inputs = new ArmInputs();
    private final KineticMechanismControl control;
    private final Homing homing = new Homing();
    private final KineticMechanismView view;
    private final KineticMechanismView.Ligament link;
    private Setpoint setpoint;
    private double goalDeg = Double.NaN;
    private double volts;

    /** The arm on the robot (Robot builds it only when {@code Arm.ENABLED} is true). */
    public Arm(HardwareMap hardwareMap) {
        this(new ArmIOHardware(hardwareMap));
    }

    /** The arm on any {@link ArmIO} (a fake in unit tests, a simulated arm in simulation tests). */
    public Arm(ArmIO io) {
        if (io == null) throw new IllegalArgumentException("Arm needs an ArmIO");
        this.io = io;
        control = new KineticMechanismControl(NAME, KineticMechanismControl.Type.ARM)
                .units("deg")
                .ticksPerUnit(RobotConstants.Mechanisms.Arm.TICKS_PER_DEG)
                .softLimits(RobotConstants.Mechanisms.Arm.MIN_DEG, RobotConstants.Mechanisms.Arm.MAX_DEG)
                .maxPower(RobotConstants.Mechanisms.Arm.MAX_POWER)
                .profile(RobotConstants.Mechanisms.Arm.MAX_VELOCITY, RobotConstants.Mechanisms.Arm.MAX_ACCELERATION);
        control.gains().gravity(KineticGains.Gravity.COSINE)
                .cosineZero(RobotConstants.Mechanisms.Arm.HORIZONTAL_DEG, 180 / Math.PI);
        applyGains();
        if (zeroKnown) homing.markHomed();
        view = Kinetic.mechanismView(NAME, DRAW_SIZE_IN, DRAW_SIZE_IN);
        link = view.root("Pivot", DRAW_SIZE_IN / 2, DRAW_SIZE_IN / 2).ligament("Arm", DRAW_LENGTH_IN, 0).weight(6);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /**
     * Moves to a named angle (followed live when its value is tuned). update() does the moving; the new goal counts at
     * once, so {@link #atTarget()} is false until the arm gets there (a command finishes on the new move, not the last
     * one).
     */
    public void goTo(Setpoint s) {
        if (s == null) return;
        setpoint = s;
        goalDeg = Double.NaN;
        control.goTo(s.degrees());
    }

    /** Moves to an angle in degrees, kept inside {@code MIN_DEG} to {@code MAX_DEG}. NaN is ignored. */
    public void goTo(double degrees) {
        if (Double.isNaN(degrees) || Double.isInfinite(degrees)) return;
        setpoint = null;
        goalDeg = degrees;
        control.goTo(degrees);
    }

    /** Stops driving the motor now (it brakes) and forgets the target. Homing still runs on the next update(). */
    public void stop() {
        setpoint = null;
        goalDeg = Double.NaN;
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
                // the arm holds the target
            }
        };
    }

    /** Sets zero at the angle read in the last update(). Only with the arm resting on its bottom stop. */
    public void zeroHere() {
        setZero(inputs.positionTicks);
    }

    /** Forgets zero, so the next update() homes again (for example after a gear slipped). */
    public void rehome() {
        zeroKnown = false;
        control.stop();
        homing.restart();
    }

    /** Forgets the zero carried between OpModes, so the next Arm built homes (tests; a new robot). */
    public static void forgetZero() {
        zeroKnown = false;
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /**
     * Reads and publishes the inputs, then homes when zero is not known, else runs the controller and sends the volts.
     * Call every loop after START.
     */
    public void update() {
        io.updateInputs(inputs);
        Kinetic.inputs(NAME, inputs);
        boolean bottom = RobotConstants.Mechanisms.Arm.HAS_LIMIT_SWITCH && inputs.limitPressed;
        double batt = MechanismBattery.orNominal(inputs.batteryVolts);
        if (!homing.homed()) {
            Homing.State s = homing.step(KineticCommands.nowS(), RobotConstants.Mechanisms.Arm.HAS_LIMIT_SWITCH,
                    bottom, inputs.velocityTicks, RobotConstants.Mechanisms.Arm.HOME_STALL_TPS,
                    RobotConstants.Mechanisms.Arm.HOME_STALL_S, RobotConstants.Mechanisms.Arm.HOME_TIMEOUT_S);
            if (s == Homing.State.HOMED) {
                setZero(inputs.positionTicks);
                send(0);
            } else if (s == Homing.State.HOMING) {
                double p = MechanismBattery.clamp(-RobotConstants.Mechanisms.Arm.HOME_VOLTS / batt,
                        RobotConstants.Mechanisms.Arm.MAX_POWER);
                send(p * batt);
            } else {
                send(0);
            }
            draw();
            return;
        }
        applyGains();
        control.tolerance(RobotConstants.Mechanisms.Arm.TOLERANCE_DEG).limitReverse(bottom);
        if (setpoint != null) control.goTo(setpoint.degrees());
        else if (!Double.isNaN(goalDeg)) control.goTo(goalDeg);
        double power = control.update(inputs.positionTicks - zeroTicks, inputs.velocityTicks, inputs.batteryVolts);
        send(power * batt); // the motor gets power times the battery volts the IO reported
        draw();
    }

    private void send(double v) {
        volts = v;
        io.setVolts(v);
    }

    private void applyGains() {
        control.gains().set(RobotConstants.Mechanisms.Arm.KP, RobotConstants.Mechanisms.Arm.KI,
                RobotConstants.Mechanisms.Arm.KD, RobotConstants.Mechanisms.Arm.KS,
                RobotConstants.Mechanisms.Arm.KV, RobotConstants.Mechanisms.Arm.KA,
                RobotConstants.Mechanisms.Arm.KG);
    }

    private void setZero(double ticks) {
        zeroTicks = ticks;
        zeroKnown = true;
        homing.markHomed();
        control.stop(); // forgets the last position, so the jump to zero is not read as motion
    }

    private void draw() {
        boolean homed = homing.homed();
        double horizontal = RobotConstants.Mechanisms.Arm.HORIZONTAL_DEG;
        double goal = goal();
        link.angle(homed ? control.position() - horizontal : Double.NaN)
                .targetAngle(homed && !Double.isNaN(goal) ? goal - horizontal : Double.NaN);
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

    /** True when homing gave up after {@code HOME_TIMEOUT_S} (the motor is off; check the arm, then rehome()). */
    public boolean homingFailed() {
        return homing.state() == Homing.State.FAILED;
    }

    /** The arm's angle in degrees above zero (from the last update). */
    public double position() {
        return control.position();
    }

    /**
     * The target angle in degrees (clamped to the limits), or NaN with no target (before the first move after homing,
     * and after {@link #stop()}).
     */
    public double goal() {
        return setpoint == null && Double.isNaN(goalDeg) ? Double.NaN : control.goal();
    }

    /** The named angle last asked for, or null (a raw angle, or stopped). */
    public Setpoint setpoint() {
        return setpoint;
    }

    /** The volts last sent to the IO (homing included). */
    public double volts() {
        return volts;
    }

    /** The inputs read in the last update (read only: the IO fills them). */
    public ArmInputs inputs() {
        return inputs;
    }

    /** The controller, for its readouts (error, applied volts, time left). */
    public KineticMechanismControl control() {
        return control;
    }
}
`;

const TEMPLATE_FLYWHEEL_JAVA = `package @PKG@;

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

const TEMPLATE_TURRET_JAVA = `package @PKG@;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

import @ROOT@.RobotConstants;

@HEADER@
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

@SETPOINTS@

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
`;

const TEMPLATE_INTAKE_JAVA = `package @PKG@;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import @ROOT@.RobotConstants;

@HEADER@
/**
 * A roller intake run open loop by one motor or by two continuous-rotation servos ({@code USE_SERVOS}), with an
 * optional distance sensor that tells when it holds a game piece. Every number comes from
 * {@code RobotConstants.Mechanisms.Intake} (configuration names from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Intake intake = new Intake(hardwareMap);  // once, at INIT (Robot builds it when Intake.ENABLED is true)
 *   intake.run(Intake.Setpoint.IN);           // pull game pieces in (it switches to HOLD once the sensor sees one)
 *   intake.update();                          // every loop
 * </pre>
 *
 * <p>Setpoints are powers: {@code IN_POWER} pulls game pieces in, {@code OUT_POWER} (negative) pushes them out, and
 * {@code HOLD_POWER} keeps a held piece in place. With a sensor ({@code HAS_SENSOR}), IN switches to HOLD by itself
 * once a piece is closer than {@code SENSOR_DISTANCE_CM}. The powers are read every loop (tunable live).
 *
 * <p>Control: Kinetic's {@link KineticMechanismControl} (type ROLLER) in open-loop power mode, which clamps the power
 * to {@code MAX_POWER} and publishes "Intake/..." (Output and AppliedVolts) for the app's graphs; the drawing is
 * "Intake/State" ({@link KineticMechanismView}). The hardware is behind {@link IntakeIO}, so unit tests drive this
 * class with a fake.
 */
public class Intake {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Intake";

@SETPOINTS@

    /** The intake's hardware: the rollers, the piece sensor, and the battery. */
    public interface IntakeIO {
        /** Sets the roller power, from -1 to 1 (positive pulls game pieces in). */
        void setPower(double power);

        /** The piece sensor's distance in centimeters, or NaN with no sensor or no reading. */
        double pieceDistanceCm();

        /** The battery voltage, or NaN with no reading. */
        double batteryVolts();
    }

    /** The intake's motor or servos, sensor, and battery on the robot. Throws if a configured name is missing. */
    public static final class IntakeIOHardware implements IntakeIO {
        private final DcMotorEx motor;
        private final CRServo left;
        private final CRServo right;
        private final DistanceSensor sensor;
        private final MechanismBattery battery;
        private double lastPower = Double.NaN;

        /** Finds and sets up the intake's devices from RobotConstants. */
        public IntakeIOHardware(HardwareMap hardwareMap) {
            if (RobotConstants.Mechanisms.Intake.USE_SERVOS) {
                motor = null;
                left = hardwareMap.get(CRServo.class, RobotConstants.Hardware.INTAKE_SERVO_LEFT);
                left.setDirection(RobotConstants.Mechanisms.Intake.LEFT_SERVO_DIRECTION);
                right = hardwareMap.get(CRServo.class, RobotConstants.Hardware.INTAKE_SERVO_RIGHT);
                right.setDirection(RobotConstants.Mechanisms.Intake.RIGHT_SERVO_DIRECTION);
            } else {
                left = null;
                right = null;
                motor = hardwareMap.get(DcMotorEx.class, RobotConstants.Hardware.INTAKE);
                motor.setDirection(RobotConstants.Mechanisms.Intake.DIRECTION);
                motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
                motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
            }
            sensor = RobotConstants.Mechanisms.Intake.HAS_SENSOR
                    ? hardwareMap.get(DistanceSensor.class, RobotConstants.Hardware.INTAKE_SENSOR)
                    : null;
            battery = new MechanismBattery(hardwareMap);
        }

        @Override
        public void setPower(double power) {
            if (power == lastPower) return; // each write costs bus time
            lastPower = power;
            if (motor != null) {
                motor.setPower(power);
            } else {
                left.setPower(power);
                right.setPower(power);
            }
        }

        @Override
        public double pieceDistanceCm() {
            return sensor == null ? Double.NaN : sensor.getDistance(DistanceUnit.CM);
        }

        @Override
        public double batteryVolts() {
            return battery.volts();
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Size of the square drawing canvas in inches. */
    private static final double DRAW_SIZE_IN = 8;
    /** Drawn roller radius in inches. */
    private static final double DRAW_RADIUS_IN = 2;

    // ------------------------------------------------------------------------------------------------ state

    private final IntakeIO io;
    private final KineticMechanismControl control;
    private final KineticMechanismView view;
    private final KineticMechanismView.Wheel rollers;
    private Setpoint setpoint;
    private boolean hasPiece;
    private double power;

    /** The intake on the robot (Robot builds it only when {@code Intake.ENABLED} is true). */
    public Intake(HardwareMap hardwareMap) {
        this(new IntakeIOHardware(hardwareMap));
    }

    /** The intake on any {@link IntakeIO} (tests use a fake). */
    public Intake(IntakeIO io) {
        if (io == null) throw new IllegalArgumentException("Intake needs an IntakeIO");
        this.io = io;
        control = new KineticMechanismControl(NAME, KineticMechanismControl.Type.ROLLER)
                .maxPower(RobotConstants.Mechanisms.Intake.MAX_POWER); // open loop: no encoder is read
        view = Kinetic.mechanismView(NAME, DRAW_SIZE_IN, DRAW_SIZE_IN);
        rollers = view.root("Axle", DRAW_SIZE_IN / 2, DRAW_SIZE_IN / 2).wheel("Rollers", DRAW_RADIUS_IN);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /** Runs the rollers at a named power. update() sends it. */
    public void run(Setpoint s) {
        setpoint = s;
    }

    /** Stops the rollers now. */
    public void stop() {
        setpoint = null;
        control.stop();
        send(0);
    }

    /**
     * For autos: runs the rollers and finishes when the job is done (register it with KineticNamedCommands). IN
     * finishes once a game piece is held and OUT once none is; without a sensor, and for HOLD, it finishes at once.
     */
    public KineticCommand command(final Setpoint s) {
        return new KineticCommand() {
            @Override
            public void initialize() {
                run(s);
            }

            @Override
            public void execute() {
                // the OpMode loop calls update()
            }

            @Override
            public boolean isFinished() {
                return done(s);
            }

            @Override
            public void end(boolean interrupted) {
                // the rollers keep running (IN has already switched to HOLD; call stop() after OUT)
            }
        };
    }

    /** True when the job of {@code s} is done (see {@link #command(Setpoint)}). */
    boolean done(Setpoint s) {
        if (!RobotConstants.Mechanisms.Intake.HAS_SENSOR) return true;
        if (s == Setpoint.IN) return hasPiece;
        if (s == Setpoint.OUT) return !hasPiece;
        return true;
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /** Reads the piece sensor, switches IN to HOLD once a piece is held, and sends the roller power. Every loop. */
    public void update() {
        double d = RobotConstants.Mechanisms.Intake.HAS_SENSOR ? io.pieceDistanceCm() : Double.NaN;
        hasPiece = d < RobotConstants.Mechanisms.Intake.SENSOR_DISTANCE_CM; // NaN reads as no piece
        if (setpoint == Setpoint.IN && hasPiece) setpoint = Setpoint.HOLD;
        double want = setpoint == null ? 0 : setpoint.power();
        if (setpoint == null) control.stop();
        else control.power(want);
        send(control.update(0, 0, io.batteryVolts()));
        rollers.speed(power).targetSpeed(want);
        view.send();
    }

    private void send(double p) {
        power = p;
        io.setPower(p);
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /** True when the sensor saw a game piece in the last update (always false without a sensor). */
    public boolean hasPiece() {
        return hasPiece;
    }

    /** The named power running now, or null when stopped. */
    public Setpoint setpoint() {
        return setpoint;
    }

    /** The power last sent to the rollers (after the {@code MAX_POWER} clamp). */
    public double power() {
        return power;
    }

    /** The controller, for its readouts. */
    public KineticMechanismControl control() {
        return control;
    }
}
`;

const TEMPLATE_CLAW_JAVA = `package @PKG@;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticMechanismView;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommands;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.Servo;

import @ROOT@.RobotConstants;

@HEADER@
/**
 * A servo claw with an open and a closed position. Every number comes from {@code RobotConstants.Mechanisms.Claw}
 * (the configuration name from {@code RobotConstants.Hardware}).
 *
 * <pre>
 *   Claw claw = new Claw(hardwareMap);        // once, at INIT (Robot builds it when Claw.ENABLED is true)
 *   claw.set(Claw.Setpoint.CLOSED);           // grab
 *   claw.update();                            // every loop: sends the position when it changed
 *   if (claw.atTarget()) ...                  // MOVE_TIME_S after the last change
 * </pre>
 *
 * <p>A servo reports no position, so the claw counts as there {@code MOVE_TIME_S} after it was last sent a new one.
 * Every position is clamped to {@code MIN_POSITION} to {@code MAX_POSITION}, so the claw never strains against its
 * stops. The setpoints are read every loop (tunable live: a tuned position is sent at once).
 *
 * <p>No feedback loop runs here, so there are no gains; the claw publishes the same readouts the controlled mechanisms
 * do through Kinetic's {@link KineticMechanism} ("Claw/Setpoint", "Claw/Output", and "Claw/AtTarget", with type
 * "servo"), and the drawing "Claw/State" ({@link KineticMechanismView}, the servo horn across a half turn). The
 * hardware is behind {@link ClawIO}, so unit tests drive this class with a fake.
 */
public class Claw {
    /** The Kinetic topic group and mechanism name. */
    public static final String NAME = "Claw";

@SETPOINTS@

    /** The claw's hardware: one servo. */
    public interface ClawIO {
        /** Sends the servo to this position, from 0 to 1. */
        void setPosition(double position);
    }

    /** The claw's servo on the robot. Throws if the configured name is missing. */
    public static final class ClawIOHardware implements ClawIO {
        private final Servo servo;

        /** Finds and sets up the claw's servo from RobotConstants. */
        public ClawIOHardware(HardwareMap hardwareMap) {
            servo = hardwareMap.get(Servo.class, RobotConstants.Hardware.CLAW);
            servo.setDirection(RobotConstants.Mechanisms.Claw.REVERSED ? Servo.Direction.REVERSE
                    : Servo.Direction.FORWARD);
        }

        @Override
        public void setPosition(double position) {
            servo.setPosition(position);
        }
    }

    // ------------------------------------------------------------------------------------------------ drawing

    /** Size of the square drawing canvas in inches. */
    private static final double DRAW_SIZE_IN = 6;
    /** Drawn servo horn length in inches. */
    private static final double DRAW_LENGTH_IN = 2.5;
    /** The drawing turns the horn this many degrees over the servo's 0 to 1 range. */
    private static final double DRAW_RANGE_DEG = 180;

    // ------------------------------------------------------------------------------------------------ state

    private final ClawIO io;
    private final KineticMechanism mechanism;
    private final KineticMechanismView view;
    private final KineticMechanismView.Ligament horn;
    private Setpoint setpoint;
    private double targetPosition = Double.NaN;
    private double sentPosition = Double.NaN;
    private double sentAtS = Double.NaN;

    /** The claw on the robot (Robot builds it only when {@code Claw.ENABLED} is true). */
    public Claw(HardwareMap hardwareMap) {
        this(new ClawIOHardware(hardwareMap));
    }

    /** The claw on any {@link ClawIO} (tests use a fake). */
    public Claw(ClawIO io) {
        if (io == null) throw new IllegalArgumentException("Claw needs a ClawIO");
        this.io = io;
        mechanism = Kinetic.mechanism(NAME).units("position").describe("servo", "position",
                RobotConstants.Mechanisms.Claw.MIN_POSITION, RobotConstants.Mechanisms.Claw.MAX_POSITION);
        view = Kinetic.mechanismView(NAME, DRAW_SIZE_IN, DRAW_SIZE_IN);
        horn = view.root("Servo", DRAW_SIZE_IN / 2, DRAW_SIZE_IN / 2).ligament("Horn", DRAW_LENGTH_IN, 0).weight(4);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /** Sends the claw to a named position (followed live when its value is tuned). update() sends it. */
    public void set(Setpoint s) {
        setpoint = s;
        targetPosition = Double.NaN;
    }

    /** Opens the claw. */
    public void open() {
        set(Setpoint.OPEN);
    }

    /** Closes the claw. */
    public void close() {
        set(Setpoint.CLOSED);
    }

    /** Sends the claw to a servo position from 0 to 1, clamped to the claw's limits. NaN is ignored. */
    public void setPosition(double position) {
        if (Double.isNaN(position) || Double.isInfinite(position)) return;
        setpoint = null;
        targetPosition = position;
    }

    /**
     * Forgets the target: update() sends nothing more, and the servo holds the last position it was sent (a servo has
     * no "off" here).
     */
    public void stop() {
        setpoint = null;
        targetPosition = Double.NaN;
    }

    /** For autos: moves the claw and finishes {@code MOVE_TIME_S} later (register it with KineticNamedCommands). */
    public KineticCommand command(final Setpoint s) {
        return new KineticCommand() {
            @Override
            public void initialize() {
                set(s);
                update(); // send now, so the wait starts with the command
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
                // the servo holds its position
            }
        };
    }

    // ------------------------------------------------------------------------------------------------ every loop

    /** Sends the target position when it changed and publishes. Call every loop. */
    public void update() {
        double target = target();
        if (!Double.isNaN(target) && !(target == sentPosition)) {
            io.setPosition(target);
            sentPosition = target;
            sentAtS = KineticCommands.nowS();
        }
        boolean at = atTarget();
        if (!Double.isNaN(sentPosition)) mechanism.setpoint(sentPosition).output(sentPosition).atTarget(at).send();
        horn.angle(drawAngle(sentPosition)).targetAngle(drawAngle(target));
        view.send();
    }

    /** The target servo position after the limits, or NaN with none. */
    public double target() {
        double p = setpoint != null ? setpoint.position() : targetPosition;
        if (Double.isNaN(p)) return p;
        double lo = RobotConstants.Mechanisms.Claw.MIN_POSITION;
        double hi = RobotConstants.Mechanisms.Claw.MAX_POSITION;
        if (lo > hi) {
            double t = lo;
            lo = hi;
            hi = t;
        }
        return Math.max(lo, Math.min(hi, p));
    }

    private static double drawAngle(double position) {
        return Double.isNaN(position) ? Double.NaN : position * DRAW_RANGE_DEG;
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /**
     * True once {@code MOVE_TIME_S} passed since the last new position was sent and the target has been sent (false
     * before the first position).
     */
    public boolean atTarget() {
        if (Double.isNaN(sentPosition)) return false;
        double target = target();
        if (!Double.isNaN(target) && !(target == sentPosition)) return false;
        return KineticCommands.nowS() - sentAtS >= RobotConstants.Mechanisms.Claw.MOVE_TIME_S;
    }

    /** The servo position last sent, or NaN before the first. */
    public double position() {
        return sentPosition;
    }

    /** The named position last asked for, or null (a raw position, or stopped). */
    public Setpoint setpoint() {
        return setpoint;
    }
}
`;

/** The class text of each starter-template section, with the placeholders above. */
export const TEMPLATE_CLASS_JAVA = {
  Lift: TEMPLATE_LIFT_JAVA,
  Arm: TEMPLATE_ARM_JAVA,
  Flywheel: TEMPLATE_FLYWHEEL_JAVA,
  Turret: TEMPLATE_TURRET_JAVA,
  Intake: TEMPLATE_INTAKE_JAVA,
  Claw: TEMPLATE_CLAW_JAVA,
} as const;
