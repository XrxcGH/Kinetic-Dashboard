// The starter template's Arm.java as text, with the placeholders templateClasses.ts lists.
export const TEMPLATE_ARM_JAVA = `package @PKG@;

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
