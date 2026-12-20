package com.kinetic.desktop.testcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

/** A team-style LinearOpMode found by FIRST's annotation scan; counts its phases for the tests. */
@TeleOp(name = "Test: Linear", group = "Test")
public class TestLinearOpMode extends LinearOpMode {
    public static volatile int inits;
    public static volatile int starts;
    public static volatile int ends;

    @Override public void runOpMode() {
        inits++;
        telemetry.addData("phase", "init");
        telemetry.update();
        waitForStart();
        starts++;
        while (opModeIsActive()) sleep(5);
        ends++;
    }
}
