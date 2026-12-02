package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.Gamepad;

// Fixture for tests/controlScan.test.mjs: @TeleOp without a name, and a local Gamepad alias.
@TeleOp
public class UnnamedTeleOp extends OpMode {
    @Override
    public void init() {
    }

    @Override
    public void loop() {
        Gamepad operator = gamepad2;
        if (operator.x) {
            arm.raise();
        }
        if (gamepad1.b) {
            arm.stow();
        }
    }
}
