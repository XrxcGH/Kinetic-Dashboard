package org.firstinspires.ftc.teamcode;

// Sample code, independently written for Kinetic. Copy this file and samples/SampleFlywheelMechanism.java and
// SampleBattery.java (the last two into the mechanisms folder). Docs: docs/sample-to-mechanism.md.
//
// A basic linear OpMode that holds a flywheel at a target speed and runs a feeder only while the wheel is at speed.
// Safety: keep hands and game pieces clear of the wheel while it spins, and keep a driver ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;

import org.firstinspires.ftc.teamcode.mechanisms.SampleFlywheelMechanism;

@TeleOp(name = SampleFlywheelOpMode.NAME, group = "Kinetic")
public class SampleFlywheelOpMode extends LinearOpMode {
    static final String NAME = "Sample Flywheel";
    static final String FEEDER = "feeder";

    @Override
    public void runOpMode() {
        SampleFlywheelMechanism flywheel = new SampleFlywheelMechanism();
        flywheel.init(hardwareMap);
        DcMotor feeder = hardwareMap.get(DcMotor.class, FEEDER);
        Kinetic.tunables(SampleFlywheelMechanism.class);
        Kinetic.controls(NAME)
                .driver("a", "Flywheel: slow speed")
                .driver("b", "Flywheel: fast speed")
                .driver("x", "Flywheel: stop")
                .driver("right_bumper", "Feed").hold().note("Runs only when the wheel is at speed");

        telemetry.addData("Flywheel", "Ready. Press START, pick a speed, then hold the right bumper to feed.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            if (gamepad1.a) flywheel.goTo(SampleFlywheelMechanism.Setpoint.SLOW);
            if (gamepad1.b) flywheel.goTo(SampleFlywheelMechanism.Setpoint.FAST);
            if (gamepad1.x) flywheel.stop();

            flywheel.update(); // exactly once per loop

            feeder.setPower(gamepad1.right_bumper && flywheel.atSpeed() ? 1.0 : 0);

            telemetry.addData("Flywheel speed (ticks/s)", "%.0f", flywheel.velocity());
            telemetry.addData("Flywheel at speed", flywheel.atSpeed());
            telemetry.update();
            Kinetic.loop();
        }
    }
}
