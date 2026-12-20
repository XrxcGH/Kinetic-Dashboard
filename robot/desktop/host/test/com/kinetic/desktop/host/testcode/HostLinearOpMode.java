package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** A team-style LinearOpMode for the host's golden sequence: every kind of yield point a linear OpMode reaches. */
@TeleOp(name = "Host: Linear", group = "Host tests")
public class HostLinearOpMode extends LinearOpMode {
    public static final List<String> calls = new CopyOnWriteArrayList<String>();
    public static volatile double sleptSeconds = -1;

    @Override public void runOpMode() {
        calls.add("runOpMode");
        telemetry.addData("phase", "init");
        telemetry.update();
        waitForStart();
        calls.add("started");
        double t0 = getRuntime();
        sleep(3);
        sleptSeconds = getRuntime() - t0;
        int n = 0;
        while (opModeIsActive() && n < 3) {
            n++;
            idle();
        }
        telemetry.addData("phase", "done");
        telemetry.update();
        calls.add("end");
    }
}
