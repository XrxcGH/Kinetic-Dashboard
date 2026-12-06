package com.kinetic.tuning;

import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeDriveIO;
import com.kinetic.tuning.fakes.FakeFactories;
import com.kinetic.tuning.fakes.FakeFollower;
import com.kinetic.tuning.fakes.rr1.MecanumDrive;
import com.kinetic.tuning.fakes.rr1.PinpointLocalizer;
import com.kinetic.tuning.fakes.rr1.TankDrive;

import org.junit.After;
import org.junit.Assume;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The D12 team-follower paths (DRIVE-TUNING-SPEC §3.7, item 10 S45): {@link FollowerBridge.TeamPaths} builds every
 * path once against synthetic followers shaped like Pedro Pathing 3 ({@code fakes/pedro3}), Pedro Pathing 2.x
 * ({@code fakes/pedro2}), and Road Runner 1.0 ({@code fakes/rr1}), or fails with one plain sentence and never throws;
 * VALIDATE runs each shape and FEEDBACK runs Road Runner's lineToX(64) and back with live gains; and one follower loop
 * allocates nothing.
 */
public class FollowerBridgePathsTest {
    static final double DT = 0.01;
    static final String PEDRO3 = com.kinetic.tuning.fakes.pedro3.Constants.class.getName() + "#createFollower";
    static final String PEDRO2 = com.kinetic.tuning.fakes.pedro2.Constants.class.getName() + "#createFollower";
    static final String RR_MECANUM = "new " + MecanumDrive.class.getName();
    static final String RR_TANK = "new " + TankDrive.class.getName();

    @After
    public void resetStatics() {
        MecanumDrive.PARAMS = new MecanumDrive.Params();
        TankDrive.PARAMS = new TankDrive.Params();
        PinpointLocalizer.PARAMS = new PinpointLocalizer.Params();
    }

    static DriveTests.Proc start(DriveTests dt, String kind, Map<String, Object> p) throws Exception {
        DriveTests.Proc proc = (DriveTests.Proc) dt.create(kind);
        proc.start(p, dt.io().nanoTime());
        return proc;
    }

    static int run(DriveTests.Proc p, FakeDriveIO io, double maxS) {
        int steps = (int) Math.ceil(maxS / DT);
        for (int i = 0; i < steps; i++) {
            int r = p.step(io.nanoTime());
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return TestProcedure.RUNNING;
    }

    static DriveTests rebuilt(FakeDriveIO io, String factory) {
        DriveTests dt = new DriveTests(io);
        Map<String, Object> r = dt.rebuild(factory, io);
        assertEquals(r.toString(), Boolean.TRUE, r.get("ok"));
        return dt;
    }

    static void assertEnded(FakeDriveIO io) {
        assertEquals(0, io.maxAbsPower(), 1e-12);
        assertEquals(1, io.prepareCalls);
        assertEquals(1, io.restoreCalls);
        assertEquals(0, io.nonFiniteSent);
    }

    /** One plain sentence: not empty, one line, ends with a period, and names no exception class. */
    static void assertOneLine(String s) {
        assertNotNull(s);
        assertTrue(s, s.length() > 10);
        assertFalse(s, s.contains("\n"));
        assertTrue(s, s.endsWith("."));
        assertFalse(s, s.contains("Exception"));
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

    static Map<String, Object> lastLeg(Map<String, Object> result) {
        List<Object> legs = list(result.get("legs"));
        return map(legs.get(legs.size() - 1));
    }

    // ------------------------------------------------------------------------------------------------ geometry

    @Test
    public void theRunsEachLibraryTakesAndTheirShapes() {
        assertEquals(4, FollowerBridge.runsFor(FollowerBridge.PEDRO3).length);
        assertEquals(4, FollowerBridge.runsFor(FollowerBridge.PEDRO2).length);
        assertEquals(2, FollowerBridge.runsFor(FollowerBridge.RR1).length);
        String[] err = new String[1];
        assertNull(FollowerBridge.legs(FollowerBridge.PEDRO3, "Circle", 10, err));
        assertOneLine(err[0]);
        assertTrue(err[0], err[0].contains("Line, Curve, Interpolation, or Hold"));
        assertNull(FollowerBridge.legs(FollowerBridge.RR1, "Curve", 10, err));
        assertTrue(err[0], err[0].contains("Line or RR spline"));
        assertNull(FollowerBridge.legs(FollowerBridge.PEDRO2, "Line", -1, err));
        assertOneLine(err[0]);
        assertNull(FollowerBridge.legs(FollowerBridge.PEDRO2, null, 10, err));
        assertEquals("Name a run for the team's Pedro Pathing 2.x follower: use Line, Hold, Circle, or Triangle.", err[0]);
        assertNull(FollowerBridge.legs("kinetic", "Line", 10, err));
        assertEquals("\"kinetic\" is not a follower Kinetic can run: use pedro3, pedro2, or rr1.", err[0]);

        // the circle: four quarters end to end on radius 10 around (10, 0), facing the center, one full turn
        FollowerBridge.Leg[] c = FollowerBridge.legs(FollowerBridge.PEDRO2, "Circle", 10, err);
        assertEquals(4, c.length);
        for (int k = 0; k < 4; k++) {
            assertEquals(10, Math.hypot(c[k].endX() - 10, c[k].endY()), 1e-9);
            if (k > 0) {
                assertEquals(c[k - 1].endX(), c[k].xs[0], 1e-9);
                assertEquals(c[k - 1].endY(), c[k].ys[0], 1e-9);
            }
            // facing the center: the heading points from the end toward (10, 0)
            double toCenter = Math.atan2(-c[k].endY(), 10 - c[k].endX());
            assertEquals(0, DriveTests.wrap(c[k].endHeading - toCenter), 1e-9);
        }
        assertEquals(0, c[3].endX(), 1e-9);
        assertEquals(2 * Math.PI, c[3].endHeading, 1e-9);

        // the triangle: three straight legs back to the start
        FollowerBridge.Leg[] tri = FollowerBridge.legs(FollowerBridge.PEDRO2, "Triangle", 24, err);
        assertEquals(3, tri.length);
        assertEquals(-24, tri[0].endY(), 1e-9);
        assertEquals(Math.PI / 2, tri[0].endHeading, 1e-9);
        assertEquals(0, tri[2].endX(), 1e-9);
        assertEquals(0, tri[2].endHeading, 1e-9);

        // the curve: tangent out (ends facing left), reversed back (ends facing forward again)
        FollowerBridge.Leg[] curve = FollowerBridge.legs(FollowerBridge.PEDRO3, "Curve", 24, err);
        assertEquals(Math.PI / 2, curve[0].endHeading, 1e-9);
        assertEquals(0, DriveTests.wrap(curve[1].endHeading), 1e-9);
        FollowerBridge.Leg[] interp = FollowerBridge.legs(FollowerBridge.PEDRO3, "Interpolation", 24, err);
        assertEquals(Math.PI, interp[0].endHeading, 1e-9);
        assertEquals(0, interp[1].endHeading, 1e-9);

        // the RR spline: (0, 0, 0) to (30, 30) at π/2 to (0, 60) at π
        FollowerBridge.Leg[] spline = FollowerBridge.legs(FollowerBridge.RR1, "RR spline", 30, err);
        assertEquals(1, spline.length);
        assertEquals(0, spline[0].endX(), 1e-9);
        assertEquals(60, spline[0].endY(), 1e-9);
        assertEquals(Math.PI, spline[0].endHeading, 1e-9);

        // cross-track: left of the direction of travel is positive
        FollowerBridge.Leg line = FollowerBridge.legs(FollowerBridge.PEDRO3, "Line", 48, err)[0];
        assertEquals(2, line.cross(20, 2), 1e-9);
        assertEquals(-3, line.cross(30, -3), 1e-9);
        assertEquals(1.5, line.past(49.5, 0), 1e-9);
    }

    // ------------------------------------------------------------------------------------------------ Pedro Pathing 3

    @Test
    public void pedro3RunsLineCurveAndInterpolation() throws Exception {
        for (String run : new String[]{"Line", "Curve", "Interpolation"}) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests dt = rebuilt(io, PEDRO3);
            DriveTests.Proc p = start(dt, "VALIDATE", Json.obj("follower", "pedro3", "run", run, "distanceIn", 24.0));
            assertEquals(run + " " + p.result(), TestProcedure.DONE, run(p, io, 40));
            Map<String, Object> r = p.result();
            assertEquals(run, 2, list(r.get("legs")).size());
            for (Object o : list(r.get("legs"))) {
                Map<String, Object> leg = map(o);
                assertEquals(run + " " + leg, 0, num(leg.get("endErrorXIn")), 1);
                assertEquals(run + " " + leg, 0, num(leg.get("endErrorYIn")), 1);
                assertEquals(run + " " + leg, 0, num(leg.get("endErrorHeadingDeg")), 4);
                assertTrue(run + " " + leg, num(leg.get("peakCrossIn")) < 3);
                assertTrue(run + " " + leg, num(leg.get("moveS")) > 0.3);
            }
            assertEquals("pedro3", r.get("follower"));
            assertEquals("Follower", r.get("followerClass"));
            assertTrue(com.kinetic.tuning.fakes.pedro3.Constants.last.stops >= 1);
            int p0 = 0;
            for (String c : p.columns()) if (c.equals("p0")) p0 = 1;
            assertEquals("the power columns are there (NaN while the follower drives)", 1, p0);
            assertEnded(io);
        }
    }

    @Test
    public void pedro3HoldRecoversFromAPush() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = rebuilt(io, PEDRO3);
        DriveTests.Proc p = start(dt, "VALIDATE", Json.obj("follower", "pedro3", "run", "Hold", "holdS", 3.0));
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < 600 && r == TestProcedure.RUNNING; i++) {
            double s = i * DT;
            io.hand = s >= 0.5 && s < 0.8 ? new double[]{0, 10, 0} : null; // about 3 in to the left
            r = p.step(io.nanoTime());
            io.step(DT);
        }
        assertEquals(String.valueOf(p.result()), TestProcedure.DONE, r);
        List<Object> d = list(p.result().get("disturbances"));
        assertEquals(p.result().toString(), 1, d.size());
        assertEquals(3, num(map(d.get(0)).get("peakIn")), 0.6);
        assertEquals(Boolean.TRUE, map(d.get(0)).get("settled"));
        assertEquals(1, com.kinetic.tuning.fakes.pedro3.Constants.last.holds);
        assertEnded(io);
    }

    // ------------------------------------------------------------------------------------------------ Pedro Pathing 2.x

    @Test
    public void pedro2RunsLineHoldCircleAndTriangle() throws Exception {
        for (String run : new String[]{"Line", "Circle", "Triangle", "Hold"}) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests dt = rebuilt(io, PEDRO2);
            Map<String, Object> params = Json.obj("follower", "pedro2", "run", run, "holdS", 1.0);
            if ("Line".equals(run)) params.put("distanceIn", 24.0);
            DriveTests.Proc p = start(dt, "VALIDATE", params);
            assertEquals(run + " " + p.result(), TestProcedure.DONE, run(p, io, 60));
            Map<String, Object> r = p.result();
            int legs = "Circle".equals(run) ? 4 : "Triangle".equals(run) ? 3 : "Line".equals(run) ? 2 : 1;
            assertEquals(run, legs, list(r.get("legs")).size());
            if (!"Hold".equals(run)) {
                Map<String, Object> last = lastLeg(r);
                assertEquals(run + " " + last, 0, num(last.get("endErrorXIn")), 1.5);
                assertEquals(run + " " + last, 0, num(last.get("endErrorYIn")), 1.5);
                assertEquals(run + " " + last, 0, num(last.get("endErrorHeadingDeg")), 8);
            } else {
                assertNotNull(r.get("disturbances"));
            }
            assertTrue(com.kinetic.tuning.fakes.pedro2.Constants.last.breaks >= 1);
            assertEnded(io);
        }
    }

    // ------------------------------------------------------------------------------------------------ Road Runner 1.0

    @Test
    public void roadRunnerRunsLineAndTheSpline() throws Exception {
        MecanumDrive.PARAMS.axialGain = 2;
        MecanumDrive.PARAMS.lateralGain = 2;
        MecanumDrive.PARAMS.headingGain = 3;
        for (String run : new String[]{"Line", "RR spline"}) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests dt = rebuilt(io, RR_MECANUM);
            Map<String, Object> params = Json.obj("follower", "rr1", "run", run);
            if ("Line".equals(run)) params.put("distanceIn", 30.0);
            DriveTests.Proc p = start(dt, "VALIDATE", params);
            assertEquals(run + " " + p.result(), TestProcedure.DONE, run(p, io, 40));
            Map<String, Object> last = lastLeg(p.result());
            assertEquals(run + " " + last, 0, num(last.get("endErrorXIn")), 1.5);
            assertEquals(run + " " + last, 0, num(last.get("endErrorYIn")), 1.5);
            assertEquals(run + " " + last, 0, num(last.get("endErrorHeadingDeg")), 5);
            if ("RR spline".equals(run)) {
                assertEquals(60, io.pose[1], 1.5);
                assertEquals(Math.PI, Math.abs(DriveTests.wrap(io.pose[2])), 0.1);
            }
            assertEnded(io);
        }
    }

    @Test
    public void roadRunnerFeedbackRunsOutAndBackAndWritesTheSixGains() throws Exception {
        PinpointLocalizer.PARAMS.parYTicks = 1200;
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = rebuilt(io, RR_MECANUM);
        MecanumDrive.last.pose = new com.kinetic.tuning.fakes.rr1.Pose2d(5, 5, 1); // a stale pose: reset to zero
        DriveTests.Proc p = start(dt, "FEEDBACK", Json.obj("follower", "rr1", "passes", 2.0, "distanceIn", 40.0,
                "gains", Json.obj("axialGain", 2.0, "lateralGain", 2.5, "headingGain", 3.0, "axialVelGain", 0.1,
                        "lateralVelGain", 0.1, "headingVelGain", 0.05)));
        assertEquals(String.valueOf(p.result()), TestProcedure.DONE, run(p, io, 30));
        Map<String, Object> r = p.result();
        List<Object> passes = list(r.get("passes"));
        assertEquals(2, passes.size());
        assertEquals("out", map(passes.get(0)).get("direction"));
        assertEquals("back", map(passes.get(1)).get("direction"));
        for (Object o : passes) {
            Map<String, Object> m = map(o);
            assertTrue(m.toString(), num(m.get("peakCrossIn")) < 1);
            assertTrue(m.toString(), num(m.get("peakHeadingDeg")) < 3);
            assertEquals(m.toString(), 0, num(m.get("endErrorXIn")), 1.5);
        }
        assertEquals(0, io.pose[0], 1.5);
        assertEquals("mecanum", r.get("drive"));
        assertEquals("immediate", r.get("applies"));
        assertEquals(Boolean.TRUE, r.get("poseReset"));
        Map<String, Object> gains = map(r.get("gains"));
        assertEquals(6, gains.size());
        assertEquals(2.5, num(gains.get("lateralGain")), 0);
        assertEquals(2.5, MecanumDrive.PARAMS.lateralGain, 0); // applied live
        assertEquals(0, num(map(r.get("gainsBefore")).get("lateralGain")), 0);
        assertEquals(MecanumDrive.class.getName() + ".PARAMS.headingVelGain", map(r.get("gainTargets")).get("headingVelGain"));
        assertEnded(io);
        // the path objects: one per leg at the start, then one more per pass after the first two (actions run once)
        assertTrue(MecanumDrive.last.runs > 100);
    }

    @Test
    public void roadRunnerFeedbackAppliesLiveTopicsEachLoop() throws Exception {
        PinpointLocalizer.PARAMS.perpXTicks = -800;
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = rebuilt(io, RR_MECANUM);
        DriveTests.Proc p = start(dt, "FEEDBACK", Json.obj("follower", "rr1", "passes", 1.0, "distanceIn", 24.0,
                "livePrefix", "Test/RR/"));
        assertEquals(String.valueOf(p.result()), TestProcedure.DONE, run(p, io, 20));
        assertEquals(6, map(p.result().get("gains")).size());
        assertEnded(io);
    }

    @Test
    public void roadRunnerTankFeedbackWritesTheFourGains() throws Exception {
        FakeDriveIO io = new FakeDriveIO(2);
        DriveTests dt = rebuilt(io, RR_TANK);
        DriveTests.Proc p = start(dt, "FEEDBACK", Json.obj("follower", "rr1", "passes", 2.0, "distanceIn", 30.0,
                "gains", Json.obj("ramseteZeta", 0.5, "ramseteBBar", 3.0)));
        assertEquals(String.valueOf(p.result()), TestProcedure.DONE, run(p, io, 30));
        Map<String, Object> r = p.result();
        assertEquals("tank", r.get("drive"));
        assertEquals(4, map(r.get("gains")).size());
        assertEquals(0.5, TankDrive.PARAMS.ramseteZeta, 0);
        assertEquals(0.7, num(map(r.get("gainsBefore")).get("ramseteZeta")), 0);
        assertEquals(2, list(r.get("passes")).size());
        assertEnded(io);
    }

    @Test
    public void roadRunnerFeedbackRefusals() throws Exception {
        // the wheel positions are still at their defaults (RR's own check, and Pinpoint, which RR skips)
        FakeDriveIO io = new FakeDriveIO(4);
        try {
            start(rebuilt(io, RR_MECANUM), "FEEDBACK", Json.obj("follower", "rr1"));
            fail();
        } catch (IllegalStateException e) {
            assertOneLine(e.getMessage());
            assertTrue(e.getMessage(), e.getMessage().contains("parYTicks 0, perpXTicks 0"));
        }
        assertEquals(0, io.maxAbsPower(), 0);
        PinpointLocalizer.PARAMS.parYTicks = 1000;
        String[][] bad = {{"ramseteZeta", "1.5"}, {"axialGain", "-1"}};
        for (String[] b : bad) {
            try {
                start(rebuilt(new FakeDriveIO(4), RR_MECANUM), "FEEDBACK", Json.obj("follower", "rr1", "gains",
                        Json.obj(b[0], Double.parseDouble(b[1]))));
                fail(b[0]);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().startsWith(b[0]));
            }
        }
        try {
            start(rebuilt(new FakeDriveIO(4), RR_MECANUM), "FEEDBACK", Json.obj("follower", "rr1", "gains",
                    Json.obj("ramseteZeta", 0.5)));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("mecanum drive's gains"));
        }
        try {
            start(new DriveTests(new FakeDriveIO(4)), "FEEDBACK", Json.obj("follower", "pedro3"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("Road Runner 1.0"));
        }
        try {
            start(new DriveTests(new FakeDriveIO(4)), "VALIDATE", Json.obj("follower", "someone", "run", "Line"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("kinetic, pedro3, pedro2, or rr1"));
        }
        try {
            start(rebuilt(new FakeDriveIO(4), PEDRO3), "VALIDATE", Json.obj("follower", "pedro3", "run", "Line",
                    "limits", Json.obj("powerCap", 0.5)));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("power cap below 1"));
        }
    }

    // ------------------------------------------------------------------------------------------------ missing members

    @Test
    public void aMissingClassOrMemberIsOnePlainSentenceNeverAThrow() throws Exception {
        String[] err = new String[1];
        FollowerBridge.Leg[] line = FollowerBridge.legs(FollowerBridge.PEDRO3, "Line", 24, err);
        FakeFollower plain = new FakeFollower(null);
        for (String lib : new String[]{FollowerBridge.PEDRO3, FollowerBridge.PEDRO2}) {
            err[0] = null;
            assertNull(FollowerBridge.TeamPaths.bind(lib, plain, line, null, err));
            assertOneLine(err[0]);
            assertTrue(err[0], err[0].startsWith("FakeFollower has no public update()"));
        }
        err[0] = null;
        assertNull(FollowerBridge.TeamPaths.bind(FollowerBridge.RR1, plain,
                FollowerBridge.legs(FollowerBridge.RR1, "Line", 24, err), null, err));
        assertEquals("FakeFollower has no public actionBuilder(Pose2d).", err[0]);
        assertNull(FollowerBridge.TeamPaths.bind("tank", plain, line, null, err));
        assertOneLine(err[0]);
        assertNull(FollowerBridge.TeamPaths.bind(FollowerBridge.PEDRO3, null, line, null, err));
        assertOneLine(err[0]);

        // a Paths class named in the params that is not there
        FakeDriveIO io = new FakeDriveIO(4);
        Object f = com.kinetic.tuning.fakes.pedro3.Constants.createFollower(io);
        assertNull(FollowerBridge.TeamPaths.bind(FollowerBridge.PEDRO3, f, line, Json.obj("pathsClass", "no.such.Paths"),
                err));
        assertEquals("The class no.such.Paths was not found on the robot.", err[0]);
        // a Pedro 2.x follower given as Pedro 3: it has no pose() or follow(Path)
        Object two = com.kinetic.tuning.fakes.pedro2.Constants.createFollower(io);
        assertNull(FollowerBridge.TeamPaths.bind(FollowerBridge.PEDRO3, two, line, null, err));
        assertOneLine(err[0]);
        assertNotNull(FollowerBridge.TeamPaths.bind(FollowerBridge.PEDRO3, f, line, null, err));

        // through VALIDATE: the test starts, then its first loop ends it with the sentence (no throw)
        FakeDriveIO io2 = new FakeDriveIO(4);
        DriveTests dt = new DriveTests(io2);
        assertEquals(Boolean.TRUE, dt.rebuild(FakeFactories.class.getName() + "#createFollower", null).get("ok"));
        DriveTests.Proc p = start(dt, "VALIDATE", Json.obj("follower", "pedro3", "run", "Curve"));
        assertEquals(TestProcedure.FAULT, p.step(io2.nanoTime()));
        assertEquals("FakeFollower has no public update().", p.result().get("error"));
        assertEnded(io2);

        // no follower rebuilt at all
        FakeDriveIO io3 = new FakeDriveIO(4);
        p = start(new DriveTests(io3), "VALIDATE", Json.obj("follower", "pedro2", "run", "Triangle"));
        assertEquals(TestProcedure.FAULT, p.step(io3.nanoTime()));
        String e = String.valueOf(p.result().get("error"));
        assertOneLine(e);
        assertTrue(e, e.contains("rebuild it first"));
        assertEnded(io3);
    }

    @Test
    public void aBrokenFollowerEndsTheTestWithOneSentence() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = rebuilt(io, PEDRO3);
        DriveTests.Proc p = start(dt, "VALIDATE", Json.obj("follower", "pedro3", "run", "Line", "distanceIn", 24.0));
        run(p, io, 0.3);
        com.kinetic.tuning.fakes.pedro3.Constants.last.broken = true;
        assertEquals(TestProcedure.FAULT, run(p, io, 1));
        String e = String.valueOf(p.result().get("error"));
        assertTrue(e, e.startsWith("Follower.update stopped on an error: motor leftFront was unplugged"));
        assertEnded(io);
    }

    @Test
    public void theKineticFollowerIsStillTheDefault() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VALIDATE", Json.obj("run", "Line"));
        assertTrue(((DriveFollowTests.ByFollower) p).delegate() instanceof DriveFollowTests.Validate);
        p.stopOutputs();
        p = start(new DriveTests(new FakeDriveIO(4)), "FEEDBACK", Json.obj("follower", "kinetic"));
        assertTrue(((DriveFollowTests.ByFollower) p).delegate() instanceof DriveFollowTests.Feedback);
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ allocation

    /** A drive IO that records nothing: the ideal drive of FakeDriveIO without its history (mecanum). */
    static final class QuietIO implements DriveIO {
        final double[] pose = new double[3], vel = new double[3], power = new double[4];
        long nanos = 1_000_000_000L;

        void step(double dt) {
            double s0 = power[0] * 66.9, s1 = power[1] * 66.9, s2 = power[2] * 66.9, s3 = power[3] * 66.9;
            double f = (s0 + s1 + s2 + s3) / 4, l = (-s0 + s1 + s2 - s3) / 4, w = (-s0 + s1 - s2 + s3) / (4 * 13.5);
            double k = Math.min(1, dt / 0.05);
            vel[0] += (f - vel[0]) * k;
            vel[1] += (l - vel[1]) * k;
            vel[2] += (w - vel[2]) * k;
            double c = Math.cos(pose[2]), s = Math.sin(pose[2]);
            pose[0] += (vel[0] * c - vel[1] * s) * dt;
            pose[1] += (vel[0] * s + vel[1] * c) * dt;
            pose[2] += vel[2] * dt;
            nanos += (long) (dt * 1e9);
        }

        @Override public int motorCount() { return 4; }
        @Override public void setPowers(double[] p) { System.arraycopy(p, 0, power, 0, 4); }
        @Override public void zeroPowerBrake(boolean brake) { }
        @Override public void wheelPositions(double[] out) { }
        @Override public void wheelVelocities(double[] out) { }
        @Override public boolean pose(double[] out) { System.arraycopy(pose, 0, out, 0, 3); return true; }
        @Override public boolean robotVelocity(double[] out) { System.arraycopy(vel, 0, out, 0, 3); return true; }
        @Override public int pods(double[] posOut, double[] velOut) { return 0; }
        @Override public boolean imuRates(double[] out) { return false; }
        @Override public double batteryVolts() { return 12.5; }
        @Override public long nanoTime() { return nanos; }
        @Override public void prepareForTest() { }
        @Override public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) { }
        @Override public void restore() { }
    }

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    /** Bytes allocated by the best of three runs of n loops (after a warm-up, so reflection is inflated). */
    private static long allocated(com.sun.management.ThreadMXBean bean, Runnable loop, int n) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) loop.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < n; i++) loop.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void oneFollowerLoopAllocatesNothing() {
        final com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        String[] err = new String[1];
        // Pedro Pathing 3 on a long line, then holding its end
        final QuietIO io = new QuietIO();
        Object f = com.kinetic.tuning.fakes.pedro3.Constants.createFollower(io);
        final FollowerBridge.TeamPaths pedro = FollowerBridge.TeamPaths.bind(FollowerBridge.PEDRO3, f,
                FollowerBridge.legs(FollowerBridge.PEDRO3, "Curve", 400, err), null, err);
        assertNotNull(err[0], pedro);
        assertTrue(pedro.startLeg(0));
        long used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                if (pedro.step() == FollowerBridge.TeamPaths.FAILED) throw new IllegalStateException(pedro.error);
                io.step(DT);
            }
        }, 2000);
        assertTrue("Pedro 3 loop allocated " + used + " bytes", used < 1024);

        // Road Runner along a long line
        final QuietIO rio = new QuietIO();
        Object drive = new MecanumDrive(rio, new com.kinetic.tuning.fakes.rr1.Pose2d(0, 0, 0));
        final FollowerBridge.TeamPaths rr = FollowerBridge.TeamPaths.bind(FollowerBridge.RR1, drive,
                FollowerBridge.legs(FollowerBridge.RR1, "Line", 4000, err), null, err);
        assertNotNull(err[0], rr);
        assertTrue(rr.startLeg(0));
        used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                if (rr.step() == FollowerBridge.TeamPaths.FAILED) throw new IllegalStateException(rr.error);
                rio.step(DT);
            }
        }, 2000);
        assertTrue("Road Runner loop allocated " + used + " bytes", used < 1024);
        assertTrue(((MecanumDrive) drive).runs > 1000);
    }
}
