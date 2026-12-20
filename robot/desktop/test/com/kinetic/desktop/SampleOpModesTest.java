package com.kinetic.desktop;

import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;

import org.firstinspires.ftc.robotcontroller.external.samples.BasicOmniOpMode_Linear;
import org.firstinspires.ftc.robotcontroller.external.samples.BasicOpMode_Iterative;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * FS0's probe OpModes as tests: FIRST's own BasicOmniOpMode_Linear, BasicOpMode_Iterative, and ConceptAprilTag samples
 * (unchanged, in robot/desktop/fixtures) compile against the desktop SDK plus FIRST's jars. The first two run under the
 * host's lifecycle, read the gamepad, set motor powers through FIRST's DcMotorImplEx, and send telemetry.
 */
public class SampleOpModesTest {
    /** ConceptAprilTag compiled with the other fixtures; running it needs the vision stand-ins (lane FS1b). */
    @Test
    public void conceptAprilTagCompiles() throws Exception {
        Class<?> c = Class.forName("org.firstinspires.ftc.robotcontroller.external.samples.ConceptAprilTag", false,
                getClass().getClassLoader());
        assertTrue(LinearOpMode.class.isAssignableFrom(c));
    }

    @Test
    public void basicOmniLinearDrivesFromTheGamepad() throws Exception {
        AndroidShims.assume(getClass());
        final SimHardware robot = new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "front_left_drive")
                    .motor(1, "back_left_drive")
                    .motor(2, "front_right_drive")
                    .motor(3, "back_right_drive")
                .build();
        BasicOmniOpMode_Linear op = new BasicOmniOpMode_Linear();
        final TestHost host = new TestHost(op, robot.hardwareMap());
        host.init();
        host.until("Initialized telemetry", 3000, () -> host.telemetryContains("Initialized"));
        host.start();
        host.gamepad1.left_stick_y = -1.0f; // full forward
        host.sendGamepads();
        host.until("forward power", 3000, () -> Math.abs(robot.motor("front_right_drive").power() - 1.0) < 1e-6);
        // left motors are reversed in the sample, so the hub port sees the opposite sign
        assertEquals(-1.0, robot.motor("front_left_drive").power(), 1e-6);
        assertEquals(-1.0, robot.motor("back_left_drive").power(), 1e-6);
        assertEquals(1.0, robot.motor("back_right_drive").power(), 1e-6);

        host.gamepad1.left_stick_y = 0f;
        host.gamepad1.right_stick_x = 0.5f; // turn right in place
        host.sendGamepads();
        host.until("turn power", 3000, () -> Math.abs(robot.motor("front_right_drive").power() + 0.5) < 1e-6);
        assertEquals(-0.5, robot.motor("front_left_drive").power(), 1e-6);
        host.until("run-time telemetry", 3000, () -> host.telemetryContains("Run Time"));
        assertEquals("it runs until STOP", 0, host.stopRequests);
        host.stop();
    }

    @Test
    public void basicIterativeDrivesFromTheGamepad() throws Exception {
        AndroidShims.assume(getClass());
        final SimHardware robot = new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "left_drive")
                    .motor(1, "right_drive")
                .build();
        BasicOpMode_Iterative op = new BasicOpMode_Iterative();
        final TestHost host = new TestHost(op, robot.hardwareMap());
        host.init();
        host.until("Initialized telemetry", 3000, () -> host.telemetryContains("Initialized"));
        host.start();
        host.gamepad1.left_stick_y = -0.6f;
        host.gamepad1.right_stick_x = 0.2f;
        host.sendGamepads();
        host.until("drive power", 3000, () -> Math.abs(robot.motor("right_drive").power() - 0.4) < 1e-6);
        assertEquals(-0.8, robot.motor("left_drive").power(), 1e-6); // reversed in the sample
        host.until("motor telemetry", 3000, () -> host.telemetryContains("left (0.80), right (0.40)"));
        host.stop();
        assertTrue(com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess.isThreadFinished(op));
    }
}
