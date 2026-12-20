package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

/** Throws from its third loop(), as a team's bug would. */
@TeleOp(name = "Host: Throws", group = "Host tests")
public class HostThrowingOpMode extends OpMode {
    public static final String MESSAGE = "boom from loop";
    public static volatile int loops;

    @Override public void init() { }

    @Override public void loop() {
        if (++loops == 3) throw new IllegalStateException(MESSAGE);
    }
}
