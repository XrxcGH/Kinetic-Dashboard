package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimHub;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotorEx;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** The per-hub-call cost model: a loop's time follows its hub calls, and bulk caching saves it as on a robot. */
public class HubCallCostTest {
    private HubCallCost cost;

    @Before
    public void setUp() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
        cost = new HubCallCost().install();
    }

    @After
    public void tearDown() {
        HubCallCost.uninstall();
    }

    private static final String[] FOUR = {"liftLeft", "liftRight", "turret", "spare"};

    /** One loop: read four encoders and four velocities, then set four powers. */
    private static void loop(PhysicsBench b, double power) {
        for (String n : FOUR) {
            DcMotorEx m = b.motor(n);
            m.getCurrentPosition();
            m.getVelocity();
        }
        for (String n : FOUR) b.motor(n).setPower(power);
    }

    @Test
    public void linksFollowTheTopology() {
        PhysicsBench b = new PhysicsBench();
        b.physics.assignLinks(cost);
        assertEquals(HubCallCost.Link.EMBEDDED, cost.link(b.hardware.hub("Control Hub")));
        assertEquals(HubCallCost.Link.RS485, cost.link(b.hardware.hub("Expansion Hub 2")));
    }

    @Test
    public void bulkCachingCutsTheLoopTimeTheWayItDoesOnARobot() {
        PhysicsBench b = new PhysicsBench();
        b.physics.assignLinks(cost);
        cost.takeOwedNanos();
        loop(b, 0.1);
        long off = cost.takeLoopNanos();
        // caching OFF: eight reads and four writes, each a hub transaction on the Control Hub's own module
        assertEquals(8 * 1300000L + 4 * 1300000L, off);

        LynxModule hub = b.hardware.module("Control Hub");
        hub.setBulkCachingMode(LynxModule.BulkCachingMode.MANUAL);
        hub.clearBulkCache();
        cost.takeOwedNanos();
        long bulkBefore = cost.bulkReads();
        loop(b, 0.2);
        long manual = cost.takeLoopNanos();
        // MANUAL: one bulk read serves all eight reads
        assertEquals(1, cost.bulkReads() - bulkBefore);
        assertEquals(1500000L + 4 * 1300000L, manual);
        assertTrue(manual < off / 2);

        // the same powers again: FIRST's controller sends no write for a power the motor already has
        hub.clearBulkCache();
        loop(b, 0.2);
        assertEquals(1500000L, cost.takeLoopNanos());
    }

    @Test
    public void expansionHubCallsCostMoreAndALoopNeverTakesNoTime() {
        PhysicsBench b = new PhysicsBench();
        b.physics.assignLinks(cost);
        cost.takeOwedNanos();
        b.motor("extra").getCurrentPosition();
        assertEquals(2500000L, cost.takeOwedNanos());
        assertEquals(HubCallCost.MIN_LOOP_NANOS, cost.takeLoopNanos());
        cost.setCost(HubCallCost.Link.RS485, 1000, 1000, 1000);
        b.motor("extra").getCurrentPosition();
        assertEquals(1000000L, cost.takeOwedNanos());
    }

    @Test
    public void eachThreadOwesOnlyItsOwnCalls() throws Exception {
        final PhysicsBench b = new PhysicsBench();
        cost.takeOwedNanos();
        Thread other = new Thread(new Runnable() {
            @Override
            public void run() {
                b.motor("spare").getCurrentPosition();
            }
        });
        other.start();
        other.join();
        assertEquals(0, cost.owedNanos());
        SimHub hub = b.hardware.hub("Control Hub");
        assertTrue(cost.costNanos(hub, "read") > 0);
        assertTrue(cost.totalNanos() > 0);
    }
}
