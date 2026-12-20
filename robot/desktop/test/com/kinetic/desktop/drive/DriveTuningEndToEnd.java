package com.kinetic.desktop.drive;

import com.kinetic.sim.physics.DrivePlant;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.fail;

/**
 * FS5's end-to-end acceptance, waiting on FS2 (the host that loads the team's code and its robot configuration) and FS6
 * (Kinetic's library on the simulated robot, with the app's protocol): Kinetic's Drive Tuning page, run against the
 * simulated drivetrain, measures the drive's true values. Not run yet: build.ps1 and build.sh run classes named
 * {@code *Test}; rename this class to {@code DriveTuningEndToEndTest} when FS2 and FS6 are in, and fill in the two
 * marked steps with their entry points.
 *
 * <p>The steps:
 * <ol>
 *   <li>FS2: start a simulated robot from {@code fixtures/config/control-hub-expansion-hub.xml} and its sim file, with
 *   lockstep time, and bind a {@link SimDrivetrain} built from {@link DriveSpec#fromSimFile} (errors off).</li>
 *   <li>FS6: select {@code KineticDriveTuning} (Kinetic's built-in OpMode), press INIT, connect a protocol client as the
 *   app does, and run the ramp, step, and coast tests ({@code testStart}, heartbeat, Run held).</li>
 *   <li>Check: the measured kS, kV, and kA are within the page's own tolerance of {@link #expectedGains}, and the test
 *   results carry the Field/Truth pose next to the robot's estimate.</li>
 * </ol>
 */
public class DriveTuningEndToEnd {
    /** The forward kS, kV, and kA the tuning should find, from the fixture's sim file. */
    static double[] expectedGains() throws Exception {
        String dir = System.getProperty("kinetic.desktop.fixtures");
        assertNotNull("set kinetic.desktop.fixtures to robot/desktop/fixtures", dir);
        String json = new String(Files.readAllBytes(new File(dir, "config/control-hub-expansion-hub.kinetic-sim.json").toPath()),
                StandardCharsets.UTF_8);
        DrivePlant.Truth t = DriveSpec.fromSimFile(json, DriveTestRobots.CATALOG).truth();
        return new double[]{t.kS, t.kV, t.kA};
    }

    @Test
    public void driveTuningMeasuresTheSimulatedDrive() throws Exception {
        double[] expected = expectedGains();
        // FS2: start the simulated robot here (the host's entry point), and bind the drivetrain to its hardware.
        // FS6: run KineticDriveTuning and the ramp, step, and coast tests through the app's protocol here.
        fail("Drive Tuning end to end needs FS2 (host) and FS6 (library and protocol); expected kS "
                + expected[0] + ", kV " + expected[1] + ", kA " + expected[2]);
    }
}
