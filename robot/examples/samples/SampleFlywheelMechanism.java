package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied).
//
// A flywheel held at a target speed. Three controller features make the spin-up gentle and the "at speed" signal honest:
//   velocityRamp   the speed reference climbs toward the target at a limited rate, so the battery does not sag at START
//   atSpeedBand    "at speed" means within a band that is wider above the target than below it
//   bangBang       optional: full power below the target, mostly feedforward above it (set BANG_BANG to true)
// Gains are volts for a motor in RUN_WITHOUT_ENCODER. Bang-bang needs FLOAT, which init() sets.

import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

public class SampleFlywheelMechanism {
    public static final String MOTOR = "flywheel";
    @KineticTunable(whileRunning = false) public static double MAX_POWER = 1, RAMP_TICKS_PER_S2 = 3000;
    @KineticTunable(whileRunning = false) public static double BAND_BELOW = 0.05, BAND_ABOVE = 0.10, BAND_FLOOR = 30;
    @KineticTunable(whileRunning = false) public static boolean BANG_BANG = false;
    @KineticTunable(role = "gain", units = "V") public static double KS = 0.1;
    @KineticTunable(role = "gain", units = "V/(ticks/s)") public static double KV = 0.004, KP = 0.004;
    @KineticTunable(role = "gain", units = "V/(ticks/s^2)") public static double KA = 0.0005;

    /** Named speeds in encoder ticks per second. */
    public enum Setpoint {
        SLOW(1000), FAST(1500);

        public final double ticksPerSec;

        Setpoint(double ticksPerSec) {
            this.ticksPerSec = ticksPerSec;
        }
    }

    private final KineticMechanismControl control =
            new KineticMechanismControl("Sample flywheel", KineticMechanismControl.Type.FLYWHEEL);
    private final SampleBattery battery = new SampleBattery();
    private DcMotorEx motor;

    /** Gets the motor and sets up the controller. Call once, in init. */
    public void init(HardwareMap hw) {
        motor = hw.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if the wheel spins the wrong way
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT); // coasts down; bang-bang needs this
        battery.init(hw);
        control.units("ticks").ticksPerUnit(1).maxPower(MAX_POWER).velocityRamp(RAMP_TICKS_PER_S2)
                .atSpeedBand(BAND_BELOW, BAND_ABOVE, BAND_FLOOR).bangBang(BANG_BANG, 0.9);
    }

    /** Spins up to a named speed (update() does the work). */
    public void goTo(Setpoint s) {
        control.velocity(s.ticksPerSec);
    }

    /** Stops driving the motor (it coasts down). */
    public void stop() {
        control.stop();
    }

    /** Runs the controller and sets the motor power. Call once per loop. */
    public void update() {
        control.gains().set(KP, 0, 0, KS, KV, KA, 0);
        motor.setPower(control.update(motor.getCurrentPosition(), motor.getVelocity(), battery.volts()));
    }

    /** True when the speed is inside the band around the target. */
    public boolean atSpeed() {
        return control.atTarget();
    }

    /** How fast the wheel spins, in encoder ticks per second. */
    public double velocity() {
        return control.velocity();
    }
}
