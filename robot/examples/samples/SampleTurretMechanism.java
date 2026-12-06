package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied).
//
// A turret on a slip ring that can turn without limit. continuous(360) makes every angle wrap at 360 degrees, so a move
// from 350 to 10 goes 20 degrees forward, not 340 back. Soft limits do not apply while it is on. This sample assumes the
// turret faces forward (0 degrees) at INIT.

import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

public class SampleTurretMechanism {
    public static final String MOTOR = "turret";
    @KineticTunable(whileRunning = false) public static double TICKS_PER_DEG = 3, MAX_POWER = 0.6, TOLERANCE_DEG = 1.5;
    @KineticTunable(whileRunning = false) public static double MAX_VELOCITY = 180, MAX_ACCELERATION = 480;
    @KineticTunable(role = "gain", units = "V") public static double KS = 0.1;
    @KineticTunable(role = "gain", units = "V/(deg/s)") public static double KV = 0.01, KD = 0;
    @KineticTunable(role = "gain", units = "V/deg") public static double KP = 0.1;

    private final KineticMechanismControl control =
            new KineticMechanismControl("Sample turret", KineticMechanismControl.Type.TURRET);
    private final SampleBattery battery = new SampleBattery();
    private DcMotorEx motor;
    private int zeroTicks;

    /** Gets the motor and sets up the controller. Call once, in init, with the turret facing forward. */
    public void init(HardwareMap hw) {
        motor = hw.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if positive power turns the wrong way
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        zeroTicks = motor.getCurrentPosition();
        battery.init(hw);
        control.units("deg").ticksPerUnit(TICKS_PER_DEG).maxPower(MAX_POWER).tolerance(TOLERANCE_DEG)
                .profile(MAX_VELOCITY, MAX_ACCELERATION).continuous(360);
    }

    /** Turns to an angle in degrees by the shortest way around (0 is forward). */
    public void turnTo(double deg) {
        control.goTo(deg);
    }

    /** Stops driving the motor (it brakes). */
    public void stop() {
        control.stop();
    }

    /** Runs the controller and sets the motor power. Call once per loop. */
    public void update() {
        control.gains().set(KP, 0, KD, KS, KV, 0, 0);
        motor.setPower(control.update(motor.getCurrentPosition() - zeroTicks, motor.getVelocity(), battery.volts()));
    }

    /** True when the turn is finished and the turret is at its target. */
    public boolean atTarget() {
        return control.atTarget();
    }

    /** Where the turret is, in degrees (it keeps counting past one turn). */
    public double position() {
        return control.position();
    }
}
