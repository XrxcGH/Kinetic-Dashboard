package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

/** Spins without a yield point and ignores STOP (a team's bug); the test lets it go with {@link #release}. */
@TeleOp(name = "Host: Stuck", group = "Host tests")
public class HostStuckOpMode extends LinearOpMode {
    public static volatile boolean release;
    public static volatile boolean spinning;

    { msStuckDetectStop = 100; }

    @Override public void runOpMode() {
        spinning = true;
        long n = 0;
        while (!release) n++; // no opModeIsActive(), no sleep: never yields, ignores the interrupt
        spinning = false;
        if (n < 0) telemetry.addLine("unreachable");
    }
}
