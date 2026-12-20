package com.kinetic.desktop.host;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.config.RobotConfigXml;
import com.kinetic.desktop.drive.DriveSpec;
import com.kinetic.desktop.physics.SimFile;
import com.kinetic.desktop.physics.SimPhysics;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.hardware.bosch.BNO055IMU;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The BNO055 of an older Control Hub or Expansion Hub (the {@code LynxEmbeddedIMU} tag) is simulated as the hub IMU,
 * as the BHI260AP is: through FIRST's IMU interface it turns with the robot, and the sim file's IMU binds to it. Code
 * that uses the older BNO055IMU interface gets FIRST's driver over a chip that does not answer, and one notice.
 */
public class HubImuTest {
    private static String fixture(String name) throws Exception {
        File config = new File(System.getProperty("kinetic.desktop.fixtures"), "config");
        return new String(Files.readAllBytes(new File(config, name).toPath()), StandardCharsets.UTF_8);
    }

    @Test public void aBno055HubImuTurnsWithTheRobot() throws Exception {
        AndroidShims.assume(getClass());
        String xml = fixture("control-hub-expansion-hub.xml").replace("<ControlHubImuBHI260AP name=\"imu\"",
                "<LynxEmbeddedIMU name=\"imu\"");
        assertTrue(xml.contains("<LynxEmbeddedIMU name=\"imu\""));
        ConfigBinder binder = ConfigBinder.of(RobotConfigXml.parse(xml, "Two Hubs", ConfigBinder.SDK_KINDS));
        assertTrue(binder.notBuilt().toString(), !binder.notBuilt().contains("imu"));
        String json = fixture("control-hub-expansion-hub.kinetic-sim.json");
        File testDir = new File(System.getProperty("kinetic.desktop.testDir"));
        MotorModel.Catalog catalog = MotorModel.Catalog.load(new File(testDir, "../../../app/shared/motorCatalog.json"));
        SimPhysics physics = SimPhysics.bind(binder.hardware(), SimFile.parse(json), DriveSpec.fromSimFile(json, catalog), catalog);
        for (String w : physics.warnings()) assertTrue("no IMU warning: " + w, !w.contains("IMU"));

        HardwareMap map = binder.hardwareMap();
        IMU imu = map.get(IMU.class, "imu");
        assertNotNull(imu);
        assertTrue(imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))));
        imu.resetYaw();
        // the left side back and the right side forward: the robot turns in place
        for (String n : new String[]{"left_front_drive", "left_back_drive"}) map.get(DcMotor.class, n).setPower(-0.4);
        for (String n : new String[]{"right_front_drive", "right_back_drive"}) map.get(DcMotor.class, n).setPower(0.4);
        for (int i = 0; i < 100; i++) physics.step(0.01);
        double heading = physics.drivetrain().truePose()[2];
        assertTrue("the robot turned: " + heading, Math.abs(heading) > 0.3);
        double yaw = imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS);
        assertEquals("the BNO055 reads the turn", heading, yaw, 0.02);
        assertTrue(Math.abs(imu.getRobotAngularVelocity(AngleUnit.RADIANS).zRotationRate) > 0.1);

        // the older interface: FIRST's driver over an inert chip, with one notice that says what is simulated
        binder.takeNotices();
        BNO055IMU old = map.get(BNO055IMU.class, "imu");
        assertNotNull(old);
        assertTrue("the older driver's chip does not answer", !old.initialize(new BNO055IMU.Parameters()));
        List<String> notices = new ArrayList<String>();
        for (String n : binder.takeNotices()) if (n.contains("\"imu\"")) notices.add(n);
        assertEquals(notices.toString(), 1, notices.size());
        assertTrue(notices.get(0), notices.get(0).contains("simulated through FIRST's IMU interface only. Through the older"
                + " BNO055IMU interface the chip does not answer, so initialize() returns false; get it as an IMU to simulate it."));
    }
}
