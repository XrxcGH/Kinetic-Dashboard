package org.firstinspires.ftc.teamcode;

// Sample code, independently written for Kinetic. Copy this file and samples/SampleRollerMechanism.java and
// SampleBattery.java (the last two into the mechanisms folder). Docs: docs/sample-to-mechanism.md.
//
// A basic linear OpMode for an intake roller: hold the right bumper to take in, the left bumper to spit out, and release
// to stop. Safety: keep fingers clear of the roller.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.SampleRollerMechanism;

@TeleOp(name = SampleRollerOpMode.NAME, group = "Kinetic")
public class SampleRollerOpMode extends LinearOpMode {
    static final String NAME = "Sample Roller";

    @Override
    public void runOpMode() {
        SampleRollerMechanism roller = new SampleRollerMechanism();
        roller.init(hardwareMap);
        Kinetic.tunables(SampleRollerMechanism.class);
        Kinetic.controls(NAME)
                .driver("right_bumper", "Intake: take in").hold()
                .driver("left_bumper", "Intake: spit out").hold();

        telemetry.addData("Roller", "Ready. Hold the right bumper to take in, the left bumper to spit out.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            if (gamepad1.right_bumper) roller.runIn();
            else if (gamepad1.left_bumper) roller.runOut();
            else roller.stop();

            roller.update(); // exactly once per loop

            telemetry.addData("Roller power", "%.2f", roller.power());
            telemetry.update();
            Kinetic.loop();
        }
    }
}
