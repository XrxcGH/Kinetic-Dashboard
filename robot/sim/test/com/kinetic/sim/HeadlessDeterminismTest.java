// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.FlywheelLoad;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * {@code --headless} and {@code --speed} (plan item 10 S20, MECHANISM-TOOLS-SPEC §5.2): with sim-time timers the same
 * --seed gives the same output, step for step (an autonomous route with its timed legs, shots, sensor noise, and the
 * reported loop time), and another seed gives different output; {@code --speed max} skips the pacing sleep. The same holds
 * with {@code --physics-flywheel}, whose wheel dips when the route feeds and whose game pieces leave at an exit speed.
 */
public class HeadlessDeterminismTest {
    static final int TICKS = 600; // 12 s of the 30 s autonomous period

    /** A demo robot set up the way {@code KineticSim.main} and {@code run} set it up, with --headless and --seed. */
    static KineticSim headless(long seed, boolean physicsFlywheel) {
        KineticSim s = new KineticSim();
        s.applySeed(seed);
        s.simClock = true;
        s.speed = KineticSim.SPEED_MAX;
        if (physicsFlywheel) s.physicsFlywheel = new KineticSim.PhysicsFlywheel(null, null);
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        if (s.physicsFlywheel != null) s.physicsFlywheel.addDevices(s.motors, s.servos);
        Kinetic.setFieldFrame("pedro");
        Kinetic.tunables(DemoConstants.class);
        KineticSim.route();
        KineticSim.alliance();
        KineticSim.declareControls();
        s.setUpRoleTopics();
        if (s.physicsFlywheel != null) s.physicsFlywheel.setUpTopics();
        s.simHubs.readToggles();
        KineticSim.loopDelayMs();
        return s;
    }

    /** Runs the demo's autonomous route through the main loop's pass and records what the robot did each step. */
    static List<String> trace(KineticSim s) {
        List<String> out = new ArrayList<String>();
        KineticSim.SimOpModeControl ops = s.new SimOpModeControl();
        ops.init(KineticSim.ROUTE_AUTO);
        s.loopOnce(0);
        ops.start();
        for (int tick = 1; tick < TICKS; tick++) {
            s.loopOnce(tick);
            out.add(tick + " " + s.t() + " " + s.poseX + " " + s.poseY + " " + s.heading + " " + s.flywheelTps + " "
                    + s.targetTps + " " + s.shots + " " + s.battery + " " + s.llTx + " " + s.llTy + " " + s.loopMs + " "
                    + s.motors.get(Hardware.FLYWHEEL)[0]);
        }
        ops.stop();
        s.loopOnce(TICKS);
        return out;
    }

    @Test
    public void theSameSeedGivesTheSameOutput() {
        List<String> a = trace(headless(7, false));
        List<String> b = trace(headless(7, false));
        assertEquals(TICKS - 1, a.size());
        assertEquals(a, b);
    }

    @Test
    public void anotherSeedGivesOtherOutput() {
        assertNotEquals(trace(headless(7, false)), trace(headless(8, false)));
    }

    @Test
    public void timersReadSimulatedTime() {
        KineticSim s = headless(1, false);
        for (int tick = 0; tick < 50; tick++) s.loopOnce(tick);
        assertEquals(50 * KineticSim.DT, s.t(), 1e-9);
        assertEquals(Math.round(50 * KineticSim.DT * 1000), s.clockMs());
        // the reported loop time leaves out the laptop's time: DT give or take 1 ms
        assertTrue(String.valueOf(s.loopMs), s.loopMs >= KineticSim.DT_MS - 1 && s.loopMs <= KineticSim.DT_MS + 1);
        KineticSim wall = new KineticSim();
        assertFalse(wall.simClock);
        assertTrue(wall.paced());
    }

    @Test
    public void speedMaxSkipsThePacingSleep() {
        assertEquals(KineticSim.SPEED_MAX, KineticSim.parseSpeed("max"), 0);
        assertEquals(KineticSim.SPEED_MAX, KineticSim.parseSpeed(" MAX "), 0);
        assertEquals(0, KineticSim.frameNanos(KineticSim.SPEED_MAX));
        assertEquals(KineticSim.DT_NS, KineticSim.frameNanos(1));
        assertEquals(KineticSim.DT_NS / 2, KineticSim.frameNanos(2));
        assertEquals(2.5, KineticSim.parseSpeed("2.5"), 0);
        assertEquals(0.1, KineticSim.parseSpeed("0.1"), 0);
        assertNull(KineticSim.parseSpeed("0"));
        assertNull(KineticSim.parseSpeed("101"));
        assertNull(KineticSim.parseSpeed("fast"));
        assertNull(KineticSim.parseSpeed("NaN"));
        assertNull(KineticSim.parseSpeed(null));
        assertEquals("2", KineticSim.speedText(2));
        assertEquals("0.5", KineticSim.speedText(0.5));
        KineticSim s = new KineticSim();
        s.speed = KineticSim.SPEED_MAX;
        assertFalse(s.paced());
    }

    @Test
    public void thePhysicsFlywheelIsRepeatableAndDipsWhenTheRouteFeeds() {
        KineticSim a = headless(3, true), b = headless(3, true);
        List<String> ta = trace(a), tb = trace(b);
        assertEquals(ta, tb);
        assertTrue("the route shot: " + a.shots, a.shots > 0);
        FlywheelLoad load = a.physicsFlywheel.plant.load();
        assertEquals(a.shots, load.fed());
        assertEquals(load.fed(), load.launched());
        FlywheelLoad.Shot s = load.last();
        assertTrue(String.valueOf(s), s.exitSpeedMps > 0 && s.dropFraction() > 0.05);
        // the hood follows the range, and the shots met the shot table's speed with it: hits
        assertTrue("hits " + a.physicsFlywheel.hits + " of " + a.shots, a.physicsFlywheel.hits > 0);
        assertEquals(a.physicsFlywheel.hits, b.physicsFlywheel.hits);
    }

    @Test
    public void theHitModelNeedsTheTableSpeedAndTheHood() {
        KineticSim.PhysicsFlywheel pf = new KineticSim.PhysicsFlywheel(null, null);
        double range = 36;
        double want = KineticSim.shotTable(range);
        FlywheelLoad load = new FlywheelLoad();
        double hood = KineticSim.PhysicsFlywheel.hoodTable(range);
        FlywheelLoad.Shot right = load.exchange(pf.plant.inertia(), want / pf.ticksPerRad);
        FlywheelLoad.Shot slow = load.exchange(pf.plant.inertia(), 0.8 * want / pf.ticksPerRad);
        assertTrue(pf.hit(right, range, hood));
        assertFalse(pf.hit(slow, range, hood));
        assertFalse(pf.hit(right, range, hood + 0.2));
        // the hood table spans the shot table's rows
        assertEquals(KineticSim.PhysicsFlywheel.HOOD_NEAR, KineticSim.PhysicsFlywheel.hoodTable(0), 0);
        assertEquals(KineticSim.PhysicsFlywheel.HOOD_FAR, KineticSim.PhysicsFlywheel.hoodTable(48), 1e-12);
    }
}
