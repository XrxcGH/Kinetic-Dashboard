package com.kinetic.desktop.host;

import com.kinetic.desktop.config.Hub;
import com.kinetic.desktop.config.RobotConfigXml;
import com.kinetic.desktop.hardware.MissingDevices;
import com.kinetic.desktop.sensors.OutputLog;
import com.qualcomm.hardware.dfrobot.HuskyLens;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.rev.Rev2mDistanceSensor;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;
import com.qualcomm.hardware.rev.RevColorSensorV3;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.AnalogInput;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.CompassSensor;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.LED;
import com.qualcomm.robotcore.hardware.NormalizedColorSensor;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** The simulated robot's devices from FIRST's configuration files, and the answers for names a file lacks. */
public class ConfigBinderTest {
    private MissingDevices.Resolver previous;

    private static File fixture(String name) {
        return new File(new File(System.getProperty("kinetic.desktop.fixtures"), "config"), name);
    }

    @Before public void saveResolver() {
        previous = MissingDevices.resolver();
    }

    @After public void restoreResolver() {
        MissingDevices.install(previous);
    }

    @Test public void hubsAreBuiltInTheSdksOrderParentFirst() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("control-hub-expansion-hub.xml"));
        List<String> order = new ArrayList<String>();
        for (Hub h : ConfigBinder.sdkHubOrder(b.robot().hubs())) order.add(h.name());
        // the file lists the Expansion Hub first; the SDK connects the parent (the Control Hub) first
        assertEquals(Arrays.asList("Control Hub", "Expansion Hub 2"), order);
        LynxModule control = b.hardware().module("Control Hub");
        LynxModule expansion = b.hardware().module("Expansion Hub 2");
        assertTrue(control.isParent());
        assertEquals(173, control.getModuleAddress());
        assertFalse(expansion.isParent());
        assertEquals(2, expansion.getModuleAddress());
        assertEquals(2, b.hardwareMap().getAll(LynxModule.class).size());
    }

    @Test public void configuredDevicesBindToTheirSdkTypes() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("sample-robot.xml"));
        HardwareMap map = b.hardwareMap();
        assertNotNull(map.get(DcMotor.class, "left_drive"));
        assertNotNull(map.get(DcMotorEx.class, "right_drive"));
        assertNotNull(map.get(Servo.class, "claw"));
        assertNotNull(map.get(IMU.class, "imu"));
        assertNotNull(map.get(WebcamName.class, "Webcam 1"));

        ConfigBinder two = ConfigBinder.fromFile(fixture("control-hub-expansion-hub.xml"));
        HardwareMap m2 = two.hardwareMap();
        for (String n : new String[]{"lift_left", "lift_right", "arm", "flywheel", "left_front_drive", "right_back_drive"}) {
            assertNotNull(n, m2.get(DcMotor.class, n));
        }
        assertNotNull(m2.get(DigitalChannel.class, "lift_bottom"));
        assertNotNull(m2.get(Limelight3A.class, "limelight"));
        // FS7: the I2C sensors are FIRST's own drivers over simulated chips
        assertNotNull(m2.get(SparkFunOTOS.class, "otos"));
        assertNotNull(m2.get(RevColorSensorV3.class, "sample_color"));
        assertNotNull(m2.get(NormalizedColorSensor.class, "sample_color"));
        assertNotNull(m2.get(Rev2mDistanceSensor.class, "front_distance"));
        assertNotNull(m2.get(DistanceSensor.class, "front_distance"));
        assertTrue(two.notBuilt().toString(), two.notBuilt().isEmpty());
    }

    @Test public void aConfiguredNameAskedAsTheWrongTypeFailsWithTheSdksMessage() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("sample-robot.xml"));
        b.install();
        HardwareMap map = b.hardwareMap();
        expectSdkMessage(map, Servo.class, "left_drive");
        expectSdkMessage(map, TouchSensor.class, "left_drive"); // isInstance: a motor is never a touch sensor
        expectSdkMessage(map, CRServo.class, "claw");
        boolean noticed = false;
        for (String n : b.notices()) noticed |= n.contains("\"left_drive\"") && n.contains("Servo");
        assertTrue(b.notices().toString(), noticed);
    }

    @Test public void aMissingNameIsCreatedAndFlagged() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("sample-robot.xml"));
        b.install();
        b.takeNotices();
        HardwareMap map = b.hardwareMap();
        DcMotor arm = map.get(DcMotor.class, "arm_motor");
        assertNotNull(arm);
        assertSame(arm, map.get(DcMotor.class, "arm_motor"));
        assertNotNull(map.get(Servo.class, "new_servo"));
        assertEquals(2, b.created().size());
        List<String> notices = b.takeNotices();
        assertEquals(notices.toString(), 2, notices.size());
        assertTrue(notices.get(0), notices.get(0).contains("\"arm_motor\"") && notices.get(0).contains("configuration"));
        // asking again flags nothing new
        map.get(DcMotor.class, "arm_motor");
        assertTrue(b.takeNotices().isEmpty());
    }

    @Test public void aConfiguredDeviceTheSimulatorCannotBuildIsAStandInForAnInterfaceWithOneNotice() throws Exception {
        ConfigBinder b = ConfigBinder.of(RobotConfigXml.parse("<Robot type=\"FirstInspires-FTC\">"
                + "<LynxUsbDevice name=\"Control Hub Portal\" serialNumber=\"(embedded)\" parentModuleAddress=\"173\">"
                + "<LynxModule name=\"Control Hub\" port=\"173\"><TeamLidar name=\"lidar\" port=\"0\" bus=\"3\" />"
                + "</LynxModule></LynxUsbDevice></Robot>", "Stand-ins", ConfigBinder.SDK_KINDS));
        b.install();
        b.takeNotices();
        assertTrue(b.notBuilt().contains("lidar"));
        DistanceSensor lidar = b.hardwareMap().get(DistanceSensor.class, "lidar");
        assertEquals(0, lidar.getDistance(DistanceUnit.MM), 0);
        assertSame(lidar, b.hardwareMap().get(DistanceSensor.class, "lidar"));
        List<String> notices = b.takeNotices();
        assertEquals(notices.toString(), 1, notices.size());
        assertTrue(notices.get(0), notices.get(0).contains("\"lidar\" (TeamLidar) is not simulated yet"));
        // a class the stand-in cannot be fails as on a robot
        expectSdkMessage(b.hardwareMap(), SparkFunOTOS.class, "lidar");
    }

    @Test public void servoHubServosAreSimulatedOnAHiddenHub() throws Exception {
        ConfigBinder b = ConfigBinder.of(RobotConfigXml.parse("<Robot type=\"FirstInspires-FTC\">"
                + "<LynxUsbDevice name=\"Control Hub Portal\" serialNumber=\"(embedded)\" parentModuleAddress=\"173\">"
                + "<LynxModule name=\"Control Hub\" port=\"173\" />"
                + "<ServoHub name=\"Servo Hub 3\" port=\"3\"><Servo name=\"flap\" port=\"5\" />"
                + "<RevBlinkinLedDriver name=\"glow\" port=\"2\" /></ServoHub>"
                + "</LynxUsbDevice></Robot>", "Servo Hub", ConfigBinder.SDK_KINDS));
        b.install();
        Servo flap = b.hardwareMap().get(Servo.class, "flap");
        flap.setPosition(0.75);
        assertEquals(0.75, flap.getPosition(), 1e-9);
        b.hardwareMap().get(RevBlinkinLedDriver.class, "glow").setPattern(RevBlinkinLedDriver.BlinkinPattern.BLUE);
        assertEquals("BLUE", b.sensors().outputs().latest(OutputLog.BLINKIN, "glow"));
        assertTrue(b.notBuilt().isEmpty());
        boolean noticed = false;
        for (String n : b.notices()) noticed |= n.contains("\"Servo Hub 3\"") && n.contains("not simulated yet");
        assertTrue(b.notices().toString(), noticed);
    }

    @Test public void otherHardwareMapsAreLeftAlone() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("sample-robot.xml"));
        b.install();
        expectSdkMessage(new HardwareMap(null, null), DcMotor.class, "arm_motor");
        assertTrue(b.created().isEmpty());
    }

    @Test public void withoutAConfigurationEveryNameIsCreated() {
        ConfigBinder b = ConfigBinder.empty();
        b.install();
        assertNotNull(b.hardwareMap().get(DcMotor.class, "front_left_drive"));
        assertNotNull(b.hardwareMap().get(DigitalChannel.class, "limit"));
        assertEquals(2, b.created().size());
    }

    @Test public void createdSensorNamesAreSimulatedOrInertStandIns() {
        ConfigBinder b = ConfigBinder.empty();
        b.install();
        b.takeNotices();
        HardwareMap map = b.hardwareMap();
        assertTrue(map.get(DistanceSensor.class, "front_distance") instanceof Rev2mDistanceSensor);
        assertTrue(map.get(NormalizedColorSensor.class, "floor_color") instanceof RevColorSensorV3);
        assertNotNull(map.get(AnalogInput.class, "arm_pot"));
        assertNotNull(map.get(LED.class, "status_led"));
        RevBlinkinLedDriver lights = map.get(RevBlinkinLedDriver.class, "lights");
        lights.setPattern(RevBlinkinLedDriver.BlinkinPattern.RED);
        assertEquals("RED", b.sensors().outputs().latest(OutputLog.BLINKIN, "lights"));
        HuskyLens lens = map.get(HuskyLens.class, "lens");
        assertEquals(0, lens.blocks().length);
        // an interface no driver in FIRST's table implements: a minimal stand-in
        CompassSensor compass = map.get(CompassSensor.class, "compass");
        assertEquals(0, compass.getDirection(), 0);
        assertEquals(7, b.created().size());
        int inert = 0;
        for (String n : b.takeNotices()) if (n.contains("is not simulated yet")) inert++;
        assertEquals(2, inert);
    }

    private static void expectSdkMessage(HardwareMap map, Class<?> type, String name) {
        try {
            map.get(type, name);
            fail(name + " as " + type.getSimpleName() + " should fail");
        } catch (IllegalArgumentException e) {
            assertEquals(String.format("Unable to find a hardware device with name \"%s\" and type %s", name,
                    type.getSimpleName()), e.getMessage());
        }
    }

    @Test public void aPlainDigitalDeviceUsedAsAnOutputIsRecorded() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("control-hub-expansion-hub.xml"));
        b.install();
        HardwareMap map = b.hardwareMap();
        DigitalChannel pin = map.get(DigitalChannel.class, "lift_bottom");
        pin.setState(true); // an input: nothing is written
        assertEquals(null, b.sensors().outputs().latest(OutputLog.DIGITAL, "lift_bottom"));
        pin.setMode(DigitalChannel.Mode.OUTPUT);
        pin.setState(true);
        pin.setState(true); // a repeat is not a change
        pin.setState(false);
        List<String> changes = new ArrayList<String>();
        for (OutputLog.Change c : b.sensors().outputs().changes()) changes.add(c.toString());
        assertEquals(Arrays.asList("Sim/Digital/lift_bottom = true", "Sim/Digital/lift_bottom = false"), changes);
        // a created digital channel records too
        DigitalChannel created = map.get(DigitalChannel.class, "beacon");
        created.setMode(DigitalChannel.Mode.OUTPUT);
        created.setState(true);
        assertEquals(Boolean.TRUE, b.sensors().outputs().latest(OutputLog.DIGITAL, "beacon"));
    }
}
