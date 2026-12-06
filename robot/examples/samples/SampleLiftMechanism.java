package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied).
//
// A lift that goes to named heights: the pattern of a basic linear OpMode that drives a motor to positions, written as a
// Kinetic mechanism. KineticMechanismControl does the motion profile, the feedforward, and the PID; this class only owns
// the hardware. It assumes the lift rests on its bottom stop at INIT, so zero is the encoder reading there. For a limit
// switch and homing, copy robot/examples/mechanisms/LiftMechanism.java instead.

import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

public class SampleLiftMechanism {
    public static final String MOTOR = "lift"; // the name in the Robot Controller configuration
    @KineticTunable(whileRunning = false) public static double TICKS_PER_IN = 100, MIN_IN = 0, MAX_IN = 24;
    @KineticTunable(whileRunning = false) public static double MAX_POWER = 0.8, TOLERANCE_IN = 0.5;
    @KineticTunable(whileRunning = false) public static double MAX_VELOCITY = 20, MAX_ACCELERATION = 60;
    // Gains in volts: starting points only. Tune them on the Mechanisms page.
    @KineticTunable(role = "gain", units = "V") public static double KS = 0.1, KG = 0.5;
    @KineticTunable(role = "gain", units = "V/(in/s)") public static double KV = 0.3, KD = 0;
    @KineticTunable(role = "gain", units = "V/in") public static double KP = 0.8;

    /** Named heights in inches. */
    public enum Setpoint {
        BOTTOM(0), MIDDLE(12), TOP(24);

        public final double in;

        Setpoint(double in) {
            this.in = in;
        }
    }

    private final KineticMechanismControl control =
            new KineticMechanismControl("Sample lift", KineticMechanismControl.Type.LIFT);
    private final SampleBattery battery = new SampleBattery();
    private DcMotorEx motor;

    /** Gets the motor and sets up the controller. Call once, in init, with the lift on its bottom stop. */
    public void init(HardwareMap hw) {
        motor = hw.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if the lift goes down when power is positive
        motor.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER); // zero is the bottom stop
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); // Kinetic runs the loop, not the hub
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        battery.init(hw);
        control.units("in").ticksPerUnit(TICKS_PER_IN).softLimits(MIN_IN, MAX_IN).maxPower(MAX_POWER)
                .tolerance(TOLERANCE_IN).profile(MAX_VELOCITY, MAX_ACCELERATION);
        control.gains().gravity(KineticGains.Gravity.STATIC); // a lift needs the same hold volts at every height
    }

    /** Starts a move to a named height (update() does the moving). */
    public void goTo(Setpoint s) {
        control.goTo(s.in);
    }

    /** Stops driving the motor (it brakes). */
    public void stop() {
        control.stop();
    }

    /** Runs the controller and sets the motor power. Call once per loop. */
    public void update() {
        control.gains().set(KP, 0, KD, KS, KV, 0, KG);
        motor.setPower(control.update(motor.getCurrentPosition(), motor.getVelocity(), battery.volts()));
    }

    /** True when the move is finished and the lift is at its target. */
    public boolean atTarget() {
        return control.atTarget();
    }

    /** Where the lift is, in inches. */
    public double position() {
        return control.position();
    }
}
