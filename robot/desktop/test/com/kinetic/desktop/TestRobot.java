package com.kinetic.desktop;

import org.firstinspires.ftc.robotcontroller.external.samples.ConceptAprilTag;

/**
 * One simulated robot per test JVM, as on a robot one app runs per boot. It registers FIRST's ConceptAprilTag sample
 * (from robot/desktop/fixtures) the way a team's {@code FtcOpModeRegister} would; the test OpModes and hooks are
 * found by the class scan.
 */
public final class TestRobot {
    private static DesktopRobot robot;

    private TestRobot() { }

    public static synchronized DesktopRobot get() throws Exception {
        if (robot == null) robot = DesktopRobot.start(m -> m.register("Concept: AprilTag", ConceptAprilTag.class));
        return robot;
    }
}
