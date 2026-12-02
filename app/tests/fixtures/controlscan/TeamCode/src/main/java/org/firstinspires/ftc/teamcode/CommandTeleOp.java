package org.firstinspires.ftc.teamcode;

import com.arcrobotics.ftclib.command.CommandOpMode;
import com.arcrobotics.ftclib.command.InstantCommand;
import com.arcrobotics.ftclib.gamepad.GamepadEx;
import com.arcrobotics.ftclib.gamepad.GamepadKeys;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

// Fixture for tests/controlScan.test.mjs: FTCLib GamepadEx and GamepadKeys (neutral names).
@TeleOp(name = "Command TeleOp")
public class CommandTeleOp extends CommandOpMode {
    private GamepadEx driverOp;
    private GamepadEx operatorOp;
    private GamepadEx otherOp;
    private boolean slowMode;

    @Override
    public void initialize() {
        driverOp = new GamepadEx(gamepad1);
        operatorOp = new GamepadEx(gamepad2);
        driverOp.getGamepadButton(GamepadKeys.Button.A)
                .whenPressed(new InstantCommand(() -> claw.open()));
        operatorOp.getGamepadButton(GamepadKeys.Button.DPAD_UP).whileHeld(liftUpCommand);
        otherOp.getGamepadButton(GamepadKeys.Button.X).toggleWhenPressed(spinCommand);
    }

    @Override
    public void run() {
        super.run();
        if (driverOp.wasJustPressed(GamepadKeys.Button.LEFT_BUMPER)) {
            slowMode = !slowMode;
        }
        double power = driverOp.getTrigger(GamepadKeys.Trigger.RIGHT_TRIGGER);
    }
}
