package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** Sleeps ten seconds after START: STOP must end the sleep at once, as on a robot. */
@TeleOp(name = "Host: Sleep", group = "Host tests")
public class HostSleepOpMode extends LinearOpMode {
    public static final List<String> calls = new CopyOnWriteArrayList<String>();

    @Override public void runOpMode() {
        waitForStart();
        calls.add("sleeping");
        sleep(10000);
        calls.add("woke, stop requested: " + isStopRequested());
    }
}
