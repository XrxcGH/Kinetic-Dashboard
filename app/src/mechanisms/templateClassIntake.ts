// The starter template's Intake.java as text, with the placeholders templateClasses.ts lists.
export const TEMPLATE_INTAKE_JAVA = `package @PKG@;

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
