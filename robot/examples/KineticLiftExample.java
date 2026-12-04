package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/, and copy
// robot/examples/mechanisms/LiftMechanism.java (or the class the Kinetic Mechanisms page saved for your lift) into
// TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/. It is not compiled into the Kinetic library.
//
// A TeleOp for a lift (an elevator or linear slide) with a motion profile, feedforward, and PID in volts, run by
// KineticMechanismControl inside LiftMechanism. The hardware names, directions, gains, and setpoints live in
// LiftMechanism's constants block; this OpMode only picks the target and calls update() once per loop.
//
// Safety: the lift homes (drives down slowly to its limit switch) on the first loop after START unless autonomous
// already found zero. Keep hands clear of it, and keep a driver at the Driver Station, ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.LiftMechanism;

@TeleOp(name = KineticLiftExample.NAME, group = "Kinetic")
public class KineticLiftExample extends LinearOpMode {
    static final String NAME = "Kinetic Lift Example";

    @Override
    public void runOpMode() {
        LiftMechanism lift = new LiftMechanism();
        lift.init(hardwareMap); // directions, RUN_WITHOUT_ENCODER, and BRAKE are set here

        // The constants show on the app's Tunables page: gain edits apply on the next loop, the rest at the next INIT.
        Kinetic.tunables(LiftMechanism.class);
        // Labels for the app's Controllers page and the printable controller sheet. Move them to gamepad 2
        // (operator(...) and gamepad2 below) when a second driver runs the lift.
        Kinetic.controls(NAME)
                .driver("a", "Lift to intake")
                .driver("b", "Lift to low")
                .driver("y", "Lift to high")
                .driver("left_bumper", "Lift: stop driving")
                .driver("back", "Lift: find zero again").note("Only with nothing under the lift");

        telemetry.addData("Lift", "Ready. Press START; the lift homes first.");
        telemetry.update();
        waitForStart();

        boolean backWasDown = false;
        while (opModeIsActive()) {
            // Setpoints: holding a button is fine, because goTo with the same target does not restart the move.
            if (gamepad1.a) lift.goTo(LiftMechanism.Setpoint.INTAKE);
            if (gamepad1.b) lift.goTo(LiftMechanism.Setpoint.LOW);
            if (gamepad1.y) lift.goTo(LiftMechanism.Setpoint.HIGH);
            if (gamepad1.left_bumper) lift.stop(); // power 0 until the next setpoint
            // Back acts once per press: rehoming every loop while it is held would skip the homing timeout.
            if (gamepad1.back && !backWasDown) lift.rehome();
            backWasDown = gamepad1.back;

            lift.update(); // exactly once per loop: homes when needed, then runs the controller

            if (lift.homingFailed()) {
                telemetry.addData("Lift", "Homing gave up: check the switch and the belt, then press Back");
            }
            telemetry.addData("Lift position (in)", "%.1f", lift.position());
            telemetry.addData("Lift at target", lift.atTarget());
            telemetry.update();
            Kinetic.loop(); // optional: loop timing on the app's Robot/LoopMs graph
        }
    }
}
