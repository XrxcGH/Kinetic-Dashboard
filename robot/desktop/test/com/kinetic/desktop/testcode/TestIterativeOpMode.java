package com.kinetic.desktop.testcode;

import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

/** A team-style iterative OpMode found by FIRST's annotation scan; counts its calls for the tests. */
@Autonomous(name = "Test: Iterative", group = "Test", preselectTeleOp = "Test: Linear")
public class TestIterativeOpMode extends OpMode {
    public static volatile int inits;
    public static volatile int loops;
    public static volatile int stops;

    @Override public void init() { inits++; }

    @Override public void loop() { loops++; }

    @Override public void stop() { stops++; }
}
