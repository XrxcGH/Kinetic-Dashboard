package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeTuneIO;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.junit.Before;
import org.junit.Test;

/**
 * The mechanism tests (MECHANISM-TOOLS-SPEC §3.6, §4.5, §7 "Tuning engine", §8.2) on a fake one-axis plant
 * ({@link FakeTuneIO}) with an injected clock: guards, both tracking cases, the paired nudge order and divergence stop,
 * the gravity nudge, run mode, direction, zero-power set and restored, FLOAT during SWEEP, the NaN guard, 8-column rows,
 * duplicate refusal, the PowerGuard fault, HOLD PROBE, and stall homing with the contract constants.
 */
public class MechanismTestsTest {
    static final double DT = 0.01;

    FakeTuneIO io;
    MechanismTests tests;

    @Before
    public void setUp() {
        io = new FakeTuneIO();
        tests = new MechanismTests(io);
        Kinetic.competitionMode(false);
    }

    // ------------------------------------------------------------------------------------------------ params

    /** A lift: 100 ticks per inch, Zero at raw 100, Top at raw 3100 (30 in), soft limits 1 to 28 in. */
    static Map<String, Object> lift(int motors) {
        List<Object> m = new ArrayList<Object>();
        for (int i = 0; i < motors; i++) {
            m.add(Json.obj("name", "m" + i, "direction", "FORWARD", "encoder", i == 0, "follower", i > 0));
        }
        return Json.obj("type", "lift", "name", "Lift", "motors", m, "units", "in", "ticksPerUnit", 100.0,
                "calibration", Json.obj("zeroTicks", 100.0, "topTicks", 3100.0, "encoderSign", 1.0),
                "limits", Json.obj("min", 1.0, "max", 28.0));
    }

    /** A turret (no gravity) with the same geometry. */
    static Map<String, Object> turret(int motors) {
        Map<String, Object> p = lift(motors);
        p.put("type", "turret");
        p.put("name", "Turret");
        return p;
    }

    static Map<String, Object> with(Map<String, Object> p, Object... kv) {
        for (int i = 0; i + 1 < kv.length; i += 2) p.put(String.valueOf(kv[i]), kv[i + 1]);
        return p;
    }

    /** Gains matching the fake plant, in volts per inch (100 ticks per inch). */
    static Map<String, Object> plantGains(double kP, double kD) {
        return Json.obj("kP", kP, "kI", 0.0, "kD", kD, "kS", 0.25, "kV", 0.4, "kA", 0.05, "kG", 1.2);
    }

    TestProcedure start(String kind, Map<String, Object> params) throws Exception {
        TestProcedure p = tests.create(kind);
        p.start(params, io.now);
        return p;
    }

    /** Steps until the procedure ends or {@code maxLoops} pass; returns the last step result. */
    int run(TestProcedure p, int maxLoops) {
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < maxLoops; i++) {
            r = p.step(io.now);
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return r;
    }

    static double num(Object o) {
        return ((Number) o).doubleValue();
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> check(Map<String, Object> result, String id) {
        for (Object o : (List<Object>) result.get("checks")) {
            Map<String, Object> c = (Map<String, Object>) o;
            if (id.equals(c.get("id"))) return c;
        }
        return null;
    }

    void assertEnded() {
        assertEquals(1, io.restoreCalls);
        for (double p : io.power) assertEquals(0, p, 0);
        for (boolean b : io.prepared) assertFalse(b);
    }

    // ------------------------------------------------------------------------------------------------ dispatch

    @Test
    public void dispatchRefusesUnknownReservedAndDuplicateTests() throws Exception {
        try {
            tests.create("SPIN");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("not a mechanism test"));
        }
        for (String r : MechanismTests.RESERVED) {
            try {
                tests.create(r);
                fail(r);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage().contains("not built into this version"));
            }
        }
        TestProcedure p = start("SWEEP", lift(1));
        assertTrue(tests.busy());
        try {
            tests.create("SWEEP");
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("already running"));
        }
        p.stopOutputs();
        assertFalse(tests.busy());
        assertNotNull(tests.create("NUDGE"));
        assertEquals(12, MechanismTests.KINDS.size());
        for (String k : MechanismTests.KINDS) assertTrue(MechanismTests.isKind(k));
        // Phase 2 moved the flywheel and roller tests out of RESERVED: none is refused as reserved now
        for (String k : new String[] {"MAX_SPEED", "EXERCISE", "BURST", "COAST"}) {
            assertTrue(k, MechanismTests.isKind(k));
            assertFalse(k, MechanismTests.RESERVED.contains(k));
        }
        assertTrue(MechanismTests.RESERVED.isEmpty());
        assertEquals(11, MechanismTests.CHECK_IDS.size());
        assertTrue(MechanismTests.CHECK_IDS.contains("zeroPowerFloat"));
        assertTrue(MechanismTests.CHECK_IDS.contains("countedVsFed"));
    }

    @Test
    public void paramsBecomeChannelsOrAReadableRefusal() throws Exception {
        Map<String, Object> p = lift(2);
        p.put("limitSwitch", "liftDown");
        ((Map<String, Object>) map(((List<?>) p.get("motors")).get(1))).put("direction", "REVERSE");
        MechanismTests.Channels c = MechanismTests.channels(p);
        assertEquals(2, c.motorCount());
        assertEquals("m1", c.motor(1));
        assertTrue(c.reversed(1));
        assertTrue(c.follower(1));
        assertEquals(0, c.encoderChannel());
        assertEquals("liftDown", c.limitSwitch());
        List<String> names = new ArrayList<String>();
        MechanismTests.motorNames(p, names);
        assertEquals(Arrays.asList("m0", "m1"), names);

        String[][] bad = {
            {"type", null, "params.type"},
            {"motors", "[]", "at least one motor"},
            {"calibration", "flat", "Top must be past Zero"},
            {"limits", "noCal", "Calibrate first"},
            {"applies", "later", "immediate or nextInit"},
        };
        for (String[] b : bad) {
            Map<String, Object> q = lift(1);
            if ("type".equals(b[0])) q.remove("type");
            if ("motors".equals(b[0])) q.put("motors", new ArrayList<Object>());
            if ("flat".equals(b[1])) q.put("calibration", Json.obj("zeroTicks", 100.0, "topTicks", 100.0));
            if ("noCal".equals(b[1])) q.remove("calibration");
            if ("applies".equals(b[0])) q.put("applies", b[1]);
            try {
                MechanismTests.channels(q);
                fail(b[0]);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains(b[2]));
            }
        }
        // a missing device refuses the start, restoring nothing it did not prepare
        Map<String, Object> q = lift(1);
        ((Map<String, Object>) map(((List<?>) q.get("motors")).get(0))).put("name", "missing");
        try {
            start("SWEEP", q);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("No motor named missing"));
        }
        assertEquals(0, io.prepareCalls);
    }

    // ------------------------------------------------------------------------------------------------ SWEEP and JOG

    @Test
    public void sweepFloatsEveryMotorAtZeroPowerAndStreamsPosition() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        TestProcedure p = start("SWEEP", lift(2));
        assertFalse(p.powered());
        assertTrue(io.floatNow[0]);
        assertTrue(io.floatNow[1]);
        double[] row = new double[8];
        for (int i = 0; i < 50; i++) {
            io.x = i * 40; // the student moves it by hand
            assertEquals(TestProcedure.RUNNING, p.step(io.now));
            io.step(DT);
            assertEquals(8, p.row(row));
        }
        assertEquals(0, io.maxAbsPower, 0);
        assertEquals(100 + 49 * 40, row[4], 1e-9);
        p.stopOutputs();
        Map<String, Object> r = p.result();
        assertEquals(100, num(r.get("minTicks")), 1e-9);
        assertEquals(100 + 49 * 40, num(r.get("maxTicks")), 1e-9);
        assertNull(r.get("error"));
        assertEnded();
        assertFalse(io.floatNow[0]); // the team's BRAKE is back
        assertEquals(Arrays.asList(MechanismTests.COLUMNS), Arrays.asList(p.columns()));
    }

    @Test
    public void jogStaysInsideTheProvisionalWindow() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1000;
        Map<String, Object> p = lift(1);
        p.remove("calibration");
        p.remove("limits");
        TestProcedure t = start("JOG", with(p, "direction", 1.0, "power", 0.5));
        assertEquals(TestProcedure.DONE, run(t, 500));
        assertTrue(io.maxAbsPower <= MechanismTests.JOG_POWER_CAP + 1e-12);
        assertTrue(io.x > 1250 && io.x < 1340);
        Map<String, Object> r = t.result();
        assertEquals(Boolean.TRUE, r.get("atEdge"));
        assertEquals(1.0, num(r.get("encoderSign")), 0);
        assertEnded();
    }

    @Test
    public void jogBeforeCalibrationStopsAtTheWindowWhicheverWayTheEncoderCounts() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1000;
        io.encoderSign = new double[] {-1}; // up power lowers the reading: the sign is not known yet
        Map<String, Object> p = lift(1);
        p.remove("calibration");
        p.remove("limits");
        double center = io.position(0);
        TestProcedure t = start("JOG", with(p, "direction", 1.0, "windowCenterTicks", center));
        assertEquals(TestProcedure.DONE, run(t, 500));
        assertTrue(io.x > 1250 && io.x < 1340); // stopped near the window's edge, not at the top stop
        assertEquals(-1.0, num(t.result().get("encoderSign")), 0);
        assertEnded();
        // jogging back down into the window is allowed (the last jog's coast does not end it) and runs to the other edge
        t = start("JOG", with(p, "direction", -1.0, "windowCenterTicks", center));
        assertEquals(TestProcedure.DONE, run(t, 1000));
        assertTrue("x " + io.x, io.x > 660 && io.x < 750);
        assertEquals(-1.0, num(t.result().get("encoderSign")), 0);
    }

    @Test
    public void jogStopsOnAStall() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1000;
        io.stuck = true;
        TestProcedure t = start("JOG", lift(1));
        assertEquals(TestProcedure.FAULT, run(t, 100));
        assertTrue(String.valueOf(t.result().get("error")).contains("stalled"));
        assertTrue(io.now - 2_000_000_000L < 400_000_000L); // within the 0.3 s rule
        assertEnded();
    }

    @Test
    public void softLimitsAreRequiredAndBlockTheirDirection() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        Map<String, Object> p = lift(1);
        p.remove("calibration");
        p.remove("limits");
        try {
            start("RAMP", p);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("calibrate it first"));
        }
        // at the upper soft limit (28 in = 2800 ticks), up is blocked: the jog ends at once and sends no power up
        io.x = 2800;
        try {
            start("JOG", lift(1));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("upper edge"));
        }
        assertEquals(0, io.maxAbsPower, 0);
        io.x = 2780;
        TestProcedure t = start("JOG", lift(1));
        assertEquals(TestProcedure.DONE, run(t, 200));
        assertTrue(io.maxX < 2800 + 15);
    }

    // ------------------------------------------------------------------------------------------------ NUDGE

    @Test
    public void nudgeRunsEachMotorAloneThenTogetherUpwardAfterDrift() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        TestProcedure t = start("NUDGE", with(lift(2), "direction", -1.0)); // a lift nudges up whatever it says
        assertEquals(TestProcedure.DONE, run(t, 2000));
        // the first 0.5 s at zero power (drift), then ch0 alone, ch1 alone, both
        for (int i = 0; i < 45; i++) assertEquals(0, io.powerLog.get(i)[0] + io.powerLog.get(i)[1], 0);
        List<String> order = new ArrayList<String>();
        for (double[] pw : io.powerLog) {
            assertTrue(pw[0] >= 0 && pw[1] >= 0);
            String s = pw[0] > 0 && pw[1] > 0 ? "both" : pw[0] > 0 ? "m0" : pw[1] > 0 ? "m1" : null;
            if (s != null && (order.isEmpty() || !order.get(order.size() - 1).equals(s))) order.add(s);
        }
        assertEquals(Arrays.asList("m0", "m1", "both"), order);
        assertTrue(io.maxAbsPower <= MechanismTests.NUDGE_POWER_CAP + 1e-12);
        assertTrue(io.floatLog.contains("1:FLOAT")); // the other motor floats during an alone run
        Map<String, Object> r = t.result();
        assertEquals(Boolean.TRUE, r.get("encoderAlive"));
        assertEquals("up", r.get("direction"));
        assertNotNull(r.get("driftTicks"));
        assertEquals(1.0, num(r.get("nudgeDirection")), 0);
        assertEquals(3, ((List<?>) r.get("runs")).size());
        assertTrue(io.maxX < 0.05 * 3000 * 3 + 60);
        assertEnded();
    }

    @Test
    public void nudgePowerCapIsAtMost035() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.stuck = true;
        TestProcedure t = start("NUDGE", with(lift(1), "limits", Json.obj("min", 1.0, "max", 28.0, "powerCap", 0.9)));
        assertEquals(TestProcedure.DONE, run(t, 500));
        assertEquals(MechanismTests.NUDGE_POWER_CAP, io.maxAbsPower, 1e-12);
        assertEquals(Boolean.FALSE, t.result().get("encoderAlive"));
    }

    @Test
    public void pairedNudgeStopsWhenTheEncodersDiverge() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        io.encoderScale[1] = 0.5; // the follower's belt slips
        TestProcedure t = start("NUDGE", lift(2));
        assertEquals(TestProcedure.FAULT, run(t, 2000));
        Map<String, Object> r = t.result();
        assertTrue(String.valueOf(r.get("error")), String.valueOf(r.get("error")).contains("disagree"));
        assertEquals(Boolean.TRUE, r.get("diverged"));
        assertEnded();
    }

    // ------------------------------------------------------------------------------------------------ CHECKS

    @Test
    public void checksReportTheRunModeTheTeamLeftAndRestoreIt() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        io.modeBefore[1] = "RUN_USING_ENCODER";
        TestProcedure t = start("CHECKS", with(lift(2), "checks", Arrays.asList("runMode")));
        assertEquals("RUN_WITHOUT_ENCODER", io.mode[1]);
        assertEquals(TestProcedure.DONE, run(t, 50));
        Map<String, Object> c = check(t.result(), "runMode");
        assertEquals("warn", c.get("result"));
        assertTrue(String.valueOf(c.get("message")).contains("m1 (RUN_USING_ENCODER)"));
        assertEquals("RUN_USING_ENCODER", io.mode[1]);
        assertEquals(1, ((List<?>) t.result().get("checks")).size());
        assertEnded();
    }

    @Test
    public void checksFindAMotorThatPushesTheWrongWay() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.x = 1500;
        io.effect[1] = -1; // m1 is wired backwards
        TestProcedure t = start("CHECKS", with(turret(2), "checks",
                Arrays.asList("encoderAlive", "direction", "followerDirection", "softLimits")));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        Map<String, Object> r = t.result();
        assertEquals("pass", check(r, "encoderAlive").get("result"));
        assertEquals("fail", check(r, "followerDirection").get("result"));
        assertTrue(String.valueOf(check(r, "followerDirection").get("message")).startsWith("m1 alone"));
        assertEquals("skip", check(r, "softLimits").get("result")); // no motion checks after a failed direction
        assertEnded();

        // the whole mechanism reversed: Direction fails
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.x = 1500;
        io.effect[0] = -1;
        t = start("CHECKS", with(turret(1), "checks", Arrays.asList("direction")));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        assertEquals("fail", check(t.result(), "direction").get("result"));
    }

    @Test
    public void checksPassOnAHealthyLift() throws Exception {
        io = new FakeTuneIO(2);
        tests = new MechanismTests(io);
        TestProcedure t = start("CHECKS", with(lift(2), "homing", "stall"));
        assertEquals(TestProcedure.DONE, run(t, 5000));
        Map<String, Object> r = t.result();
        for (String id : MechanismTests.CHECK_IDS) {
            Map<String, Object> c = check(r, id);
            assertNotNull(id, c);
            assertFalse(id + ": " + c.get("message"), "fail".equals(c.get("result")));
            assertFalse(id + ": " + c.get("message"), "warn".equals(c.get("result")));
        }
        assertEquals("skip", check(r, "servo").get("result"));
        assertTrue(io.maxX <= 2800 + 0.02 * 3000);
        assertEnded();
    }

    /**
     * A lift or arm whose gravity back-drives the motors (little friction, a weak brake) falls back onto its bottom stop
     * during each nudge's settle at zero power: Direction and Follower direction must read the move the power made, not
     * where the mechanism came to rest after it ("did not move far enough" before the fix).
     */
    @Test
    public void checksReadTheNudgeOfAMechanismThatBackDrives() throws Exception {
        List<String> ids = Arrays.asList("encoderAlive", "direction", "followerDirection", "followerAgreement");
        for (boolean arm : new boolean[] {false, true}) {
            io = new FakeTuneIO(2);
            tests = new MechanismTests(io);
            io.kG = 0.6;
            io.kS = 0.05;
            io.kV = 0.002;
            io.kA = 0.0002;
            io.brakeDamping = 0; // at zero power gravity pulls it down at up to 275 ticks/s
            io.x = 0; // resting on the bottom stop
            Map<String, Object> p = lift(2);
            if (arm) {
                io.cosine = true;
                io.horizontal = 500; // the stop is 30 degrees below horizontal
                double ticksPerDeg = 3000 / 180.0;
                io.ticksPerRad = ticksPerDeg * 180 / Math.PI;
                with(p, "type", "arm", "name", "Arm", "units", "deg", "ticksPerUnit", ticksPerDeg,
                        "calibration", Json.obj("zeroTicks", 100.0, "topTicks", 3100.0, "encoderSign", 1.0,
                                "horizontalTicks", 600.0), "limits", Json.obj("min", 5.0, "max", 175.0));
            }
            TestProcedure t = start("CHECKS", with(p, "checks", ids));
            assertEquals(TestProcedure.DONE, run(t, 3000));
            Map<String, Object> r = t.result();
            String what = arm ? "arm" : "lift";
            for (String id : ids) {
                Map<String, Object> c = check(r, id);
                assertEquals(what + " " + id + ": " + c.get("message"), "pass", c.get("result"));
            }
            for (Object o : (List<?>) map(r.get("nudge")).get("runs")) {
                assertEquals(what, "up", map(o).get("direction"));
                assertTrue(what, num(map(o).get("upTicks")) >= 30);
            }
            assertEquals(what + " fell back onto its stop", 0, io.x, 1e-9);
            assertEnded();
        }
    }

    /**
     * A lift or arm that back-drives sinks on past the lower soft limit when the guard zeroes its power: the Soft limits
     * check holds its gravity volts there instead (up, away from the limit), so the slow move stops inside both limits.
     * The upper limit keeps zero power (sinking moves away from it).
     */
    @Test
    public void softLimitsHoldALiftThatBackDrivesAtTheLowerLimit() throws Exception {
        for (boolean knownKg : new boolean[] {false, true}) {
            io = new FakeTuneIO(1);
            tests = new MechanismTests(io);
            io.kG = 0.9;
            io.kS = 0.08;
            io.kV = 0.002;
            io.kA = 0.0004;
            io.brakeDamping = 0; // nothing but friction holds it at zero power
            io.x = 0; // resting on the bottom stop, as gravity types start
            Map<String, Object> p = with(lift(1), "checks", Arrays.asList("softLimits"));
            if (knownKg) p.put("gains", Json.obj("kG", 0.9));
            TestProcedure t = start("CHECKS", p);
            double minX = Double.POSITIVE_INFINITY;
            int r = TestProcedure.RUNNING;
            for (int i = 0; i < 4000 && r == TestProcedure.RUNNING; i++) {
                r = t.step(io.now);
                io.step(DT);
                // the slow move down (CHECKS phase 4, SOFT_DOWN); the pause after it rests at zero power
                if (num(t.progress().get("phase")) == 4) minX = Math.min(minX, io.x);
            }
            assertEquals(TestProcedure.DONE, r);
            Map<String, Object> c = check(t.result(), "softLimits");
            String what = (knownKg ? "kG in params" : "kG from the nudge") + ": " + c.get("message") + ", lowest "
                    + minX;
            assertEquals(what, "pass", c.get("result"));
            assertTrue(what, minX >= 100 - 0.02 * 3000); // the lower limit is 1 in (100 ticks) above Zero
            assertEnded();
        }
    }

    @Test
    public void stallHomingUsesTheContractConstants() throws Exception {
        assertEquals(1.5, MechanismTests.HOME_VOLTS, 0);
        assertEquals(20, MechanismTests.HOME_STALL_TPS, 0);
        assertEquals(0.3, MechanismTests.HOME_STALL_S, 0);
        assertEquals(3.0, MechanismTests.HOME_TIMEOUT_S, 0);
        assertEquals(10.0, MechanismTests.HOME_TIMEOUT_MAX_S, 0);
        assertEquals(1.5, MechanismTests.HOME_TRAVEL_MARGIN, 0);
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1500;
        TestProcedure t = start("CHECKS", with(lift(1), "homing", "stall", "checks", Arrays.asList("homing")));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        Map<String, Object> r = t.result();
        assertEquals(String.valueOf(check(r, "homing").get("message")), "pass", check(r, "homing").get("result"));
        double stop = num(r.get("homingStopTicks")) - 100;
        assertTrue(Math.abs(stop) <= 0.02 * 3000);
        // homing drove down at HOME_VOLTS (power = -1.5 / battery)
        boolean sawHome = false;
        for (double[] pw : io.powerLog) if (Math.abs(pw[0] + 1.5 / io.battery) < 1e-9) sawHome = true;
        assertTrue(sawHome);

        // a stuck lift never stalls toward zero from mid-travel? it stops at once: stall homing reports where
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1500;
        t = start("CHECKS", with(lift(1), "homing", "stall", "checks", Arrays.asList("homing")));
        for (int i = 0; i < 3000 && t.step(io.now) == TestProcedure.RUNNING; i++) {
            io.stuck = io.x < 1400 && io.x > 0; // something blocks the way down
            io.step(DT);
        }
        assertEquals("fail", check(t.result(), "homing").get("result"));
    }

    /**
     * A tall or slow lift takes longer than HOME_TIMEOUT_S to come down: homing waits the calibrated travel at the speed
     * it reached (with a margin, at most HOME_TIMEOUT_MAX_S) instead of giving up at 3 s.
     */
    @Test
    public void stallHomingWaitsLongerForATallSlowLift() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kV = 0.006; // about 300 ticks/s down at HOME_VOLTS: from 2000 ticks up it takes about 6.5 s
        io.kG = 0.6;
        io.x = 2000;
        TestProcedure t = start("CHECKS", with(lift(1), "homing", "stall", "checks", Arrays.asList("homing")));
        int homingLoops = 0;
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < 4000 && r == TestProcedure.RUNNING; i++) {
            r = t.step(io.now);
            if (Math.abs(io.power[0] + MechanismTests.HOME_VOLTS / io.battery) < 1e-9) homingLoops++;
            io.step(DT);
        }
        assertEquals(TestProcedure.DONE, r);
        Map<String, Object> res = t.result();
        assertEquals(String.valueOf(check(res, "homing").get("message")), "pass", check(res, "homing").get("result"));
        assertTrue(Math.abs(num(res.get("homingStopTicks")) - 100) <= 0.02 * 3000);
        double homingS = homingLoops * DT;
        assertTrue("homed in " + homingS + " s", homingS > MechanismTests.HOME_TIMEOUT_S);
        assertTrue("homed in " + homingS + " s", homingS < MechanismTests.HOME_TIMEOUT_MAX_S);
        assertEnded();
    }

    @Test
    public void limitSwitchHomingFindsTheSwitchAtTheBottom() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1500;
        TestProcedure t = start("CHECKS", with(lift(1), "homing", "limitSwitch", "limitSwitch", "liftDown",
                "checks", Arrays.asList("homing")));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        assertEquals("pass", check(t.result(), "homing").get("result"));
        assertTrue(io.x <= io.switchTicks + 1);
    }

    @Test
    public void servoCheckReadsTheRangeFinderEndpoints() throws Exception {
        Map<String, Object> p = Json.obj("type", "servo", "name", "Wrist", "servo", "wrist",
                "servoRange", Json.obj("min", 0.2, "max", 0.8));
        TestProcedure t = start("CHECKS", p);
        assertFalse(t.powered());
        assertEquals(TestProcedure.DONE, run(t, 10));
        assertEquals("pass", check(t.result(), "servo").get("result"));
        assertEquals("skip", check(t.result(), "runMode").get("result"));
        p.put("servoRange", Json.obj("min", 0.9, "max", 0.1));
        t = start("CHECKS", p);
        assertEquals(TestProcedure.DONE, run(t, 10));
        assertEquals("fail", check(t.result(), "servo").get("result"));
        try {
            start("RAMP", p);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("CHECKS only"));
        }
    }

    // ------------------------------------------------------------------------------------------------ zero power

    @Test
    public void zeroPowerIsBrakeDuringATestAndTheTeamsChoiceAfter() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.x = 1500;
        io.floatBefore[0] = true; // the team's code floats
        TestProcedure t = start("RAMP", turret(1));
        assertFalse(io.floatNow[0]);
        assertEquals("RUN_WITHOUT_ENCODER", io.mode[0]);
        run(t, 30);
        t.stopOutputs();
        assertTrue(io.floatNow[0]);
        assertEnded();
        assertEquals(Boolean.TRUE, t.result().get("stopped"));
    }

    // ------------------------------------------------------------------------------------------------ HOLD PROBE

    @Test
    public void holdProbeFindsKgAndKs() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        TestProcedure t = start("HOLD_PROBE", lift(1));
        assertEquals(TestProcedure.DONE, run(t, 4000));
        Map<String, Object> r = t.result();
        assertEquals(1.2, num(r.get("kG")), 0.12);
        assertEquals(0.25, num(r.get("kS")), 0.08);
        assertEquals(Boolean.FALSE, r.get("neverFalls"));
        assertEquals(Boolean.FALSE, r.get("springOrTubing"));
        assertEquals(2, ((List<?>) r.get("checks")).size());
        assertTrue(io.floatLog.contains("0:FLOAT"));
        assertEnded();
    }

    /**
     * On a hub-like encoder (whole counts, velocity in 20 ticks/s steps) a slow creep reads as still: SETTLE must judge
     * stillness by position, and each search's start must come from the counted ticks, not the coarse velocity, so kG
     * stays within 5% and kS within 25% at every probe (kG read about kV × 20 ticks/s high before).
     */
    @Test
    public void holdProbeReadsKgOnAHubLikeEncoder() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.wholeTicks = true;
        io.velocityQuantum = 20;
        io.kV = 0.006; // 20 ticks/s of creep is 0.12 V
        TestProcedure t = start("HOLD_PROBE", lift(1));
        assertEquals(TestProcedure.DONE, run(t, 4000));
        Map<String, Object> r = t.result();
        String msg = String.valueOf(r);
        assertEquals(msg, 1.2, num(r.get("kG")), 0.05 * 1.2);
        assertEquals(msg, 0.25, num(r.get("kS")), 0.25 * 0.25);
        assertEquals(msg, Boolean.FALSE, r.get("neverFalls"));
        assertEquals(msg, Boolean.FALSE, r.get("springOrTubing"));
        for (Object o : (List<?>) r.get("probes")) {
            assertEquals(msg, 1.2, num(map(o).get("kG")), 0.05 * 1.2);
        }
        assertEnded();
    }

    @Test
    public void holdProbeFlagsASpringAndALiftThatNeverFalls() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.springPerTick = 0.0008; // +-0.6 V at 25% and 75%
        TestProcedure t = start("HOLD_PROBE", lift(1));
        assertEquals(TestProcedure.DONE, run(t, 4000));
        assertEquals(Boolean.TRUE, t.result().get("springOrTubing"));

        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0.15; // friction holds it at zero volts
        t = start("HOLD_PROBE", with(lift(1), "repeat", false));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        Map<String, Object> r = t.result();
        assertEquals(Boolean.TRUE, r.get("neverFalls"));
        assertTrue(r.containsKey("downVolts"));
        assertNull(r.get("downVolts"));
    }

    @Test
    public void holdProbeOnAnArmComparesKgAtHorizontal() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.cosine = true;
        io.horizontal = 1500;
        double ticksPerDeg = 3000 / 180.0;
        io.ticksPerRad = ticksPerDeg * 180 / Math.PI;
        Map<String, Object> p = with(lift(1), "type", "arm", "name", "Arm", "units", "deg", "ticksPerUnit", ticksPerDeg,
                "calibration", Json.obj("zeroTicks", 100.0, "topTicks", 3100.0, "encoderSign", 1.0,
                        "horizontalTicks", 1600.0), "limits", Json.obj("min", 5.0, "max", 175.0));
        TestProcedure t = start("HOLD_PROBE", p);
        assertEquals(TestProcedure.DONE, run(t, 4000));
        Map<String, Object> r = t.result();
        assertEquals(1.2, num(r.get("kG")), 0.12);
        assertEquals(Boolean.FALSE, r.get("springOrTubing"));
        int compared = 0;
        for (Object o : (List<?>) r.get("checks")) {
            Object k = map(o).get("kG"); // kG at horizontal; a repeat that never fell (near vertical) is left out
            assertNotNull(k);
            assertEquals(1.2, num(k), 0.15);
            compared++;
        }
        assertTrue(compared >= 1);
        p.remove("calibration");
        p.put("calibration", Json.obj("zeroTicks", 100.0, "topTicks", 3100.0));
        p.remove("limits");
        try {
            start("HOLD_PROBE", p);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("Horizontal"));
        }
    }

    @Test
    public void checksOnAFlywheelSpinItAndSkipThePositionChecks() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.top = 1e12;
        io.x = 1e6;
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Launcher", "motors",
                Arrays.asList(Json.obj("name", "launcher", "direction", "FORWARD", "encoder", true)));
        TestProcedure t = start("CHECKS", p);
        assertEquals(TestProcedure.DONE, run(t, 3000));
        Map<String, Object> r = t.result();
        assertEquals("pass", check(r, "encoderAlive").get("result"));
        assertEquals("pass", check(r, "direction").get("result"));
        assertEquals("pass", check(r, "stall").get("result"));
        assertEquals("skip", check(r, "softLimits").get("result"));
        assertEquals("skip", check(r, "homing").get("result"));
        assertEquals("skip", check(r, "followerDirection").get("result"));
        assertEnded();
    }

    // ------------------------------------------------------------------------------------------------ RAMP and STEP

    @Test
    public void rampGoesForwardThenReverseInsideTheCap() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.x = 1500;
        TestProcedure t = start("RAMP", turret(1));
        assertEquals(TestProcedure.DONE, run(t, 2000));
        boolean fwd = false, rev = false, revBeforeFwd = false;
        for (double[] pw : io.powerLog) {
            if (pw[0] > 0) fwd = true;
            if (pw[0] < 0) {
                rev = true;
                if (!fwd) revBeforeFwd = true;
            }
        }
        assertTrue(fwd && rev && !revBeforeFwd);
        assertTrue(io.maxAbsPower <= TuneLimits.DEFAULT_POWER_CAP + 1e-12);
        assertTrue(io.maxX < 2900 + 30 && io.minX > 90 - 30);
        Map<String, Object> f = map(t.result().get("forward"));
        assertNotNull(f.get("ended"));
        assertEnded();
    }

    @Test
    public void aSlowRampHasTimeToFinish() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.kV = 0.02; // slow, so the ramp reaches the cap before the soft limits
        io.x = 1500;
        Map<String, Object> p = turret(1);
        p.remove("limits");
        TestProcedure t = start("RAMP", with(p, "voltsPerS", 1.0));
        assertEquals(TestProcedure.DONE, run(t, 3000));
        Map<String, Object> r = t.result();
        assertEquals("power cap", map(r.get("forward")).get("ended"));
        assertTrue(num(r.get("durationS")) > TuneLimits.DEFAULT_TIME_CAP_S);
    }

    @Test
    public void aStepLongerThanItsTimeCapIsRefused() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1500;
        try {
            start("STEP", with(lift(1), "durationS", 5.0));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("time cap"));
        }
        assertEnded();
    }

    @Test
    public void stepIsLoweredSoThePredictedTravelStaysInside() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 2400;
        TestProcedure t = start("STEP", with(lift(1), "volts", 4.0, "gains", plantGains(0, 0)));
        assertEquals(TestProcedure.DONE, run(t, 1000));
        Map<String, Object> r = t.result();
        assertEquals(Boolean.TRUE, r.get("reduced"));
        assertTrue(num(r.get("volts")) < 4);
        assertTrue(String.valueOf(r.get("note")).contains("40%"));
        assertTrue(io.maxX <= 2800 + 30);
    }

    // ------------------------------------------------------------------------------------------------ SETPOINT RUN

    @Test
    public void setpointRunReachesEachSetpointWithLiveGains() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        // a feasible profile at the 0.6 cap: 0.4 V per in/s × 8 in/s + 0.05 × 30 + kG + kS = 6.15 V < 7.56 V
        Map<String, Object> p = with(lift(1), "gains", plantGains(3, 0.1), "profile",
                Json.obj("maxVelocity", 8.0, "maxAcceleration", 30.0), "setpoints", Arrays.asList(10.0, 20.0),
                "tolerance", 0.5, "limits", Json.obj("min", 1.0, "max", 28.0, "powerCap", 0.6));
        TestProcedure t = start("SETPOINT_RUN", p);
        run(t, 20);
        // a live kP edit during the run
        Map<String, Object> tgt = Json.obj("id", "kP", "path", "Lift/kP", "kind", "topic", "applies", "immediate");
        Map<String, Object> a = tests.apply(tgt, 4.0);
        assertNull(a.get("error"));
        assertEquals(3.0, num(a.get("before")), 0);
        assertEquals(4.0, num(a.get("readBack")), 0);
        assertEquals(4.0, tests.sessionGains("Lift").kP(), 0);
        assertEquals(4.0, num(tests.read(tgt).get("readBack")), 0);
        int end = run(t, 2000);
        assertEquals(String.valueOf(t.result()), TestProcedure.DONE, end);
        List<?> steps = (List<?>) t.result().get("steps");
        assertEquals(2, steps.size());
        for (Object o : steps) {
            Map<String, Object> s = map(o);
            assertEquals(Boolean.TRUE, s.get("reached"));
            assertTrue(Math.abs(num(s.get("finalError"))) < 0.5);
        }
        assertEquals(2000, io.x, 60);
        assertEnded();
    }

    @Test
    public void setpointRunOnAFlywheelMeasuresASpinDownsOvershootBelowTheLowerSpeed() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.kG = 0;
        io.top = 1e12;
        io.x = 1e6;
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Launcher", "motors",
                Arrays.asList(Json.obj("name", "launcher", "direction", "FORWARD", "encoder", true)), "units", "ticks",
                "gains", Json.obj("kP", 0.002, "kI", 0.0, "kD", 0.0, "kS", 0.25, "kV", 0.004, "kA", 0.0005, "kG", 0.0),
                "setpoints", Arrays.asList(800.0, 400.0), "holdS", 0.5);
        TestProcedure t = start("SETPOINT_RUN", p);
        assertEquals(String.valueOf(t.result()), TestProcedure.DONE, run(t, 20000));
        List<?> steps = (List<?>) t.result().get("steps");
        assertEquals(2, steps.size());
        Map<String, Object> down = map(steps.get(1));
        assertEquals(Boolean.TRUE, down.get("reached"));
        // the speed it started from (about 800) is not an overshoot of the lower setpoint
        assertTrue(String.valueOf(down), num(down.get("overshoot")) < 40);
        assertEnded();
    }

    @Test
    public void trackingStopsWhenTheErrorKeepsGrowing() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1000;
        io.stuck = true; // binding: it never follows
        Map<String, Object> g = Json.obj("kP", 0.2, "kG", 1.2);
        TestProcedure t = start("SETPOINT_RUN", with(lift(1), "gains", g, "profile",
                Json.obj("maxVelocity", 5.0, "maxAcceleration", 20.0), "setpoint", 20.0, "tolerance", 0.3));
        assertEquals(TestProcedure.FAULT, run(t, 500));
        assertTrue(String.valueOf(t.result().get("error")), String.valueOf(t.result().get("error"))
                .contains("not following"));
        assertEnded();
    }

    @Test
    public void trackingStopsWhenTheMechanismMovesAgainstTheReference() throws Exception {
        io = new FakeTuneIO(1);
        tests = new MechanismTests(io);
        io.x = 1500;
        io.effect[0] = -1; // reversed: positive power drives it down
        TestProcedure t = start("SETPOINT_RUN", with(lift(1), "gains", plantGains(2, 0), "profile",
                Json.obj("maxVelocity", 10.0, "maxAcceleration", 40.0), "setpoint", 25.0));
        assertEquals(TestProcedure.FAULT, run(t, 300));
        assertTrue(String.valueOf(t.result().get("error")), String.valueOf(t.result().get("error"))
                .contains("opposite way"));
        assertTrue(io.minX > 1500 - 400);
    }

    // ------------------------------------------------------------------------------------------------ apply and read

    @Test
    public void applyRefusesBadGainsAndNonGainValuesWhileRunning() throws Exception {
        Map<String, Object> kg = Json.obj("id", "kCos", "kind", "topic");
        assertEquals("kG", MechanismTests.gainId(kg));
        assertNull(MechanismTests.gainId(Json.obj("id", "kP", "path", "a.B.kP", "kind", "staticField")));
        Map<String, Object> a = tests.apply(Json.obj("id", "kG", "valid", Json.obj("min", 0.0, "max", 5.0)), 9.0);
        assertTrue(String.valueOf(a.get("error")).contains("at most"));
        a = tests.apply(Json.obj("id", "kG"), Double.NaN);
        assertTrue(String.valueOf(a.get("error")).contains("must be a number"));
        a = tests.apply(Json.obj("id", "kG"), 0.7);
        assertNull(a.get("error"));
        assertEquals("immediate", a.get("applies"));
        assertEquals(0.7, tests.sessionGains("Mechanism").kG(), 0);
        // a team field goes through TargetAccess, refused while a test runs
        String path = "com.kinetic.tuning.KineticTestRunnerTest.Gains.kV";
        Map<String, Object> field = Json.obj("id", "kV", "path", path, "kind", "staticField", "applies", "nextInit");
        TestProcedure t = start("SWEEP", lift(1));
        assertTrue(String.valueOf(tests.apply(field, 0.03).get("error")).contains("Stop the running test"));
        t.stopOutputs();
        a = tests.apply(field, 0.03);
        assertNull(a.get("error"));
        assertEquals("nextInit", a.get("applies"));
        assertEquals(0.03, KineticTestRunnerTest.Gains.kV, 0);
        KineticTestRunnerTest.Gains.kV = 0.01;
    }

    // ------------------------------------------------------------------------------------------------ through the runner

    static Map<String, Object> mech() {
        return Json.obj("kind", "mechanism", "group", "Lift");
    }

    void loops(KineticTestRunner r, int n) {
        for (int i = 0; i < n; i++) {
            r.heartbeat(true);
            r.step();
            io.step(DT);
        }
    }

    @Test
    public void eightColumnRowsStayWithinTheBudget() throws Exception {
        io = new FakeTuneIO(1);
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        KineticTestRunner r = KineticTestRunner.forMechanism(io, "Kinetic Mechanism Tuning", null);
        r.attach(sink);
        r.start("SWEEP", mech(), lift(1));
        loops(r, 120);
        r.stop("Done.");
        assertEquals(8, r.samples().columnCount());
        assertEquals(12000, r.samples().rowCapacity());
        assertEquals(SampleBuffer.CAPACITY, r.samples().rowCapacity() * r.samples().columnCount());
        int rows = 0;
        for (Map<String, Object> c : sink.of("testSamples")) {
            if (num(c.get("seq")) == 0) assertEquals(Arrays.asList(MechanismTests.COLUMNS), c.get("columns"));
            for (Object row : (List<?>) c.get("rows")) {
                assertEquals(8, ((List<?>) row).size());
                rows++;
            }
        }
        assertTrue(rows >= 120);
        assertEquals("mechanism", r.targetKind());
        try {
            r.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "a.B#c"));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("drive targets only"));
        }
    }

    @Test
    public void theRunnerGuardsAMechanismTest() throws Exception {
        io = new FakeTuneIO(1);
        io.kG = 0;
        io.x = 1500;
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        KineticTestRunner r = KineticTestRunner.forMechanism(io, null, null);
        r.attach(sink);
        // battery below 12.0 V refuses a powered test (and restores what start prepared); SWEEP still runs
        io.battery = 11.8;
        try {
            r.start("RAMP", mech(), turret(1));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("12.0 V"));
        }
        assertEquals(1, io.restoreCalls);
        r.start("SWEEP", mech(), turret(1));
        r.stop("x");
        io.battery = 12.6;
        // heartbeat loss stops within 250 ms
        r.start("RAMP", mech(), turret(1));
        loops(r, 10);
        for (int i = 0; i < 30 && r.running(); i++) {
            r.step();
            io.step(DT);
        }
        assertFalse(r.running());
        assertEquals(KineticTestRunner.CONNECTION_LOST, sink.last("testResult").get("message"));
        assertEquals(0, io.power[0], 0);
        // releasing hold-to-run stops it
        r.start("RAMP", mech(), turret(1));
        loops(r, 5);
        r.heartbeat(false);
        assertFalse(r.running());
        assertEquals(KineticTestRunner.RELEASED, sink.last("testResult").get("message"));
        // the same test twice at once is refused
        r.start("RAMP", mech(), turret(1));
        try {
            r.start("RAMP", mech(), turret(1));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("already running"));
        }
        r.stopNow("The OpMode stopped.");
        assertEquals(0, io.power[0], 0);
        assertFalse(io.prepared[0]);
    }

    @Test
    public void aNonFinitePowerIsNeverSentAndStopsTheTest() throws Exception {
        io = new FakeTuneIO(2);
        KineticTestRunner.GuardedTuneIO g = new KineticTestRunner.GuardedTuneIO(io, 2);
        io.bind(MechanismTests.channels(lift(2)));
        g.setPower(0, 0.3);
        g.setPower(1, 0.3);
        g.setPower(1, Double.NaN);
        assertFalse(io.sawNonFinite);
        assertEquals(0, io.power[0], 0);
        assertEquals(0, io.power[1], 0);
        assertTrue(g.take().contains("not a finite number"));
        assertNull(g.take());

        io = new FakeTuneIO(1);
        io.kG = 0;
        io.x = 1500;
        KineticTestRunner.MechanismFamily fam = new KineticTestRunner.MechanismFamily(io);
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        KineticTestRunner r = new KineticTestRunner(fam, null, null);
        r.attach(sink);
        r.start("RAMP", mech(), turret(1));
        loops(r, 5);
        fam.devices.last.setPower(0, Double.POSITIVE_INFINITY); // a bad power reaches the IO between steps
        loops(r, 1);
        assertFalse(r.running());
        assertEquals(KineticTestRunner.FAULT, sink.last("testProgress").get("state"));
        assertTrue(String.valueOf(sink.last("testResult").get("message")).contains("not a finite number"));
        assertFalse(io.sawNonFinite);
        assertEquals(1, io.restoreCalls);
    }

    @Test
    public void aPowerGuardTripStopsTheTestAndReportsTheFault() throws Exception {
        io = new FakeTuneIO(1);
        io.kG = 0;
        io.x = 1500;
        KineticTestRunnerTest.Hubs hubs = new KineticTestRunnerTest.Hubs();
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        KineticTestRunner r = KineticTestRunner.forMechanism(io, "Kinetic Mechanism Tuning", hubs);
        r.attach(sink);
        r.start("RAMP", mech(), turret(1));
        loops(r, 20);
        hubs.volts = 8.6;
        for (int i = 0; i < 40 && r.running(); i++) loops(r, 1);
        assertFalse(r.running());
        assertEquals(0, io.power[0], 0);
        Map<String, Object> res = sink.last("testResult");
        assertEquals("brownout", map(res.get("fault")).get("kind"));
        assertEquals("brownout", map(sink.last("testProgress").get("fault")).get("kind"));
        assertNotNull(r.fault());
        hubs.volts = 12.6;
        try {
            r.start("RAMP", mech(), turret(1));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("latched"));
        }
        r.clearFault();
        r.start("RAMP", mech(), turret(1));
        assertTrue(r.running());
        r.stop("x");
    }

    @Test
    public void competitionModeRefusesEveryTest() throws Exception {
        Kinetic.competitionMode(true);
        try {
            tests.create("SWEEP");
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("competition mode"));
        } finally {
            Kinetic.competitionMode(false);
        }
    }
}
