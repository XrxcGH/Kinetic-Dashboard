// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.fakes.DriveLink;
import com.kinetic.sim.fakes.PathFollower;
import com.kinetic.sim.fakes.rr1.MecanumDrive;
import com.kinetic.sim.fakes.rr1.PinpointLocalizer;
import com.kinetic.sim.physics.DrivePlant;

import org.junit.After;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The D12 team-follower paths on the simulated drive (item 10 S45), through {@link DriveHarness} as DriveLoopSimTest
 * runs the Pedro 2.x tests: testRebuild builds a synthetic follower or drive, the simulator's DriveRig binds its link to
 * the rig's drive (no hand-made link here), and VALIDATE follows each D12 shape through it: Pedro Pathing 3 (the
 * {@code PathFollower} stand-in) Line, Curve, Interpolation, and Hold; Pedro Pathing 2.x ({@code fakes/pedro2}) Circle
 * and Triangle; Road Runner 1.0 (the rr1 team drive) the RR spline; and FEEDBACK runs the rr1 drive out 64 in and
 * back, writing its six gains live.
 */
public class DriveFollowerPathsTest {
    static final String PEDRO3 = "new " + PathFollower.class.getName();
    static final String PEDRO3_PROJECT = com.kinetic.sim.fakes.pedro3.Constants.class.getName() + "#createFollower";
    static final String PEDRO2 = com.kinetic.sim.fakes.pedro2.Constants.class.getName() + "#createFollower";
    static final String RR1 = "new " + MecanumDrive.class.getName();
    static final String WHEEL = PinpointLocalizer.class.getName() + ".PARAMS.parYTicks";

    @After
    public void unlink() {
        DriveLink.io = null;
        com.kinetic.sim.fakes.pedro2.Follower.link = null;
        MecanumDrive.PARAMS = new MecanumDrive.Params();
        PinpointLocalizer.PARAMS = new PinpointLocalizer.Params();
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

    /** A harness with {@code factory} rebuilt; the rig binds the fakes' links itself. */
    static DriveHarness rebuilt(String factory) throws Exception {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 1);
        Map<String, Object> r = map(h.rig.handle("testRebuild", Json.obj("t", "testRebuild", "factory", factory)));
        assertEquals(r.toString(), Boolean.TRUE, r.get("ok"));
        return h;
    }

    static Map<String, Object> lastLeg(DriveHarness.Run r) {
        List<Object> legs = list(r.values().get("legs"));
        return map(legs.get(legs.size() - 1));
    }

    static void assertEndsNear(String what, Map<String, Object> leg, double in, double deg) {
        assertEquals(what + " " + leg, 0, num(leg.get("endErrorXIn")), in);
        assertEquals(what + " " + leg, 0, num(leg.get("endErrorYIn")), in);
        assertEquals(what + " " + leg, 0, num(leg.get("endErrorHeadingDeg")), deg);
    }

    @Test
    public void testRebuildBindsTheFakeLinksToTheRigsDrive() throws Exception {
        DriveHarness h = rebuilt(PEDRO2);
        assertNotNull(DriveLink.io);
        assertNotNull(com.kinetic.sim.fakes.pedro2.Follower.link);
        double[] p = new double[3], q = new double[3];
        assertTrue(DriveLink.io.pose(p));
        h.rig.io.pose(q);
        assertEquals(q[0], p[0], 0);
        assertEquals(h.plant().time(), DriveLink.io.nanoTime() / 1e9, 1e-6);
        assertEquals("simulated drive link", String.valueOf(DriveLink.io));
    }

    @Test
    public void pedro3FollowsLineCurveAndInterpolation() throws Exception {
        for (String run : new String[]{"Line", "Curve", "Interpolation"}) {
            DriveHarness h = rebuilt(PEDRO3);
            double[] p0 = new double[3], p1 = new double[3];
            h.plant().pose(p0);
            DriveHarness.Run r = h.run("VALIDATE", Json.obj("follower", "pedro3", "run", run, "distanceIn", 24.0), 40);
            assertTrue(r.toString(), r.ok());
            assertEquals(run, 2, list(r.values().get("legs")).size());
            for (Object o : list(r.values().get("legs"))) {
                Map<String, Object> leg = map(o);
                assertEndsNear(run, leg, 1.5, 6);
                assertTrue(run + " " + leg, num(leg.get("peakCrossIn")) < 4);
            }
            assertEquals("PathFollower", r.values().get("followerClass"));
            int p = r.col("p0");
            assertTrue(Double.isNaN(r.rows.get(r.rows.size() / 2)[p])); // the follower drove, not Kinetic
            h.plant().pose(p1);
            assertEquals(run, p0[0], p1[0], 2);
            assertEquals(0, h.plant().power(0), 0);
        }
    }

    @Test
    public void pedro3HoldRecoversFromAPush() throws Exception {
        DriveHarness h = rebuilt(PEDRO3);
        h.start("VALIDATE", Json.obj("follower", "pedro3", "run", "Hold", "holdS", 4.0));
        DrivePlant p = h.plant();
        double t0 = p.time();
        while (h.runner().running() && p.time() - t0 < 10) {
            double s = p.time() - t0;
            h.runner().heartbeat(true);
            if (s >= 0.5 && s < 0.7) p.setHand(0, 15, 0); // the student pushes it about 3 in left
            else p.releaseHand();
            p.advance(h.dt);
            h.runner().step();
        }
        DriveHarness.Run r = h.collect("VALIDATE", null);
        assertTrue(r.toString(), r.ok());
        List<Object> d = list(r.values().get("disturbances"));
        assertTrue(r.toString(), d.size() >= 1);
        assertEquals(d.toString(), 3, num(map(d.get(0)).get("peakIn")), 1);
        assertEquals(d.toString(), Boolean.TRUE, map(d.get(0)).get("settled"));
    }

    @Test
    public void thePedro3ProjectsFollowerHasNoPathMembersAndSaysSoInOneLine() throws Exception {
        DriveHarness h = rebuilt(PEDRO3_PROJECT); // testRebuild reaches the pedro3 project
        DriveHarness.Run r = h.run("VALIDATE", Json.obj("follower", "pedro3", "run", "Line"), 5);
        assertTrue(r.toString(), !r.ok());
        String m = r.message();
        assertTrue(r.toString(), m.contains("Follower has no public update()."));
        assertTrue(m, !m.contains("\n"));
    }

    @Test
    public void pedro2FollowsTheCircleAndTheTriangle() throws Exception {
        com.kinetic.sim.fakes.pedro2.FilteredPIDFCoefficients drive =
                com.kinetic.sim.fakes.pedro2.Constants.followerConstants.coefficientsDrivePIDF;
        double f = drive.F;
        try {
            drive.F = 0.2; // the drive F a team tunes first: the fake stalls short of the Triangle's turning corners below it
            pedro2Shapes();
        } finally {
            drive.F = f;
        }
    }

    void pedro2Shapes() throws Exception {
        for (String run : new String[]{"Circle", "Triangle"}) {
            DriveHarness h = rebuilt(PEDRO2);
            DriveHarness.Run r = h.run("VALIDATE", Json.obj("follower", "pedro2", "run", run), 60);
            assertTrue(r.toString(), r.ok());
            assertEquals(run, "Circle".equals(run) ? 4 : 3, list(r.values().get("legs")).size());
            assertEndsNear(run, lastLeg(r), 2, 10);
            assertEquals("Follower", r.values().get("followerClass"));
        }
    }

    @Test
    public void roadRunnerFeedbackRunsOutAndBackAndWritesTheGains() throws Exception {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 1);
        // RR refuses FEEDBACK while the Pinpoint wheel positions are at their defaults
        assertEquals(Boolean.TRUE, map(h.rig.handle("testRebuild", Json.obj("t", "testRebuild", "factory", RR1))).get("ok"));
        try {
            h.start("FEEDBACK", Json.obj("follower", "rr1"));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("wheel positions are still at their defaults"));
        }
        Map<String, Object> a = map(h.rig.handle("testApply", Json.obj("t", "testApply", "target",
                Json.obj("id", "parYTicks", "path", WHEEL, "kind", "nestedField"), "value", 1500.0)));
        assertEquals(a.toString(), null, a.get("error"));
        double[] p0 = new double[3], mid = new double[3], p1 = new double[3];
        h.plant().pose(p0);
        h.start("FEEDBACK", Json.obj("follower", "rr1", "passes", 2.0, "gains", Json.obj("axialGain", 4.0,
                "lateralGain", 4.0, "headingGain", 4.0, "axialVelGain", 0.1, "lateralVelGain", 0.1,
                "headingVelGain", 0.1)));
        double t0 = h.plant().time(), far = 0;
        while (h.runner().running() && h.plant().time() - t0 < 30) {
            h.loop(h.dt);
            h.plant().pose(mid);
            far = Math.max(far, Math.hypot(mid[0] - p0[0], mid[1] - p0[1]));
        }
        DriveHarness.Run r = h.collect("FEEDBACK", null);
        assertTrue(r.toString(), r.ok());
        assertEquals(64, far, 3); // out 64 in
        h.plant().pose(p1);
        assertEquals(p0[0], p1[0], 2); // and back
        List<Object> passes = list(r.values().get("passes"));
        assertEquals(2, passes.size());
        for (Object o : passes) assertTrue(o.toString(), num(map(o).get("peakCrossIn")) < 2);
        Map<String, Object> gains = map(r.values().get("gains"));
        assertEquals(6, gains.size());
        assertEquals(4.0, num(gains.get("axialGain")), 0);
        assertEquals(4.0, MecanumDrive.PARAMS.axialGain, 0); // applied live on the drive's PARAMS
        assertEquals(0, num(map(r.values().get("gainsBefore")).get("axialGain")), 0);
        assertEquals(MecanumDrive.class.getName() + ".PARAMS.axialGain", map(r.values().get("gainTargets")).get("axialGain"));
    }

    @Test
    public void roadRunnerFollowsTheSpline() throws Exception {
        MecanumDrive.PARAMS.axialGain = 4;
        MecanumDrive.PARAMS.lateralGain = 4;
        MecanumDrive.PARAMS.headingGain = 4;
        DriveHarness h = rebuilt(RR1);
        double[] p0 = new double[3], p1 = new double[3];
        h.plant().pose(p0);
        DriveHarness.Run r = h.run("VALIDATE", Json.obj("follower", "rr1", "run", "RR spline"), 30);
        assertTrue(r.toString(), r.ok());
        assertEndsNear("RR spline", lastLeg(r), 2.5, 8);
        h.plant().pose(p1);
        double c = Math.cos(p0[2]), s = Math.sin(p0[2]), dx = p1[0] - p0[0], dy = p1[1] - p0[1];
        assertEquals(60, -dx * s + dy * c, 3); // 60 in to the left of the start
    }
}
