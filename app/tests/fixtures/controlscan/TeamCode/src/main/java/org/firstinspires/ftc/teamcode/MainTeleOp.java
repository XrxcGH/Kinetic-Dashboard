package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

// Fixture for tests/controlScan.test.mjs: plain FTC SDK gamepad fields and edge methods (neutral names).
@TeleOp(name = "Main TeleOp", group = "Drive")
public class MainTeleOp extends LinearOpMode {
    private Intake intake;
    private Shooter shooter;
    private Lift lift;
    private boolean clawOpen = false;

    @Override
    public void runOpMode() {
        waitForStart();
        while (opModeIsActive()) {
            double drive = -gamepad1.left_stick_y;
            double turn = gamepad1.right_stick_x;
            if (gamepad1.right_bumper) {
                intake.run();
            }
            if (gamepad2.aWasPressed()) {
                shooter.fire();
            }
            if (gamepad1.left_bumper && gamepad1.a) {
                imu.resetYaw();
            }
            if (gamepad2.left_trigger > 0.5) {
                lift.raise();
            }
            if (gamepad1.cross) {
                clawOpen = true;
            }
            if (gamepad1.dpadUpWasPressed()) toggleSlowMode();
            // gamepad1.b is mentioned in a comment only
            telemetry.addData("Hint", "press gamepad1.y to score");
            intake.setPower(gamepad2.right_trigger);
        }
    }

    private void toggleSlowMode() {
    }
}
