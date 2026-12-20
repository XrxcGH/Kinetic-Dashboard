package com.kinetic.desktop.host;

import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.junit.After;
import org.junit.Test;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The host with a sim file (seam b): the devices it names that the configuration lacks are created and flagged before
 * the physics binds, and one binder moves them on the robot's one battery, stepped by the host.
 */
public class HostPhysicsTest {
    private SimHost host;

    @After public void closeHost() {
        if (host != null) host.close();
    }

    @Test public void aSimFileBindsPhysicsAndCreatesTheDevicesItNames() throws Exception {
        File testDir = new File(System.getProperty("kinetic.desktop.testDir"));
        HostLifecycleTest.Recorder events = new HostLifecycleTest.Recorder();
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.LOCKSTEP)
                .binder(ConfigBinder.empty()).listener(events)
                .simFile(new File(testDir, "com/kinetic/desktop/physics/lift-kinetic-sim.json"))
                .catalog(MotorModel.Catalog.load(new File(testDir, "../../../app/shared/motorCatalog.json")))).start();
        assertNotNull(host.physics());
        // an empty configuration: every device the sim file names is created and flagged once, before the code asks
        for (String name : new String[]{"liftLeft", "liftRight", "turret", "spare", "claw", "intake", "liftDown"}) {
            assertEquals(events.lines.toString(), 1, events.starting("notice: \"" + name + "\" is not in the robot configuration").size());
        }
        // they sit on hidden hubs (no idle current of their own: a real robot would have them on a hub already counted)
        assertTrue(host.binder().hardware().hubs().size() > 0);
        for (SimHub hub : host.binder().hardware().hubs().values()) assertTrue("a created device's hub is hidden", hub.hidden());
        HardwareMap map = host.binder().hardwareMap();
        DcMotorEx left = map.get(DcMotorEx.class, "liftLeft"), right = map.get(DcMotorEx.class, "liftRight");
        assertEquals("the physics drives them", "Lift", host.physics().motor("liftLeft").mechanism());
        left.setPower(1);
        right.setPower(1);
        for (int i = 0; i < 300; i++) host.step();
        assertTrue("the lift rose: " + left.getCurrentPosition(), left.getCurrentPosition() > 50);
        assertTrue("one battery carries it: " + host.physics().battery().volts(), host.physics().battery().volts() < 13);
        assertEquals("no second notice when the code asks", 1,
                events.starting("notice: \"liftLeft\" is not in the robot configuration").size());
    }
}
