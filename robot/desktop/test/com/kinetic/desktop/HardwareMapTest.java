package com.kinetic.desktop;

import com.kinetic.desktop.hardware.MissingDevices;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.desktop.hardware.SimVoltageSensor;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorImplEx;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.junit.After;
import org.junit.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** HardwareMap lookups as the SDK does them, over a map the public builder made. */
public class HardwareMapTest {
    @org.junit.Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    @After
    public void noResolver() {
        MissingDevices.install(null);
    }

    static SimHardware robot() {
        return new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "left", com.qualcomm.hardware.motors.GoBILDA5202Series.class)
                    .motor(1, "right")
                    .servo(0, "claw")
                    .crServo(1, "intake")
                    .touchSensor(1, "limit")
                    .digital(2, "beam")
                    .imu(0, "imu")
                .expansionHub("Expansion Hub 2", 2)
                    .motor(0, "lift")
                .build();
    }

    @Test
    public void getAndTryGetByNameAndType() {
        HardwareMap map = robot().hardwareMap();
        DcMotor left = map.get(DcMotor.class, "left");
        assertTrue(left instanceof DcMotorImplEx);
        assertSame(left, map.get(DcMotorEx.class, " left "));
        assertSame(left, map.dcMotor.get("left"));
        assertSame(left, map.get("left"));
        assertNotNull(map.get(Servo.class, "claw"));
        assertNotNull(map.get(TouchSensor.class, "limit"));
        assertNotNull(map.get(IMU.class, "imu"));
        assertNull(map.tryGet(Servo.class, "left"));
        assertNull(map.tryGet(DcMotor.class, "nope"));
    }

    @Test
    public void missingDevicesFailWithTheSdkText() {
        HardwareMap map = robot().hardwareMap();
        try {
            map.get(DcMotor.class, "nope");
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("Unable to find a hardware device with name \"nope\" and type DcMotor", e.getMessage());
        }
        try {
            map.get("nope");
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("Unable to find a hardware device with name \"nope\"", e.getMessage());
        }
        try {
            map.servo.get("nope");
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("Unable to find a hardware device with the name \"nope\"", e.getMessage());
        }
    }

    @Test
    public void getAllNamesAndIteration() {
        HardwareMap map = robot().hardwareMap();
        List<LynxModule> hubs = map.getAll(LynxModule.class);
        assertEquals(2, hubs.size());
        assertEquals(3, map.getAll(DcMotor.class).size());
        assertEquals(2, map.voltageSensor.size());
        assertTrue(map.get(VoltageSensor.class, "Control Hub") instanceof SimVoltageSensor);
        assertEquals(java.util.Collections.singleton("left"), map.getNamesOf(map.get(DcMotor.class, "left")));
        assertTrue(map.getAllNames(DcMotor.class).containsAll(java.util.Arrays.asList("left", "right", "lift")));
        Set<HardwareDevice> seen = new HashSet<HardwareDevice>();
        for (HardwareDevice d : map) seen.add(d);
        assertEquals(map.size(), seen.size());
        int unsafe = 0;
        for (HardwareDevice ignored : map.unsafeIterable()) unsafe++;
        assertEquals(map.size(), unsafe);
    }

    @Test
    public void deviceMappingsPutAndRemove() {
        HardwareMap map = robot().hardwareMap();
        DcMotor lift = map.dcMotor.get("lift");
        assertTrue(map.dcMotor.contains("lift"));
        assertTrue(map.dcMotor.remove("lift"));
        assertNull(map.tryGet(DcMotor.class, "lift"));
        map.dcMotor.put("lift2", lift);
        assertSame(lift, map.get(DcMotor.class, "lift2"));
        assertEquals(22, map.allDeviceMappings.size());
    }

    @Test
    public void connectionInfoNamesTheHubAndPort() {
        SimHardware robot = robot();
        HardwareMap map = robot.hardwareMap();
        assertEquals("USB (embedded); module 173", map.get(LynxModule.class, "Control Hub").getConnectionInfo());
        assertEquals("USB (embedded); module 2", map.get(LynxModule.class, "Expansion Hub 2").getConnectionInfo());
        assertEquals("USB (embedded); module 173; port 0", map.get(DcMotor.class, "left").getConnectionInfo());
        assertEquals("USB (embedded); module 173; bus 0; addr7=0x28", map.get(IMU.class, "imu").getConnectionInfo());
    }

    @Test
    public void aResolverCanAddAMissingDeviceOnGetOnly() {
        final SimHardware robot = robot();
        final HardwareMap map = robot.hardwareMap();
        final DcMotor lift = map.get(DcMotor.class, "lift");
        MissingDevices.install(new MissingDevices.Resolver() {
            @Override
            public boolean resolve(HardwareMap m, Class<?> type, String name) {
                if (!name.equals("auto")) return false;
                m.dcMotor.put(name, lift);
                return true;
            }
        });
        assertNull("tryGet must not create devices", map.tryGet(DcMotor.class, "auto"));
        assertSame(lift, map.get(DcMotor.class, "auto"));
        try {
            map.get(DcMotor.class, "other");
            fail();
        } catch (IllegalArgumentException expected) {
            // the resolver declined
        }
    }
}
