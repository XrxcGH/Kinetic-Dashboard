package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/, and copy
// robot/examples/mechanisms/FlywheelMechanism.java (or the class the Kinetic Mechanisms page saved for your flywheel)
// into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/. It is not compiled into the Kinetic library.
//
// A TeleOp for a flywheel launcher: speed control with feedforward (kS, kV, kA) and PID in volts, run by
// KineticMechanismControl inside FlywheelMechanism, plus a feeder that only starts once the flywheel is at speed. The
// flywheel's hardware name, gains, and speeds live in FlywheelMechanism's constants block; the feeder is below.
//
// Safety: keep hands and game pieces clear of the flywheel while it spins, and keep a driver at the Driver Station,
// ready to press STOP. The flywheel coasts down after it stops.

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorSimple;

import org.firstinspires.ftc.teamcode.mechanisms.FlywheelMechanism;

@TeleOp(name = KineticFlywheelExample.NAME, group = "Kinetic")
public class KineticFlywheelExample extends LinearOpMode {
    static final String NAME = "Kinetic Flywheel Example";
    // The motor (or continuous-rotation servo, with CRServo) that pushes a game piece into the flywheel
    static final String FEEDER = "feeder";
    static final double FEED_POWER = 1.0;

    @Override
    public void runOpMode() {
        FlywheelMechanism flywheel = new FlywheelMechanism();
        flywheel.init(hardwareMap); // direction, RUN_WITHOUT_ENCODER, and FLOAT are set here
        DcMotor feeder = hardwareMap.get(DcMotor.class, FEEDER);
        feeder.setDirection(DcMotorSimple.Direction.FORWARD); // reverse it if the feeder pushes the wrong way
        feeder.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);

        // The constants show on the app's Tunables page: gain edits apply on the next loop, the rest at the next INIT.
        Kinetic.tunables(FlywheelMechanism.class);
        // Labels for the app's Controllers page and the printable controller sheet. Move them to gamepad 2
        // (operator(...) and gamepad2 below) when a second driver runs the launcher.
        Kinetic.controls(NAME)
                .driver("a", "Flywheel: near speed")
                .driver("b", "Flywheel: far speed")
                .driver("x", "Flywheel: stop")
                .driver("right_bumper", "Feed").hold().note("Starts only at speed; release between shots");

        telemetry.addData("Flywheel", "Ready. Press START, pick a speed, then hold the right bumper to feed.");
        telemetry.update();
        waitForStart();

        boolean feeding = false;
        while (opModeIsActive()) {
            // Setpoints: holding a button is fine, because the same speed again does not reset the controller.
            if (gamepad1.a) flywheel.goTo(FlywheelMechanism.Setpoint.NEAR);
            if (gamepad1.b) flywheel.goTo(FlywheelMechanism.Setpoint.FAR);
            if (gamepad1.x) {
                flywheel.stop(); // coasts down
                feeding = false; // a held bumper does not keep feeding a wheel that is slowing down
            }

            flywheel.update(); // exactly once per loop

            // At-speed gate: a feed starts only when the flywheel is at its target speed, then keeps going while the
            // bumper is held (the speed dips as a game piece goes through). Releasing ends it, so the next shot waits
            // for the speed to recover.
            feeding = gamepad1.right_bumper && (feeding || flywheel.atTarget());
            feeder.setPower(feeding ? FEED_POWER : 0);

            telemetry.addData("Flywheel speed (ticks/s)", "%.0f", flywheel.velocity());
            telemetry.addData("Flywheel at speed", flywheel.atTarget());
            telemetry.addData("Feeding", feeding);
            telemetry.update();
            Kinetic.loop(); // optional: loop timing on the app's Robot/LoopMs graph
        }
        // When the OpMode ends, the SDK sets every motor's power to 0.
    }
}
