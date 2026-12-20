package com.kinetic.desktop.config;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Found, created and flagged, and wrong-type answers to hardwareMap requests (spec §8, Q5). */
public class DeviceLookupTest {
    private static DeviceLookup lookup() throws Exception {
        return new DeviceLookup(RobotConfigXml.parse(RobotConfigXmlTest.fixture("control-hub.xml")));
    }

    @Test
    public void foundByAcceptedKind() throws Exception {
        DeviceLookup l = lookup();
        DeviceLookup.Result r = l.find("DcMotorEx", "left_front_drive");
        assertEquals(DeviceLookup.Outcome.FOUND, r.outcome());
        assertEquals("left_front_drive", r.device().name());
        assertNull(r.message());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("CRServo", "intake_roller").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("DcMotorSimple", "intake_roller").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("TouchSensor", "lift_bottom").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("IMU", "imu").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("GoBildaPinpointDriver", "pinpoint").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("WebcamName", "Webcam 1").outcome());
        assertEquals(DeviceLookup.Outcome.FOUND, l.find("HardwareDevice", "claw").outcome());
        assertTrue(l.flags().isEmpty());
    }

    @Test
    public void hubsByName() throws Exception {
        DeviceLookup l = lookup();
        DeviceLookup.Result r = l.find("LynxModule", "Control Hub");
        assertEquals(DeviceLookup.Outcome.FOUND_HUB, r.outcome());
        assertEquals(173, r.hub().address());
        assertEquals(DeviceLookup.Outcome.FOUND_HUB, l.find("VoltageSensor", "Control Hub").outcome());
    }

    @Test
    public void missingNamesAreCreatedAndFlaggedOnce() throws Exception {
        DeviceLookup l = lookup();
        DeviceLookup.Result r = l.find("DcMotor", "left_drive");
        assertEquals(DeviceLookup.Outcome.CREATED, r.outcome());
        assertTrue(r.device().created());
        assertEquals(DeviceKind.MOTOR, r.device().kind());
        assertEquals("Motor", r.device().tag());
        assertEquals("not configured", r.device().where());
        assertEquals("\"left_drive\" is not in the robot configuration \"Control Hub Only\". Kinetic created a simulated "
                + "motor so the OpMode can run. Add it to the configuration on the robot, or fix the name in the code.",
                r.message());
        // asked again: the same device, no second flag
        DeviceLookup.Result again = l.find("DcMotorEx", "left_drive");
        assertEquals(DeviceLookup.Outcome.FOUND, again.outcome());
        assertSame(r.device(), again.device());
        assertEquals(1, l.flags().size());
        assertEquals(1, l.created().size());

        DeviceLookup.Result imu = l.find("IMU", "imu2");
        assertEquals(DeviceKind.I2C, imu.device().kind());
        assertTrue(imu.message(), imu.message().contains("Kinetic created a simulated I2C device"));
        DeviceLookup.Result custom = l.find("MyTeamSensor", "thing");
        assertEquals(DeviceKind.UNKNOWN, custom.device().kind());
        assertTrue(custom.message(), custom.message().contains("Kinetic created an inert MyTeamSensor that reads zeros"));
        assertEquals(3, l.flags().size());
    }

    @Test
    public void nearMissNamesAreSuggested() throws Exception {
        DeviceLookup.Result r = lookup().find("DcMotor", "Left Front Drive");
        assertTrue(r.message(), r.message().endsWith(" Did you mean \"left_front_drive\"?"));
    }

    @Test
    public void wrongTypeFailsWithTheSdkMessage() throws Exception {
        DeviceLookup l = lookup();
        DeviceLookup.Result r = l.find("DcMotor", "claw");
        assertEquals(DeviceLookup.Outcome.WRONG_TYPE, r.outcome());
        assertEquals("Unable to find a hardware device with name \"claw\" and type DcMotor", r.sdkMessage());
        assertEquals("\"claw\" is a servo (Control Hub, servo port 0) in the robot configuration, not a DcMotor. Fix the "
                + "type in the code, or the device in the configuration.", r.message());
        DeviceLookup.Result imu = l.find("Servo", "imu");
        assertTrue(imu.message(), imu.message().startsWith("\"imu\" is an I2C device (Control Hub, I2C bus 0)"));
        DeviceLookup.Result hub = l.find("DcMotor", "Control Hub");
        assertEquals(DeviceLookup.Outcome.WRONG_TYPE, hub.outcome());
        assertTrue(l.created().isEmpty());
    }

    @Test
    public void noConfigurationNameStillReads() throws Exception {
        DeviceLookup l = new DeviceLookup(RobotConfigXml.parse("<Robot type=\"FirstInspires-FTC\" />", null));
        assertTrue(l.find("Servo", "s").message().startsWith("\"s\" is not in the robot configuration. Kinetic created"));
    }
}
