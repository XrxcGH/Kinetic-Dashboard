package com.kinetic.desktop.host.testcode;

import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;

/** Its static initializer marks a system property: discovery must list it without running that. */
@Autonomous(name = "Host: Static Init", group = "Host tests")
public class HostStaticInitOpMode extends LinearOpMode {
    public static final String PROPERTY = "kinetic.host.test.staticInitRan";

    static {
        System.setProperty(PROPERTY, "true");
    }

    @Override public void runOpMode() { }
}
