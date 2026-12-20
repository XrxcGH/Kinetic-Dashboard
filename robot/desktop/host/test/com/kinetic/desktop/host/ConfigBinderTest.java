package com.kinetic.desktop.host;

import com.kinetic.desktop.config.Hub;
import com.kinetic.desktop.hardware.MissingDevices;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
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
        // I2C sensors other than the IMU come with FS7: listed, not built
        assertTrue(two.notBuilt().toString(), two.notBuilt().containsAll(Arrays.asList("otos", "sample_color", "front_distance")));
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

    @Test public void aConfiguredDeviceTheSimulatorDoesNotBuildYetFailsWithANotice() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(fixture("control-hub-expansion-hub.xml"));
        b.install();
        expectSdkMessage(b.hardwareMap(), SparkFunOTOS.class, "otos");
        boolean noticed = false;
        for (String n : b.notices()) noticed |= n.contains("\"otos\"") && n.contains("does not simulate");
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

    private static void expectSdkMessage(HardwareMap map, Class<?> type, String name) {
        try {
            map.get(type, name);
            fail(name + " as " + type.getSimpleName() + " should fail");
        } catch (IllegalArgumentException e) {
            assertEquals(String.format("Unable to find a hardware device with name \"%s\" and type %s", name,
                    type.getSimpleName()), e.getMessage());
        }
    }
}
