package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** A team-style iterative OpMode for the host's golden sequence; records each lifecycle call. */
@TeleOp(name = "Host: Iterative", group = "Host tests")
public class HostIterativeOpMode extends OpMode {
    public static final List<String> calls = new CopyOnWriteArrayList<String>();

    @Override public void init() {
        calls.add("init");
        telemetry.addData("phase", "init");
        telemetry.update();
    }

    @Override public void init_loop() { calls.add("init_loop"); }

    @Override public void start() { calls.add("start"); }

    @Override public void loop() { calls.add("loop"); }

    @Override public void stop() { calls.add("stop"); }
}
