package com.kinetic.desktop;

import org.junit.Test;

import java.io.File;
import java.net.URL;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Option A's split: the desktop SDK's stand-ins shadow FIRST's classes of the same name (they come first on the class
 * path), and FIRST's own classes the simulator keeps load and initialize from the SDK 12.0 jars.
 */
public class RealClassesLoadTest {
    private static final String[] STAND_INS = {
            "com.qualcomm.robotcore.eventloop.opmode.OpModeInternal",
            "com.qualcomm.robotcore.eventloop.opmode.OpMode",
            "com.qualcomm.robotcore.eventloop.opmode.LinearOpMode",
            "com.qualcomm.robotcore.hardware.HardwareMap",
            "com.qualcomm.robotcore.util.RobotLog",
            "com.qualcomm.robotcore.util.ElapsedTime",
            "com.qualcomm.hardware.lynx.LynxModule",
            "com.qualcomm.hardware.bosch.BHI260IMU",
    };

    private static final String[] KEPT = {
            "com.qualcomm.robotcore.hardware.DcMotorImplEx",
            "com.qualcomm.robotcore.hardware.ServoImplEx",
            "com.qualcomm.robotcore.hardware.CRServoImpl",
            "com.qualcomm.robotcore.hardware.CRServoImplEx",
            "com.qualcomm.robotcore.hardware.DigitalChannelImpl",
            "com.qualcomm.robotcore.hardware.Gamepad",
            "com.qualcomm.robotcore.hardware.PIDFCoefficients",
            "com.qualcomm.robotcore.hardware.PwmControl$PwmRange",
            "com.qualcomm.robotcore.hardware.QuaternionBasedImuHelper",
            "com.qualcomm.robotcore.util.Range",
            "com.qualcomm.hardware.rev.RevTouchSensor",
            "com.qualcomm.hardware.rev.RevHubOrientationOnRobot",
            "com.qualcomm.hardware.gobilda.GoBildaPinpointDriver",
            "com.qualcomm.hardware.sparkfun.SparkFunOTOS",
            "org.firstinspires.ftc.robotcore.internal.opmode.TelemetryImpl",
            "org.firstinspires.ftc.robotcore.internal.system.Deadline", // FIRST's, on the desktop SDK's ElapsedTime
            "org.firstinspires.ftc.robotcore.external.navigation.AngleUnit",
            "org.firstinspires.ftc.robotcore.external.navigation.Pose2D",
            "org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles",
            "org.firstinspires.ftc.vision.apriltag.AprilTagDetection",
            "org.firstinspires.ftc.vision.apriltag.AprilTagPoseFtc",
    };

    private static String location(Class<?> c) {
        URL url = c.getProtectionDomain().getCodeSource().getLocation();
        try {
            return new File(url.toURI()).getAbsolutePath();
        } catch (Exception e) {
            return url.toString();
        }
    }

    @Test
    public void standInsComeFromTheDesktopSdk() throws Exception {
        String sdkClasses = new File(System.getProperty("kinetic.desktop.sdkClasses")).getAbsolutePath();
        for (String name : STAND_INS) {
            Class<?> c = Class.forName(name, true, getClass().getClassLoader());
            assertTrue(name + " loaded from " + location(c), location(c).equals(sdkClasses));
        }
    }

    @Test
    public void keptClassesLoadAndInitializeFromFirstsJars() throws Exception {
        String sdkClasses = new File(System.getProperty("kinetic.desktop.sdkClasses")).getAbsolutePath();
        StringBuilder failures = new StringBuilder();
        for (String name : KEPT) {
            try {
                Class<?> c = Class.forName(name, true, getClass().getClassLoader());
                assertNotNull(c);
                if (location(c).equals(sdkClasses)) failures.append("\n  ").append(name).append(" is shadowed by the desktop SDK");
            } catch (Throwable t) {
                failures.append("\n  ").append(name).append(": ").append(t);
            }
        }
        assertTrue("kept FIRST classes that do not load:" + failures, failures.length() == 0);
    }
}
