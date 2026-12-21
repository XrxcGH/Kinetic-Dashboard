package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/. It is not compiled into the
// Kinetic library.
//
// A TeleOp that aims a turret at a vision target. There is no aim controller class: the camera's tx becomes a turret
// angle in degrees, and the library's KineticMechanismControl (type TURRET, the controller the Mechanisms page tunes)
// turns the turret there. See docs/vision-mechanisms.md for the conventions, drivetrain aim, and intake alignment.
//
// The camera rides on the turret. The aim angle is the turret's angle when the frame was captured plus tx, with the
// sign set for your mount (TX_SIGN). Using the angle at capture time, not the angle now, keeps an old frame from making
// the turret overshoot while it turns, and the same frame read twice gives the same aim angle.
//
// readTarget() is a stand-in for your camera: replace it. Until you do, it reports no target, so the aim button does
// nothing. The hardware name, direction, and every constant are placeholders: use the values the Mechanisms page
// measured for your turret. Face the turret forward at INIT: this example sets zero there.
//
// Safety: the turret turns whenever it aims or goes forward. Keep hands and cables clear of it, and keep a driver at
// the Driver Station, ready to press STOP.

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTunable;
import com.kinetic.auto.KineticCommands;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.VoltageSensor;

@TeleOp(name = KineticVisionAimExample.NAME, group = "Kinetic")
public class KineticVisionAimExample extends LinearOpMode {
    static final String NAME = "Kinetic Vision Aim Example";
    static final String MOTOR = "turret";
    // tx is positive when the target is to the right (Limelight). TX_SIGN is -1 when positive turret degrees turn the
    // turret left (counterclockwise seen from above), +1 when they turn it right.
    static final double TX_SIGN = -1;

    @KineticTunable(whileRunning = false) public static double TICKS_PER_DEG = 3, MAX_POWER = 0.6, TOLERANCE_DEG = 1.0;
    @KineticTunable(whileRunning = false) public static double MAX_VELOCITY = 180, MAX_ACCELERATION = 480;
    @KineticTunable(whileRunning = false) public static double MAX_AGE_MS = 250; // older frames are ignored
    @KineticTunable(role = "gain", units = "V") public static double KS = 0.1;
    @KineticTunable(role = "gain", units = "V/(deg/s)") public static double KV = 0.01, KD = 0;
    @KineticTunable(role = "gain", units = "V/deg") public static double KP = 0.1;

    /** What the camera reports this loop. Filled by readTarget(), reused every loop. */
    static final class Target {
        boolean valid;
        double txDeg, ageMs;
    }

    // The turret's angle over the last 256 loops (half a second or more at any loop rate, longer than MAX_AGE_MS), to
    // look up the angle at a frame's capture time.
    private final double[] historyS = new double[256], historyDeg = new double[256];
    private int historyNext, historyCount;
    private VoltageSensor batterySensor;
    private double batteryVolts = 12.0, batteryReadS = Double.NEGATIVE_INFINITY;

    @Override
    public void runOpMode() {
        DcMotorEx motor = hardwareMap.get(DcMotorEx.class, MOTOR);
        motor.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if positive power turns the wrong way
        motor.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        for (VoltageSensor v : hardwareMap.voltageSensor) {
            batterySensor = v;
            break;
        }
        int zeroTicks = motor.getCurrentPosition();

        KineticMechanismControl turret = Kinetic.mechanismControl("Turret", KineticMechanismControl.Type.TURRET)
                .units("deg").ticksPerUnit(TICKS_PER_DEG).continuous(360).maxPower(MAX_POWER).tolerance(TOLERANCE_DEG)
                .profile(MAX_VELOCITY, MAX_ACCELERATION);
        Kinetic.tunables(KineticVisionAimExample.class);
        Kinetic.controls(NAME)
                .driver("right_bumper", "Turret: aim at the target (hold)")
                .driver("y", "Turret to forward")
                .driver("left_bumper", "Turret: stop driving");

        Target target = new Target();
        telemetry.addData("Turret", "Ready. Face the turret forward, then press START.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            double now = KineticCommands.nowS();
            readTarget(target);
            boolean fresh = target.valid && target.ageMs <= MAX_AGE_MS;
            if (gamepad1.right_bumper && fresh) {
                double capturedDeg = angleAt(now - target.ageMs * 0.001);
                turret.goTo(capturedDeg + TX_SIGN * target.txDeg); // NaN (no angle at that time) is ignored
            }
            if (gamepad1.y) turret.goTo(0);
            if (gamepad1.left_bumper) turret.stop();

            turret.gains().set(KP, 0, KD, KS, KV, 0, 0);
            motor.setPower(turret.update(motor.getCurrentPosition() - zeroTicks, motor.getVelocity(), battery(now)));
            remember(now, turret.position());

            if (fresh) telemetry.addData("Target tx (deg)", "%.1f", target.txDeg);
            else telemetry.addData("Target", "None in view");
            telemetry.addData("Turret angle (deg)", "%.1f", turret.position());
            telemetry.addData("Turret at target", turret.atTarget());
            telemetry.update();
        }
    }

    /**
     * Stand-in for your camera: set valid, txDeg (+ = right), and ageMs (how old the frame is). Replace the body.
     * Limelight 3A: LLResult r = limelight.getLatestResult(); valid = r != null and r.isValid(); txDeg = r.getTx();
     * ageMs = r.getStaleness() + r.getCaptureLatency() + r.getTargetingLatency().
     * AprilTag webcam (its bearing is positive to the left): txDeg = -detection.ftcPose.bearing;
     * ageMs = (System.nanoTime() - detection.frameAcquisitionNanoTime) / 1e6.
     */
    private void readTarget(Target out) {
        out.valid = false;
        out.txDeg = 0;
        out.ageMs = 0;
    }

    /** Battery volts, read at most every 100 ms (a VoltageSensor read is slow) and kept between reads. */
    private double battery(double nowS) {
        if (batterySensor != null && nowS - batteryReadS >= 0.1) {
            batteryReadS = nowS;
            double v = batterySensor.getVoltage();
            if (v > 0) batteryVolts = v;
        }
        return batteryVolts;
    }

    /** Records the turret angle after each update(). */
    private void remember(double timeS, double deg) {
        historyS[historyNext] = timeS;
        historyDeg[historyNext] = deg;
        historyNext = (historyNext + 1) % historyS.length;
        if (historyCount < historyS.length) historyCount++;
    }

    /** The turret angle at timeS, between the samples around it (the newest if later); NaN if older than them all. */
    private double angleAt(double timeS) {
        double laterS = Double.NaN, laterDeg = Double.NaN;
        for (int k = 1; k <= historyCount; k++) {
            int i = (historyNext - k + historyS.length) % historyS.length;
            if (historyS[i] <= timeS) {
                if (Double.isNaN(laterS) || laterS <= historyS[i]) return historyDeg[i];
                double f = (timeS - historyS[i]) / (laterS - historyS[i]);
                return historyDeg[i] + f * (laterDeg - historyDeg[i]);
            }
            laterS = historyS[i];
            laterDeg = historyDeg[i];
        }
        return Double.NaN; // older than the history (or none yet): no aim from this frame
    }
}
