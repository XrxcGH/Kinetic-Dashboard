package com.kinetic.desktop.host;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.hardware.MissingDevices;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.desktop.physics.HubCallCost;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ServoControllerEx;

import org.junit.After;
import org.junit.Test;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * Devices the configuration lacks sit on hidden hubs. On a robot they would sit on a configured hub, so their reads
 * follow that hub's bulk caching (no call of their own while it caches), and they reset at each OpMode's INIT as the
 * configured devices do.
 */
public class CreatedDevicesTest {
    private SimHost host;
    private final MissingDevices.Resolver previous = MissingDevices.resolver();

    @After public void tearDown() {
        if (host != null) host.close();
        HubCallCost.uninstall();
        MissingDevices.install(previous);
    }

    private static ConfigBinder twoHubs() throws Exception {
        ConfigBinder b = ConfigBinder.fromFile(new File(new File(System.getProperty("kinetic.desktop.fixtures"), "config"),
                "control-hub-expansion-hub.xml"));
        b.install(); // names the configuration lacks are created, as in a host run
        return b;
    }

    private static SimHub hiddenHubOf(ConfigBinder binder, String name) {
        for (SimHardware s : binder.created()) {
            if (s.hardwareMap().tryGet(com.qualcomm.robotcore.hardware.HardwareDevice.class, name) == null) continue;
            for (SimHub h : s.hubs().values()) return h;
        }
        return null;
    }

    @Test public void createdReadsFollowTheConfiguredHubsBulkCaching() throws Exception {
        AndroidShims.assume(getClass());
        HubCallCost cost = new HubCallCost().install();
        ConfigBinder binder = twoHubs();
        HardwareMap map = binder.hardwareMap();
        DcMotorEx extra = map.get(DcMotorEx.class, "extra_motor");
        SimHub hidden = hiddenHubOf(binder, "extra_motor");
        assertNotNull(hidden);
        assertTrue(hidden.hidden());
        assertSame("it follows the Control Hub", binder.hardware().hub("Control Hub"), hidden.leader());

        // caching OFF: each read of the created motor is a hub call, as on a robot
        long reads = cost.reads();
        extra.getCurrentPosition();
        assertEquals(1, cost.reads() - reads);

        // the team turns on MANUAL caching on the configured hubs: the created motor's reads ride in the bulk reads
        for (LynxModule m : map.getAll(LynxModule.class)) m.setBulkCachingMode(LynxModule.BulkCachingMode.MANUAL);
        for (LynxModule m : map.getAll(LynxModule.class)) m.clearBulkCache();
        reads = cost.reads();
        long bulk = cost.bulkReads();
        for (int i = 0; i < 5; i++) {
            extra.getCurrentPosition();
            extra.getVelocity();
        }
        assertEquals("no single reads", 0, cost.reads() - reads);
        assertEquals("no bulk read of its own", 0, cost.bulkReads() - bulk);
        assertEquals(LynxModule.BulkCachingMode.MANUAL, hidden.bulkCachingMode());

        // OFF again on the configured hubs: back to a call per read
        for (LynxModule m : map.getAll(LynxModule.class)) m.setBulkCachingMode(LynxModule.BulkCachingMode.OFF);
        reads = cost.reads();
        extra.getCurrentPosition();
        assertEquals(1, cost.reads() - reads);
    }

    @Test public void createdServosResetAtInitAsConfiguredOnesDo() throws Exception {
        AndroidShims.assume(getClass());
        ConfigBinder binder = twoHubs();
        HardwareMap map = binder.hardwareMap();
        Servo extra = map.get(Servo.class, "extra_servo");
        Servo wrist = map.get(Servo.class, "wrist");
        extra.setPosition(0.7);
        wrist.setPosition(0.7);
        assertTrue(pwmOn(extra));
        assertTrue(pwmOn(wrist));
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.LOCKSTEP).binder(binder)).start();
        host.init("Host: Iterative");
        for (int i = 0; i < 5; i++) host.step();
        assertTrue("a configured servo is off after INIT", !pwmOn(wrist));
        assertTrue("so is a created one", !pwmOn(extra));
    }

    private static boolean pwmOn(Servo s) {
        return ((ServoControllerEx) s.getController()).isServoPwmEnabled(s.getPortNumber());
    }
}
