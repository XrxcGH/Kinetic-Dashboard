package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/. It is not compiled into the
// Kinetic library. Docs: docs/sample-to-mechanism.md.
//
// A flywheel run by the motor controller in the hub: setVelocity gives it a speed in ticks per second, and the hub's own
// PIDF loop holds it. This is the other way to hold a flywheel speed. KineticFlywheelExample runs the loop in your code
// with volts and feedforward; here the hub runs it, so the motor must be in RUN_USING_ENCODER and the gains are the hub's
// P, I, D, and F, not volts. Kinetic watches the speed and publishes it as a mechanism, so the Tunables page and the
// graphs work the same.
//
// Starting point for the hub's F: 32767 divided by the motor's top speed in ticks per second. Raise P until the speed
// follows the target without ringing, and leave I and D at 0 unless you need them.
//
// Safety: keep hands and game pieces clear of the flywheel while it spins, and keep a driver ready to press STOP.

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticTunable;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;

@TeleOp(name = KineticFlywheelHubPidfExample.NAME, group = "Kinetic")
public class KineticFlywheelHubPidfExample extends LinearOpMode {
    static final String NAME = "Kinetic Flywheel Hub PIDF Example";
    static final String MOTOR = "flywheel";
    // Hub gains. Edits on the Tunables page apply on the next loop.
    @KineticTunable(role = "gain") public static double HUB_P = 10, HUB_I = 0, HUB_D = 0, HUB_F = 13;
    @KineticTunable public static double TARGET_TICKS_PER_S = 1000, TOLERANCE_TICKS_PER_S = 40;

    @Override
    public void runOpMode() {
        DcMotorEx flywheel = hardwareMap.get(DcMotorEx.class, MOTOR);
        flywheel.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if the wheel spins the wrong way
        flywheel.setMode(DcMotor.RunMode.RUN_USING_ENCODER); // the hub's speed loop runs only in this mode
        flywheel.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.FLOAT);

        Kinetic.tunables(KineticFlywheelHubPidfExample.class);
        KineticMechanism shooter = Kinetic.mechanism("Hub PIDF flywheel").units("ticks/s");
        Kinetic.controls(NAME)
                .driver("a", "Flywheel: spin up").hold().note("Holds the target speed while pressed")
                .driver("x", "Flywheel: stop");

        telemetry.addData("Flywheel", "Ready. Press START, then hold A to spin up.");
        telemetry.update();
        waitForStart();

        double lastP = Double.NaN, lastI = Double.NaN, lastD = Double.NaN, lastF = Double.NaN;
        boolean spinning = false;
        while (opModeIsActive()) {
            // Send the gains to the hub only when they change: a hub write is slow.
            if (HUB_P != lastP || HUB_I != lastI || HUB_D != lastD || HUB_F != lastF) {
                flywheel.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER,
                        new PIDFCoefficients(HUB_P, HUB_I, HUB_D, HUB_F));
                lastP = HUB_P;
                lastI = HUB_I;
                lastD = HUB_D;
                lastF = HUB_F;
            }
            if (gamepad1.a) spinning = true;
            if (gamepad1.x) spinning = false;
            double target = spinning ? TARGET_TICKS_PER_S : 0;
            flywheel.setVelocity(target);

            double speed = flywheel.getVelocity();
            shooter.setpoint(target).measured(speed).tolerance(TOLERANCE_TICKS_PER_S)
                    .output(flywheel.getPower()).send();

            telemetry.addData("Flywheel speed (ticks/s)", "%.0f", speed);
            telemetry.addData("Flywheel target (ticks/s)", "%.0f", target);
            telemetry.update();
            Kinetic.loop();
        }
        // When the OpMode ends, the SDK sets every motor's power to 0.
    }
}
