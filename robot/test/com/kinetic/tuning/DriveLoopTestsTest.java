package com.kinetic.tuning;

import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeDriveIO;
import com.kinetic.tuning.fakes.pedro2.BezierLine;
import com.kinetic.tuning.fakes.pedro2.Constants;
import com.kinetic.tuning.fakes.pedro2.Follower;
import com.kinetic.tuning.fakes.pedro2.UncappedFollower;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The Phase 2 Pedro 2.x drive tests (DRIVE-TUNING-SPEC §3.5, §3.11; item 10 S43): PREDICTIVE_BRAKE on the ideal fake
 * drive, and PIDF_LOOP and CENTRIPETAL through a synthetic follower shaped like Pedro 2.x's public one
 * ({@code fakes/pedro2}), which drives the same fake. Checks the kind lists, the procedures, every refusal, and that every
 * end gives the follower back as it was (following stopped, all PIDFs on, max power restored, motors at zero).
 */
public class DriveLoopTestsTest {
    static final double DT = 0.01;
    static final String FACTORY = Constants.class.getName() + "#createFollower";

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

    static void steps(DriveTests.Proc p, FakeDriveIO io, double seconds) {
        int n = (int) Math.round(seconds / DT);
        for (int i = 0; i < n; i++) {
            assertEquals(String.valueOf(p.result()), TestProcedure.RUNNING, p.step(io.nanoTime()));
            io.step(DT);
        }
    }

    /** A drive test object with the fake follower rebuilt on {@code io}. */
    static DriveTests withFollower(FakeDriveIO io) {
        DriveTests dt = new DriveTests(io);
        Map<String, Object> r = dt.rebuild(FACTORY, io);
        assertEquals(r.toString(), Boolean.TRUE, r.get("ok"));
        return dt;
    }

    static void assertEnded(FakeDriveIO io) {
        assertEquals(0, io.maxAbsPower(), 1e-12);
        assertEquals(1, io.prepareCalls);
        assertEquals(1, io.restoreCalls);
        assertEquals(0, io.nonFiniteSent);
    }

    /** The follower was given back as it was: following stopped, every loop on, max power back at 1. */
    static void assertFollowerRestored(Follower f) {
        assertTrue(f.breaks >= 1);
        assertTrue(f.translational && f.heading && f.drive && f.centripetal);
        assertEquals(1, f.maxPower, 0);
        assertFalse(f.isBusy());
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

    static String error(DriveTests.Proc p) {
        return String.valueOf(p.result().get("error"));
    }

    // ------------------------------------------------------------------------------------------------ kind lists

    @Test
    public void theThreePedro2KindsMovedFromReservedToKinds() throws Exception {
        for (String k : Arrays.asList("PREDICTIVE_BRAKE", "PIDF_LOOP", "CENTRIPETAL")) {
            assertTrue(k, DriveTests.KINDS.contains(k));
            assertTrue(k, DriveTests.isKind(k));
            assertFalse(k, DriveTests.RESERVED.contains(k));
        }
        assertEquals(Arrays.asList("OCTOQUAD"), DriveTests.RESERVED);
        assertEquals(23, DriveTests.KINDS.size());
        try {
            new DriveTests(new FakeDriveIO(4)).create("OCTOQUAD");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("not built into this version"));
        }
    }

    @Test
    public void columnsStartWithTimeAndStayWithinTheBudget() throws Exception {
        for (String kind : Arrays.asList("PREDICTIVE_BRAKE", "PIDF_LOOP", "CENTRIPETAL")) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests.Proc p = start(withFollower(io), kind, Json.obj());
            String[] cols = p.columns();
            assertEquals(kind, "t", cols[0]);
            assertTrue(kind, cols.length <= 32);
            assertEquals(TestProcedure.RUNNING, p.step(io.nanoTime()));
            double[] row = new double[32];
            assertEquals(cols.length, p.row(row));
            int p0 = Arrays.asList(cols).indexOf("p0");
            if (!"PREDICTIVE_BRAKE".equals(kind)) {
                assertTrue(kind + ": the follower drives, so the sent power is unknown", Double.isNaN(row[p0]));
            }
            p.stopOutputs();
            assertEnded(io);
        }
    }

    // ------------------------------------------------------------------------------------------------ PREDICTIVE_BRAKE

    @Test
    public void predictiveBrakeRunsTwelveAlternatingTrialsAndBrakesAtMinusPointTwo() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PREDICTIVE_BRAKE", Json.obj());
        boolean sawBrake = false;
        int steps = 0;
        while (steps++ < 10000) {
            int r = p.step(io.nanoTime());
            if (r != TestProcedure.RUNNING) {
                assertEquals(error(p), TestProcedure.DONE, r);
                break;
            }
            if (p.phase == DriveLoopTests.PredictiveBrake.BRAKE) {
                double sign = ((DriveLoopTests.PredictiveBrake) p).sign;
                for (double pw : io.power) assertEquals(-sign * 0.2, pw, 1e-9);
                sawBrake = true;
            }
            io.step(DT);
        }
        assertTrue(sawBrake);
        assertEnded(io);
        assertFalse(io.brakeHistory.contains(Boolean.TRUE)); // FLOAT throughout
        List<Object> trials = list(p.result().get("trials"));
        assertEquals(12, trials.size());
        double lastSign = 0;
        for (int i = 0; i < trials.size(); i++) {
            Map<String, Object> t = map(trials.get(i));
            double sign = num(t.get("sign"));
            assertTrue(sign != lastSign);
            lastSign = sign;
            assertEquals(DriveLoopTests.PredictiveBrake.POWERS[i], num(t.get("power")), 0);
            assertTrue(t.toString(), num(t.get("speed")) > 0);
            assertTrue(t.toString(), num(t.get("brakeIn")) > 0);
            assertTrue(t.toString(), num(t.get("brakeAlongIn")) > 0);
            assertEquals("stopped", t.get("endReason"));
        }
        // faster trials brake longer
        double fast = num(map(trials.get(0)).get("brakeIn")), slow = num(map(trials.get(11)).get("brakeIn"));
        assertTrue(fast + " vs " + slow, fast > slow);
        assertTrue(Math.abs(io.pose[0]) < 72 + 24);
    }

    @Test
    public void predictiveBrakeRefusesTankAndBadParams() throws Exception {
        try {
            start(new DriveTests(new FakeDriveIO(2)), "PREDICTIVE_BRAKE", Json.obj());
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("mecanum"));
        }
        try {
            start(new DriveTests(new FakeDriveIO(4)), "PREDICTIVE_BRAKE", Json.obj("powers", Arrays.asList(1.0, 1.5)));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("powers"));
        }
        FakeDriveIO io = new FakeDriveIO(4);
        try {
            start(new DriveTests(io), "PREDICTIVE_BRAKE", Json.obj("brakePower", 0.0));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("brakePower"));
        }
        assertEquals(0, io.prepareCalls); // refused before any hardware was touched
    }

    @Test
    public void predictiveBrakeStopsAtTheEndOfTheLane() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PREDICTIVE_BRAKE",
                Json.obj("distanceIn", 20.0, "powers", Arrays.asList(1.0), "driveS", 3.0));
        assertEquals(TestProcedure.FAULT, run(p, io, 10));
        assertTrue(error(p), error(p).contains("past the end of the lane"));
        assertEnded(io);
    }

    // ------------------------------------------------------------------------------------------------ PIDF_LOOP

    @Test
    public void followerTestsNeedTheRebuiltFollower() throws Exception {
        for (String kind : Arrays.asList("PIDF_LOOP", "CENTRIPETAL")) {
            FakeDriveIO io = new FakeDriveIO(4);
            try {
                start(new DriveTests(io), kind, Json.obj());
                fail(kind);
            } catch (IllegalStateException e) {
                assertTrue(e.getMessage(), e.getMessage().contains("rebuild it first"));
            }
            assertEquals(0, io.prepareCalls);
        }
    }

    @Test
    public void aFollowerWithoutThe2xMembersIsRefusedByName() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = new DriveTests(io);
        assertEquals(Boolean.TRUE, dt.rebuild(Constants.class.getName() + "#createLegacy", io).get("ok"));
        try {
            start(dt, "PIDF_LOOP", Json.obj());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("deactivateAllPIDFs"));
            assertTrue(e.getMessage(), e.getMessage().contains("Pedro Pathing 2.x"));
        }
        assertEquals(0, io.prepareCalls);
    }

    @Test
    public void translationalHoldTurnsOnOnlyThatLoopAndMeasuresAPush() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("limits", Json.obj("timeoutS", 3.0)));
        assertTrue(f.translational);
        assertFalse(f.heading || f.drive || f.centripetal);
        steps(p, io, 0.3);
        assertEquals(0, Math.hypot(io.pose[0], io.pose[1]), 0.05); // holding the start
        io.hand = new double[]{0, 15, 0}; // the student pushes it 3 in to the left
        steps(p, io, 0.2);
        io.hand = null;
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        assertEnded(io);
        assertFollowerRestored(f);
        assertTrue(f.updates > 200);
        Map<String, Object> r = p.result();
        assertEquals("translational", r.get("loop"));
        assertEquals("hold", r.get("motion"));
        List<Object> d = list(r.get("disturbances"));
        assertEquals(r.toString(), 1, d.size());
        Map<String, Object> one = map(d.get(0));
        assertEquals(3, num(one.get("peakIn")), 0.3);
        assertEquals(Boolean.TRUE, one.get("settled"));
        assertTrue(one.toString(), num(one.get("settleS")) > 0 && num(one.get("settleS")) < 1.5);
        assertTrue(num(one.get("overshootIn")) >= 0);
        assertEquals("Follower", r.get("follower"));
        // the loop is measured at full strength: the follower's hold scaling is off
        assertEquals(1, f.holdCalls);
        assertFalse(f.holdScaled);
        assertEquals("off", r.get("holdScaling"));
    }

    @Test
    public void holdScalingCanBeKeptOn() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("holdScaling", true, "limits", Json.obj("timeoutS", 1.0)));
        assertTrue(f.holdScaled);
        assertEquals(TestProcedure.DONE, run(p, io, 3));
        assertEquals("on", p.result().get("holdScaling"));
        assertFollowerRestored(f);
    }

    @Test
    public void headingHoldMeasuresATwistInDegrees() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("loop", "heading", "limits", Json.obj("timeoutS", 3.0)));
        assertTrue(f.heading);
        assertFalse(f.translational || f.drive);
        steps(p, io, 0.2);
        io.hand = new double[]{0, 0, 3};
        steps(p, io, 0.2);
        io.hand = null;
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        List<Object> d = list(p.result().get("disturbances"));
        assertEquals(1, d.size());
        assertEquals(Math.toDegrees(0.6), num(map(d.get(0)).get("peakDeg")), 3);
        assertEquals(Boolean.TRUE, map(d.get(0)).get("settled"));
        assertFollowerRestored(f);
    }

    @Test
    public void driveLoopRunsTheFortyInchLineOutAndBack() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        int lines = BezierLine.built;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("loop", "drive", "passes", 2.0));
        assertTrue(f.drive);
        assertFalse(f.translational || f.heading);
        assertEquals("the two-point path is the line class", lines + 2, BezierLine.built);
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        assertEnded(io);
        assertFollowerRestored(f);
        Map<String, Object> r = p.result();
        assertEquals("line", r.get("motion"));
        assertEquals(40, num(r.get("distanceIn")), 0);
        List<Object> passes = list(r.get("passes"));
        assertEquals(2, passes.size());
        assertEquals("out", map(passes.get(0)).get("direction"));
        assertEquals("back", map(passes.get(1)).get("direction"));
        for (Object o : passes) {
            Map<String, Object> m = map(o);
            assertEquals(m.toString(), 0, num(m.get("endOffsetIn")), 1.5);
            assertTrue(num(m.get("overshootIn")) >= 0);
            assertTrue(num(m.get("moveS")) > 0.5);
        }
        assertEquals(0, io.pose[0], 1.5);
        assertFalse(r.containsKey("disturbances"));
    }

    @Test
    public void pidfLoopRefusesBadParams() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        String[][] bad = {{"loop", "centripetal", "loop must be"}, {"motion", "spin", "motion must be"}};
        for (String[] b : bad) {
            try {
                start(dt, "PIDF_LOOP", Json.obj(b[0], b[1]));
                fail(b[0]);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains(b[2]));
            }
        }
        try {
            start(dt, "PIDF_LOOP", Json.obj("loop", "drive", "motion", "hold"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("line"));
        }
        // with the drive loop off, a path never moves the robot: translational and heading hold a point
        for (String loop : Arrays.asList("translational", "heading")) {
            try {
                start(dt, "PIDF_LOOP", Json.obj("loop", loop, "motion", "line"));
                fail(loop);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains("holding a point"));
            }
        }
        assertEquals(0, io.prepareCalls);
    }

    @Test
    public void aPowerCapIsHeldOnTheFollowerAndPutBack() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("loop", "drive", "passes", 1.0,
                "limits", Json.obj("powerCap", 0.5)));
        assertEquals(0.5, f.maxPower, 0);
        steps(p, io, 0.5);
        assertTrue(io.maxAbsPower() <= 0.5 + 1e-9);
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        assertEquals(Boolean.TRUE, p.result().get("maxPowerCapped"));
        assertFollowerRestored(f);
    }

    @Test
    public void aCapBelowOneIsRefusedWhenTheFollowerCannotHoldIt() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = new DriveTests(io);
        assertEquals(Boolean.TRUE, dt.rebuild(Constants.class.getName() + "#createUncapped", io).get("ok"));
        try {
            start(dt, "PIDF_LOOP", Json.obj("limits", Json.obj("powerCap", 0.5)));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("setMaxPower"));
            assertTrue(e.getMessage(), e.getMessage().contains("set the cap to 1"));
        }
        assertEquals(0, io.prepareCalls);
    }

    @Test
    public void aMissingLoopSwitchIsRefusedBeforeAnyHardwareIsTouched() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = new DriveTests(io);
        assertEquals(Boolean.TRUE, dt.rebuild(Constants.class.getName() + "#createUncapped", io).get("ok"));
        try {
            start(dt, "PIDF_LOOP", Json.obj("loop", "heading"));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("activateHeading"));
        }
        assertEquals(0, io.prepareCalls);
        assertEquals("the follower's loops were never switched off", 0,
                ((UncappedFollower) dt.follower()).deactivations);
    }

    @Test
    public void aBrokenFollowerFaultsWithItsOwnMessageAndIsGivenBack() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj());
        steps(p, io, 0.1);
        f.broken = true;
        assertEquals(TestProcedure.FAULT, run(p, io, 1));
        assertTrue(error(p), error(p).contains("update stopped on an error"));
        assertTrue(error(p), error(p).contains("unplugged"));
        assertEnded(io);
        assertFollowerRestored(f);
        assertFalse(dt.busy());
    }

    @Test
    public void stopGivesTheFollowerBackAndZeroesTheMotors() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        DriveTests.Proc p = start(dt, "PIDF_LOOP", Json.obj("loop", "drive"));
        steps(p, io, 0.5);
        assertTrue(f.isBusy());
        assertTrue(io.maxAbsPower() > 0.1);
        dt.stopNow();
        assertEnded(io);
        assertFollowerRestored(f);
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
        // no more follower updates once stopped
        int u = f.updates;
        p.step(io.nanoTime());
        assertEquals(u, f.updates);
    }

    // ------------------------------------------------------------------------------------------------ CENTRIPETAL

    static double meanInside(double scaling, int pass) throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = withFollower(io);
        Follower f = Constants.last;
        f.centripetalScaling = scaling;
        DriveTests.Proc p = start(dt, "CENTRIPETAL", Json.obj("passes", 2.0));
        assertTrue(f.translational && f.heading && f.drive && f.centripetal);
        int end = run(p, io, 30);
        assertEquals(String.valueOf(p.result()), TestProcedure.DONE, end);
        assertEnded(io);
        assertFollowerRestored(f);
        Map<String, Object> r = p.result();
        assertEquals("tangent", r.get("heading"));
        assertEquals(20, num(r.get("distanceIn")), 0);
        List<Object> passes = list(r.get("passes"));
        assertEquals(2, passes.size());
        Map<String, Object> m = map(passes.get(pass));
        assertTrue(m.toString(), num(m.get("samples")) > 10);
        return num(m.get("meanInsideIn"));
    }

    @Test
    public void centripetalReadsInsideAsPositiveAndOutsideAsNegative() throws Exception {
        double strong = meanInside(0.0005, 0), none = meanInside(0, 0), negative = meanInside(-0.0005, 0);
        assertTrue(strong + " vs " + none, strong > none);
        assertTrue(none + " vs " + negative, none > negative);
        assertTrue(strong > 0);
        assertTrue(negative < 0);
        // the way back turns the other way round the same center: inside is still toward it
        assertTrue(meanInside(0.0005, 1) > meanInside(-0.0005, 1));
    }

    @Test
    public void insideOffsetIsMeasuredAgainstTheCurveItself() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveLoopTests.Centripetal c = (DriveLoopTests.Centripetal) start(withFollower(io), "CENTRIPETAL", Json.obj());
        // the curve's middle (u = 0.5) is (15, 5); its center of turn is toward (0, 20)
        assertEquals(0, c.insideOffset(15, 5), 0.05);
        assertEquals(0.5, c.extra[2], 0.02);
        double towardCenter = c.insideOffset(15 - 0.7071, 5 + 0.7071);
        assertEquals(1, towardCenter, 0.05);
        assertEquals(-1, c.insideOffset(15 + 0.7071, 5 - 0.7071), 0.05);
        c.stopOutputs();
        // mirrored: the turn goes right, and inside is toward (0, -20)
        FakeDriveIO io2 = new FakeDriveIO(4);
        DriveLoopTests.Centripetal r = (DriveLoopTests.Centripetal) start(withFollower(io2), "CENTRIPETAL",
                Json.obj("side", "right"));
        assertEquals(1, r.insideOffset(15 - 0.7071, -5 - 0.7071), 0.05);
        r.stopOutputs();
        assertNotNull(r.result());
    }
}
