package org.firstinspires.ftc.teamcode;

// Sample code, independently written for Kinetic. Copy this file and samples/SampleTurretMechanism.java and
// SampleBattery.java (the last two into the mechanisms folder). Docs: docs/sample-to-mechanism.md.
//
// A basic linear OpMode that turns a turret to four angles, always the shortest way around.
// Safety: keep clear of the turret, and keep a driver ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.SampleTurretMechanism;

@TeleOp(name = SampleTurretOpMode.NAME, group = "Kinetic")
public class SampleTurretOpMode extends LinearOpMode {
    static final String NAME = "Sample Turret";

    @Override
    public void runOpMode() {
        SampleTurretMechanism turret = new SampleTurretMechanism();
        turret.init(hardwareMap);
        Kinetic.tunables(SampleTurretMechanism.class);
        Kinetic.controls(NAME)
                .driver("dpad_up", "Turret: face forward")
                .driver("dpad_right", "Turret: face right")
                .driver("dpad_down", "Turret: face back")
                .driver("dpad_left", "Turret: face left")
                .driver("left_bumper", "Turret: stop driving");

        telemetry.addData("Turret", "Ready. Start with the turret facing forward.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            if (gamepad1.dpad_up) turret.turnTo(0);
            if (gamepad1.dpad_right) turret.turnTo(90);
            if (gamepad1.dpad_down) turret.turnTo(180);
            if (gamepad1.dpad_left) turret.turnTo(270);
            if (gamepad1.left_bumper) turret.stop();

            turret.update(); // exactly once per loop

            telemetry.addData("Turret angle (deg)", "%.1f", turret.position());
            telemetry.addData("Turret at target", turret.atTarget());
            telemetry.update();
            Kinetic.loop();
        }
    }
}
