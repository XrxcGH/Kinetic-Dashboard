package org.firstinspires.ftc.teamcode;

// Sample code, independently written for Kinetic. Copy this file and samples/SampleLiftMechanism.java and
// SampleBattery.java (the last two into the mechanisms folder). Docs: docs/sample-to-mechanism.md.
//
// A basic linear OpMode that sends a lift to three heights with the gamepad buttons.
// Safety: keep hands clear of the lift, and keep a driver ready to press STOP.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.teamcode.mechanisms.SampleLiftMechanism;

@TeleOp(name = SampleLiftOpMode.NAME, group = "Kinetic")
public class SampleLiftOpMode extends LinearOpMode {
    static final String NAME = "Sample Lift";

    @Override
    public void runOpMode() {
        SampleLiftMechanism lift = new SampleLiftMechanism();
        lift.init(hardwareMap);
        Kinetic.tunables(SampleLiftMechanism.class);
        Kinetic.controls(NAME)
                .driver("a", "Lift to bottom")
                .driver("x", "Lift to middle")
                .driver("y", "Lift to top")
                .driver("left_bumper", "Lift: stop driving");

        telemetry.addData("Lift", "Ready. Start with the lift on its bottom stop.");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            if (gamepad1.a) lift.goTo(SampleLiftMechanism.Setpoint.BOTTOM);
            if (gamepad1.x) lift.goTo(SampleLiftMechanism.Setpoint.MIDDLE);
            if (gamepad1.y) lift.goTo(SampleLiftMechanism.Setpoint.TOP);
            if (gamepad1.left_bumper) lift.stop();

            lift.update(); // exactly once per loop

            telemetry.addData("Lift height (in)", "%.1f", lift.position());
            telemetry.addData("Lift at target", lift.atTarget());
            telemetry.update();
            Kinetic.loop();
        }
    }
}
