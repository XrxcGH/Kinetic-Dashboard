package org.firstinspires.ftc.teamcode;

// Sample code, independently written for Kinetic. Copy this file and samples/SampleArmMechanism.java and
// SampleBattery.java (the last two into the mechanisms folder). Docs: docs/sample-to-mechanism.md.
//
// A basic linear OpMode that swings an arm between three angles.
// Safety: start with the arm resting at its stow angle, keep hands clear, and keep a driver ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.SampleArmMechanism;

@TeleOp(name = SampleArmOpMode.NAME, group = "Kinetic")
public class SampleArmOpMode extends LinearOpMode {
    static final String NAME = "Sample Arm";

    @Override
    public void runOpMode() {
        SampleArmMechanism arm = new SampleArmMechanism();
        arm.init(hardwareMap);
        Kinetic.tunables(SampleArmMechanism.class);
        Kinetic.controls(NAME)
                .driver("a", "Arm to stow")
                .driver("x", "Arm to low")
                .driver("y", "Arm to high")
                .driver("left_bumper", "Arm: stop driving").note("The arm falls if gravity can move it");

        telemetry.addData("Arm", "Ready. Start with the arm resting at its stow angle.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            if (gamepad1.a) arm.goTo(SampleArmMechanism.Setpoint.STOW);
            if (gamepad1.x) arm.goTo(SampleArmMechanism.Setpoint.LOW);
            if (gamepad1.y) arm.goTo(SampleArmMechanism.Setpoint.HIGH);
            if (gamepad1.left_bumper) arm.stop();

            arm.update(); // exactly once per loop

            telemetry.addData("Arm angle (deg)", "%.1f", arm.position());
            telemetry.addData("Arm at target", arm.atTarget());
            telemetry.update();
            Kinetic.loop();
        }
    }
}
