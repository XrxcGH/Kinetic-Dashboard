package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;
import org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The desktop BHI260IMU: FIRST's own helper applies the mounting and yaw reset to the simulated chip reading. */
public class ImuTest {
    @org.junit.Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    static SimHardware robot() {
        return new SimHardwareBuilder().controlHub("Control Hub").imu(0, "imu").build();
    }

    @Test
    public void flatHubReportsHeadingAsYaw() {
        SimHardware robot = robot();
        IMU imu = robot.hardwareMap().get(IMU.class, "imu");
        assertTrue(imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))));
        robot.imu("imu").setFlatHeading(Math.toRadians(30), 1);
        YawPitchRollAngles a = imu.getRobotYawPitchRollAngles();
        assertEquals(30.0, a.getYaw(AngleUnit.DEGREES), 1e-3);
        assertEquals(0.0, a.getPitch(AngleUnit.DEGREES), 1e-3);
        assertEquals(0.0, a.getRoll(AngleUnit.DEGREES), 1e-3);
    }

    @Test
    public void resetYawMakesTheCurrentHeadingZero() {
        SimHardware robot = robot();
        IMU imu = robot.hardwareMap().get(IMU.class, "imu");
        robot.imu("imu").setFlatHeading(Math.toRadians(50), 1);
        imu.resetYaw();
        robot.imu("imu").setFlatHeading(Math.toRadians(80), 2);
        assertEquals(30.0, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES), 1e-3);
    }

    private static Quaternion yawPitch(double yawDeg, double pitchDeg) {
        double y = Math.toRadians(yawDeg) / 2, p = Math.toRadians(pitchDeg) / 2;
        Quaternion yaw = new Quaternion((float) Math.cos(y), 0, 0, (float) Math.sin(y), 1);
        Quaternion pitch = new Quaternion((float) Math.cos(p), (float) Math.sin(p), 0, 0, 1);
        return yaw.multiply(pitch, 1);
    }

    @Test
    public void mountingIsApplied() {
        SimHardware robot = robot();
        IMU imu = robot.hardwareMap().get(IMU.class, "imu");
        // hub standing on its edge: logo facing forward, USB up; the code describes it correctly
        RevHubOrientationOnRobot mounting = new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.FORWARD, RevHubOrientationOnRobot.UsbFacingDirection.UP);
        imu.initialize(new IMU.Parameters(mounting));
        robot.imu("imu").setRobotOrientation(yawPitch(0, 0), mounting, 1);
        imu.resetYaw();
        robot.imu("imu").setRobotOrientation(yawPitch(40, 10), mounting, 2);
        YawPitchRollAngles a = imu.getRobotYawPitchRollAngles();
        assertEquals(40.0, a.getYaw(AngleUnit.DEGREES), 1e-2);
        assertEquals(10.0, a.getPitch(AngleUnit.DEGREES), 1e-2);
        assertEquals(0.0, a.getRoll(AngleUnit.DEGREES), 1e-2);
    }

    @Test
    public void angularVelocityPassesThroughTheMounting() {
        SimHardware robot = robot();
        IMU imu = robot.hardwareMap().get(IMU.class, "imu");
        robot.imu("imu").setAngularVelocity(0, 0, Math.toRadians(90), 1);
        AngularVelocity v = imu.getRobotAngularVelocity(AngleUnit.DEGREES);
        assertEquals(90.0, v.zRotationRate, 1e-3);

        RevHubOrientationOnRobot mounting = new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.LEFT, RevHubOrientationOnRobot.UsbFacingDirection.UP);
        imu.initialize(new IMU.Parameters(mounting));
        robot.imu("imu").setRobotAngularVelocity(0, 0, Math.toRadians(90), mounting, 2);
        v = imu.getRobotAngularVelocity(AngleUnit.DEGREES);
        assertEquals(90.0, v.zRotationRate, 1e-2);
        assertEquals(0.0, v.xRotationRate, 1e-2);
        assertEquals(0.0, v.yRotationRate, 1e-2);
    }

    @Test
    public void anAbsentChipFailsToInitialize() {
        SimHardware robot = robot();
        IMU imu = robot.hardwareMap().get(IMU.class, "imu");
        robot.imu("imu").setPresent(false);
        assertFalse(imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))));
    }
}
