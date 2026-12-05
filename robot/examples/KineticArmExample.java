package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/, and copy
// robot/examples/mechanisms/ArmMechanism.java (or the class the Kinetic Mechanisms page saved for your arm) into
// TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/. It is not compiled into the Kinetic library.
//
// A TeleOp for a pivoting arm with a motion profile, cosine gravity feedforward (kG, also called kCos), and PID in
// volts, run by KineticMechanismControl inside ArmMechanism. The hardware name, direction, gains, angles, and setpoints
// live in ArmMechanism's constants block; this OpMode only picks the target and calls update() once per loop.
//
// Safety: the arm homes (drives down slowly until it stalls on its bottom stop) on the first loop after START unless
// autonomous already found zero. Keep hands clear of it, and keep a driver at the Driver Station, ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.ArmMechanism;

@TeleOp(name = KineticArmExample.NAME, group = "Kinetic")
public class KineticArmExample extends LinearOpMode {
    static final String NAME = "Kinetic Arm Example";

    @Override
    public void runOpMode() {
        ArmMechanism arm = new ArmMechanism();
        arm.init(hardwareMap); // direction, RUN_WITHOUT_ENCODER, and BRAKE are set here

        // The constants show on the app's Tunables page: gain edits apply on the next loop, the rest at the next INIT.
        Kinetic.tunables(ArmMechanism.class);
        // Labels for the app's Controllers page and the printable controller sheet. Move them to gamepad 2
        // (operator(...) and gamepad2 below) when a second driver runs the arm.
        Kinetic.controls(NAME)
                .driver("a", "Arm to stow")
                .driver("x", "Arm to intake")
                .driver("y", "Arm to score")
                .driver("left_bumper", "Arm: stop driving").note("The arm falls if gravity can move it")
                .driver("back", "Arm: find zero again").note("Only with nothing under the arm");

        telemetry.addData("Arm", "Ready. Press START; the arm homes first.");
        telemetry.update();
        waitForStart();

        boolean backWasDown = false;
        while (opModeIsActive()) {
            // Setpoints: holding a button is fine, because goTo with the same target does not restart the move.
            if (gamepad1.a) arm.goTo(ArmMechanism.Setpoint.STOW);
            if (gamepad1.x) arm.goTo(ArmMechanism.Setpoint.INTAKE);
            if (gamepad1.y) arm.goTo(ArmMechanism.Setpoint.SCORE);
            if (gamepad1.left_bumper) arm.stop(); // power 0 until the next setpoint
            // Back acts once per press: rehoming every loop while it is held would skip the homing timeout.
            if (gamepad1.back && !backWasDown) arm.rehome();
            backWasDown = gamepad1.back;

            arm.update(); // exactly once per loop: homes when needed, then runs the controller

            if (arm.homingFailed()) {
                telemetry.addData("Arm", "Homing gave up: check that the arm can reach its stop, then press Back");
            }
            telemetry.addData("Arm angle (deg)", "%.1f", arm.position());
            telemetry.addData("Arm at target", arm.atTarget());
            telemetry.update();
            Kinetic.loop(); // optional: loop timing on the app's Robot/LoopMs graph
        }
    }
}
