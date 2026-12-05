package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied).
//
// An intake roller: a motor that runs in, runs out, or stops, with no position to hold. The controller's power mode sends
// a fixed power (clamped to MAX_POWER), so the roller still shows up on the Mechanisms page and in the graphs.

import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

public class SampleRollerMechanism {
    public static final String MOTOR = "intake";
    @KineticTunable(whileRunning = false) public static double MAX_POWER = 1, IN_POWER = 0.9, OUT_POWER = -0.6;

    private final KineticMechanismControl control =
            new KineticMechanismControl("Sample roller", KineticMechanismControl.Type.ROLLER);
    private final SampleBattery battery = new SampleBattery();
    private DcMotorEx motor;

    /** Gets the motor and sets up the controller. Call once, in init. */
    public void init(HardwareMap hw) {
        motor = hw.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if "in" pushes the game piece out
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);
        battery.init(hw);
        control.units("ticks").ticksPerUnit(1).maxPower(MAX_POWER);
    }

    /** Runs the roller in. */
    public void runIn() {
        control.power(IN_POWER);
    }

    /** Runs the roller out, to clear a jam or eject a game piece. */
    public void runOut() {
        control.power(OUT_POWER);
    }

    /** Stops the roller. */
    public void stop() {
        control.power(0);
    }

    /** Runs the controller and sets the motor power. Call once per loop. */
    public void update() {
        motor.setPower(control.update(motor.getCurrentPosition(), motor.getVelocity(), battery.volts()));
    }

    /** The power the roller is getting now, from -1 to 1. */
    public double power() {
        return control.power();
    }
}
