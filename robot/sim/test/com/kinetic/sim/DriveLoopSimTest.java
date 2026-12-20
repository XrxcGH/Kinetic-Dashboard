// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.fakes.pedro2.Constants;
import com.kinetic.sim.fakes.pedro2.Follower;
import com.kinetic.sim.physics.DrivePlant;

import org.junit.After;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * The Phase 2 Pedro 2.x drive tests on the simulated drive (item 10 S43): PREDICTIVE_BRAKE through the real runner, and
 * PIDF_LOOP and CENTRIPETAL through a synthetic Pedro 2.x-shaped follower ({@code fakes/pedro2}) that testRebuild
 * builds from its team-style constants and that drives the rig's drive IO.
 */
public class DriveLoopSimTest {
    static final String FACTORY = Constants.class.getName() + "#createFollower";
    static final double CENTRIPETAL = Constants.followerConstants.centripetalScaling;

    @After
    public void unlink() {
        Follower.link = null;
        Constants.followerConstants.centripetalScaling = CENTRIPETAL;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    static double num(Object o) {
        return ((Number) o).doubleValue();
    }

    /** A harness whose rig has the fake Pedro 2.x follower rebuilt and linked to its drive. */
    static DriveHarness withFollower() throws Exception {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 1);
        final SimDriveIO io = h.rig.io;
        Follower.link = new Follower.Link() {
            @Override
            public boolean pose(double[] out) {
                return io.pose(out);
            }

            @Override
            public boolean robotVelocity(double[] out) {
                return io.robotVelocity(out);
            }

            @Override
            public void setPowers(double[] powers) {
                io.setPowers(powers);
            }
        };
        Map<String, Object> r = map(h.rig.handle("testRebuild", Json.obj("t", "testRebuild", "factory", FACTORY)));
        assertEquals(r.toString(), Boolean.TRUE, r.get("ok"));
        return h;
    }

    @Test
    public void predictiveBrakeGivesABrakingCurveThatGrowsWithSpeed() throws Exception {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 1);
        DriveHarness.Run r = h.run("PREDICTIVE_BRAKE", Json.obj(), 120);
        assertTrue(r.toString(), r.ok());
        List<Object> trials = list(r.values().get("trials"));
        assertEquals(12, trials.size());
        double[] v = new double[trials.size()], d = new double[trials.size()];
        for (int i = 0; i < v.length; i++) {
            Map<String, Object> t = map(trials.get(i));
            assertEquals(t.toString(), "stopped", t.get("endReason"));
            v[i] = num(t.get("speed"));
            d[i] = num(t.get("brakeIn"));
            assertTrue(t.toString(), v[i] > 0 && d[i] > 0);
        }
        double[] ab = DriveHarness.brakeFit(v, d);
        assertTrue(ab[0] + " " + ab[1], ab[0] * 40 + ab[1] * 1600 > ab[0] * 10 + ab[1] * 100);
        assertTrue("the full-power trials brake farther than the slowest", d[0] > d[11]);
        assertEquals(1, h.rig.io.restoreCount());
    }

    @Test
    public void pidfDriveLoopRunsTheTeamFollowerOutAndBack() throws Exception {
        DriveHarness h = withFollower();
        DriveHarness.Run r = h.run("PIDF_LOOP", Json.obj("loop", "drive", "passes", 2.0), 40);
        assertTrue(r.toString(), r.ok());
        List<Object> passes = list(r.values().get("passes"));
        assertEquals(2, passes.size());
        for (Object o : passes) {
            Map<String, Object> m = map(o);
            assertEquals(m.toString(), 0, num(m.get("endOffsetIn")), 2);
            assertTrue(m.toString(), num(m.get("overshootIn")) >= 0);
        }
        assertEquals("Follower", r.values().get("follower"));
        int p0 = r.col("p0");
        assertTrue(Double.isNaN(r.rows.get(r.rows.size() / 2)[p0])); // the follower drove, not Kinetic
        assertEquals(0, h.plant().power(0), 0);
    }

    @Test
    public void translationalHoldRecoversFromAPush() throws Exception {
        DriveHarness h = withFollower();
        h.start("PIDF_LOOP", Json.obj("limits", Json.obj("timeoutS", 4.0)));
        DrivePlant p = h.plant();
        double t0 = p.time();
        while (h.runner().running()) {
            double s = p.time() - t0;
            h.runner().heartbeat(true);
            if (s >= 0.5 && s < 0.7) p.setHand(0, 15, 0); // the student pushes it about 3 in left
            else p.releaseHand();
            p.advance(h.dt);
            h.runner().step();
            if (s > 10) break;
        }
        DriveHarness.Run r = h.collect("PIDF_LOOP", null);
        assertTrue(r.toString(), r.ok());
        List<Object> d = list(r.values().get("disturbances"));
        assertTrue(r.toString(), d.size() >= 1);
        Map<String, Object> first = map(d.get(0));
        assertEquals(first.toString(), 3, num(first.get("peakIn")), 1);
        assertEquals(first.toString(), Boolean.TRUE, first.get("settled"));
    }

    @Test
    public void centripetalScalingMovesTheRobotTowardTheInside() throws Exception {
        double[] means = new double[2];
        double[] scalings = {0, 0.002};
        for (int i = 0; i < 2; i++) {
            Constants.followerConstants.centripetalScaling = scalings[i];
            DriveHarness h = withFollower();
            DriveHarness.Run r = h.run("CENTRIPETAL", Json.obj("passes", 2.0), 40);
            assertTrue(r.toString(), r.ok());
            List<Object> passes = list(r.values().get("passes"));
            assertEquals(2, passes.size());
            means[i] = num(map(passes.get(0)).get("meanInsideIn"));
            assertEquals("tangent", r.values().get("heading"));
        }
        assertTrue(means[0] + " vs " + means[1], means[1] > means[0]);
    }
}
