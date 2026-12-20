package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.TempUnit;
import org.firstinspires.ftc.robotcore.external.navigation.VoltageUnit;
import org.junit.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** The hub module: bulk caching as the SDK defines it, and the values Kinetic's hub health reads by reflection. */
public class LynxModuleTest {
    @org.junit.Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    static SimHardware robot() {
        return new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "a")
                    .motor(1, "b")
                    .touchSensor(0, "limit")
                .build();
    }

    @Test
    public void offReadsEveryTime() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        DcMotor a = robot.hardwareMap().get(DcMotor.class, "a");
        assertEquals(LynxModule.BulkCachingMode.OFF, hub.getBulkCachingMode());
        robot.motor("a").setEncoderTicks(10);
        assertEquals(10, a.getCurrentPosition());
        robot.motor("a").setEncoderTicks(20);
        assertEquals(20, a.getCurrentPosition());
        assertEquals(0, robot.hub("Control Hub").bulkReads());
    }

    @Test
    public void autoRefreshesWhenAValueRepeats() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.AUTO);
        DcMotor a = robot.hardwareMap().get(DcMotor.class, "a");
        DcMotor b = robot.hardwareMap().get(DcMotor.class, "b");
        robot.motor("a").setEncoderTicks(10);
        robot.motor("b").setEncoderTicks(5);
        assertEquals(10, a.getCurrentPosition()); // bulk read 1
        robot.motor("a").setEncoderTicks(11);
        robot.motor("b").setEncoderTicks(6);
        assertEquals(5, b.getCurrentPosition()); // same bulk read
        assertEquals(11, a.getCurrentPosition()); // a repeats: bulk read 2
        assertEquals(2, robot.hub("Control Hub").bulkReads());
    }

    @Test
    public void manualHoldsUntilCleared() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.MANUAL);
        DcMotor a = robot.hardwareMap().get(DcMotor.class, "a");
        robot.motor("a").setEncoderTicks(10);
        assertEquals(10, a.getCurrentPosition());
        robot.motor("a").setEncoderTicks(11);
        assertEquals(10, a.getCurrentPosition());
        assertEquals(10, a.getCurrentPosition());
        hub.clearBulkCache();
        assertEquals(11, a.getCurrentPosition());
        assertTrue(robot.hardwareMap().get(com.qualcomm.robotcore.hardware.TouchSensor.class, "limit") != null);
    }

    /** As the SDK: only a switch to OFF drops the cache; MANUAL to AUTO keeps the current bulk read. */
    @Test
    public void onlyOffDropsTheCache() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.MANUAL);
        DcMotor a = robot.hardwareMap().get(DcMotor.class, "a");
        DcMotor b = robot.hardwareMap().get(DcMotor.class, "b");
        robot.motor("a").setEncoderTicks(10);
        robot.motor("b").setEncoderTicks(5);
        assertEquals(10, a.getCurrentPosition()); // bulk read 1
        robot.motor("b").setEncoderTicks(6);
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.AUTO);
        assertEquals(5, b.getCurrentPosition()); // still bulk read 1
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.OFF);
        assertEquals(6, b.getCurrentPosition()); // fresh
        assertEquals(1, robot.hub("Control Hub").bulkReads());
    }

    @Test
    public void bulkDataSnapshot() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        robot.motor("b").setEncoderTicks(42);
        robot.motor("b").setVelocity(100.4);
        robot.digital("limit").setInput(false);
        LynxModule.BulkData data = hub.getBulkData();
        assertEquals(42, data.getMotorCurrentPosition(1));
        assertEquals(100, data.getMotorVelocity(1));
        assertFalse(data.getDigitalChannelState(0));
        assertFalse(data.isFake());
    }

    @Test
    public void resetForOpModeTurnsCachingOff() {
        SimHardware robot = robot();
        LynxModule hub = robot.module("Control Hub");
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.AUTO);
        hub.resetDeviceConfigurationForOpMode();
        assertEquals(LynxModule.BulkCachingMode.OFF, hub.getBulkCachingMode());
    }

    /** The calls Kinetic's FtcHubs makes by reflection on a robot, which must work the same on the simulator. */
    @Test
    public void hubHealthByReflection() throws Exception {
        SimHardware robot = robot();
        SimHub sim = robot.hub("Control Hub");
        sim.setInputVoltage(12.5);
        sim.setCurrent(3.0);
        sim.setTemperature(41.0);
        HardwareMap map = robot.hardwareMap();
        Method unsafeIterable = HardwareMap.class.getMethod("unsafeIterable");
        assertNotNull(unsafeIterable.invoke(map));
        LynxModule hub = map.getAll(LynxModule.class).get(0);
        Class<?> c = hub.getClass();
        assertEquals(173, c.getMethod("getModuleAddress").invoke(hub));
        assertEquals(12.5, (Double) c.getMethod("getInputVoltage", VoltageUnit.class).invoke(hub, VoltageUnit.VOLTS), 1e-9);
        assertEquals(3000.0, (Double) c.getMethod("getCurrent", CurrentUnit.class).invoke(hub, CurrentUnit.MILLIAMPS), 1e-9);
        assertEquals(41.0, (Double) c.getMethod("getTemperature", TempUnit.class).invoke(hub, TempUnit.CELSIUS), 1e-9);
        assertEquals(5.0, (Double) c.getMethod("getAuxiliaryVoltage", VoltageUnit.class).invoke(hub, VoltageUnit.VOLTS), 1e-9);
        assertNotNull(c.getMethod("getGpioBusCurrent", CurrentUnit.class).invoke(hub, CurrentUnit.AMPS));
        assertNotNull(c.getMethod("getI2cBusCurrent", CurrentUnit.class).invoke(hub, CurrentUnit.AMPS));
        assertEquals(Boolean.FALSE, c.getMethod("isNotResponding").invoke(hub));
        assertEquals(LynxModule.BulkCachingMode.OFF, c.getMethod("getBulkCachingMode").invoke(hub));
        assertTrue(((List<?>) c.getMethod("getGlobalWarnings").invoke(hub)).isEmpty());
        sim.setNotResponding(true);
        assertEquals(1, ((List<?>) c.getMethod("getGlobalWarnings").invoke(hub)).size());

        Object controller = map.dcMotorController.get("Control Hub");
        assertEquals(hub, controller.getClass().getMethod("getModule").invoke(controller));
    }

    @Test
    public void serialNumbersFollowTheSdk() {
        SimHardware robot = new SimHardwareBuilder().controlHub("Control Hub").expansionHub("Expansion Hub 2", 2).build();
        assertTrue(robot.module("Control Hub").getSerialNumber().isEmbedded());
        assertNotNull(robot.module("Expansion Hub 2").getModuleSerialNumber());
        assertTrue(robot.module("Control Hub").isParent());
    }
}
