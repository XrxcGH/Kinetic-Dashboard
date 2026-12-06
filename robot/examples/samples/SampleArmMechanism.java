package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied).
//
// An arm that swings between angles and holds against gravity. The one difference from a lift is the gravity form:
// COSINE adds kG times the cosine of the measured angle, so the hold volts are largest when the arm is horizontal and
// zero when it points straight up or down. cosineZero tells the controller which angle is horizontal. This sample
// assumes the arm rests at its stow angle at INIT.

import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

public class SampleArmMechanism {
    public static final String MOTOR = "arm";
    @KineticTunable(whileRunning = false) public static double TICKS_PER_DEG = 4, MIN_DEG = -10, MAX_DEG = 120;
    @KineticTunable(whileRunning = false) public static double STOW_DEG = -5, HORIZONTAL_DEG = 0;
    @KineticTunable(whileRunning = false) public static double MAX_POWER = 0.7, TOLERANCE_DEG = 2;
    @KineticTunable(whileRunning = false) public static double MAX_VELOCITY = 90, MAX_ACCELERATION = 240;
    @KineticTunable(role = "gain", units = "V") public static double KS = 0.1, KG = 0.9;
    @KineticTunable(role = "gain", units = "V/(deg/s)") public static double KV = 0.02, KD = 0;
    @KineticTunable(role = "gain", units = "V/deg") public static double KP = 0.08;

    /** Named angles in degrees, measured up from the horizontal. */
    public enum Setpoint {
        STOW(-5), LOW(45), HIGH(100);

        public final double deg;

        Setpoint(double deg) {
            this.deg = deg;
        }
    }

    private final KineticMechanismControl control =
            new KineticMechanismControl("Sample arm", KineticMechanismControl.Type.ARM);
    private final SampleBattery battery = new SampleBattery();
    private DcMotorEx motor;
    private int zeroTicks;

    /** Gets the motor and sets up the controller. Call once, in init, with the arm resting at its stow angle. */
    public void init(HardwareMap hw) {
        motor = hw.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if a positive power lowers the arm
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        zeroTicks = motor.getCurrentPosition(); // the arm's angle at INIT is STOW_DEG
        battery.init(hw);
        control.units("deg").ticksPerUnit(TICKS_PER_DEG).softLimits(MIN_DEG, MAX_DEG).maxPower(MAX_POWER)
                .tolerance(TOLERANCE_DEG).profile(MAX_VELOCITY, MAX_ACCELERATION);
        control.gains().gravity(KineticGains.Gravity.COSINE).cosineZero(HORIZONTAL_DEG, 180 / Math.PI);
    }

    /** Starts a move to a named angle (update() does the moving). */
    public void goTo(Setpoint s) {
        control.goTo(s.deg);
    }

    /** Stops driving the motor. The arm falls if gravity can move it. */
    public void stop() {
        control.stop();
    }

    /** Runs the controller and sets the motor power. Call once per loop. */
    public void update() {
        control.gains().set(KP, 0, KD, KS, KV, 0, KG);
        double ticks = motor.getCurrentPosition() - zeroTicks + STOW_DEG * TICKS_PER_DEG;
        motor.setPower(control.update(ticks, motor.getVelocity(), battery.volts()));
    }

    /** True when the move is finished and the arm is at its target. */
    public boolean atTarget() {
        return control.atTarget();
    }

    /** Where the arm is, in degrees up from the horizontal. */
    public double position() {
        return control.position();
    }
}
