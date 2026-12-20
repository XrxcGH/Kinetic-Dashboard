package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.Disabled;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

/** {@code @Disabled}: FIRST's scan must leave it out of the list. */
@Disabled
@TeleOp(name = "Host: Disabled", group = "Host tests")
public class HostDisabledOpMode extends LinearOpMode {
    @Override public void runOpMode() { }
}
