package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeFlywheelIO;
import com.kinetic.tuning.fakes.FakeTuneIO;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The flywheel and roller tests: MAX_SPEED,
 * EXERCISE, BURST, and COAST moved from RESERVED to KINDS, with their guards (the mentor's power cap and "on blocks" for
 * MAX_SPEED and BURST, the power cap, the time cap, the type), FLOAT during the tests and the team's zero-power behavior
 * restored after, BURST's dip count with per-ball markers in aux2 and its motor, servo, and hand feeders, on a fake
 * flywheel ({@link FakeFlywheelIO}) with an injected clock.
 */
public class MechanismFlywheelTestsTest {
    static final double DT = 0.01;

    FakeFlywheelIO io;
    MechanismTests tests;
    final List<double[]> rows = new ArrayList<double[]>();

    @Before
    public void setUp() {
        io = new FakeFlywheelIO(1);
        tests = new MechanismTests(io);
        Kinetic.competitionMode(false);
        // these tests use mentor caps above the Kinetic default output cap (0.6): a team that set maxPower(1.0)
        Kinetic.tuning.maxPower(1.0);
    }

    @After
    public void tearDown() {
        TuneLimits.setTeamMax(Double.NaN);
    }

    // ------------------------------------------------------------------------------------------------ params

    /** A one-motor flywheel in ticks (ticksPerUnit 1), named {@code name}. */
    static Map<String, Object> flywheel(String name) {
        List<Object> m = new ArrayList<Object>();
        m.add(Json.obj("name", "m0", "direction", "FORWARD", "encoder", true));
        return Json.obj("type", "flywheel", "name", name, "motors", m, "units", "ticks");
    }

    /** Gains matching the fake wheel (volts per tick/s). */
    static Map<String, Object> gains() {
        return Json.obj("kP", 0.01, "kI", 0.0, "kD", 0.0, "kS", 0.3, "kV", 0.004, "kA", 0.0);
    }

    /** The mentor's cap and "on blocks" confirmed. */
    static Map<String, Object> mentor(Map<String, Object> p, double cap) {
        p.put("limits", Json.obj("powerCap", cap));
        p.put("onBlocks", Boolean.TRUE);
        return p;
    }

    static Map<String, Object> with(Map<String, Object> p, Object... kv) {
        for (int i = 0; i + 1 < kv.length; i += 2) p.put(String.valueOf(kv[i]), kv[i + 1]);
        return p;
    }

    TestProcedure start(String kind, Map<String, Object> params) throws Exception {
        TestProcedure p = tests.create(kind);
        p.start(params, io.now);
        return p;
    }

    /** Steps until the procedure ends or {@code maxLoops} pass, keeping every row; returns the last step result. */
    int run(TestProcedure p, int maxLoops) {
        int r = TestProcedure.RUNNING;
        double[] row = new double[8];
        for (int i = 0; i < maxLoops; i++) {
            r = p.step(io.now);
            if (p.row(row) == 8) rows.add(row.clone());
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return r;
    }

    static double num(Object o) {
        return ((Number) o).doubleValue();
    }

    void refused(String kind, Map<String, Object> params, String part) {
        try {
            start(kind, params);
            fail(kind + " should refuse");
        } catch (Exception e) {
            assertTrue(e.getMessage(), e.getMessage().contains(part));
        }
        assertFalse(tests.busy());
    }

    void assertEnded() {
        assertEquals(1, io.restoreCalls);
        for (double p : io.power) assertEquals(0, p, 0);
        for (boolean b : io.prepared) assertFalse(b);
        assertFalse(io.sawNonFinite);
    }

    /** True when some row's aux2 equals {@code v}. */
    boolean aux2Has(double v) {
        for (double[] r : rows) if (r[7] == v) return true;
        return false;
    }

    // ------------------------------------------------------------------------------------------------ kinds

    @Test
    public void thePhase2KindsMovedFromReservedToKinds() throws Exception {
        assertEquals(12, MechanismTests.KINDS.size());
        assertEquals(Arrays.asList("SWEEP", "JOG", "NUDGE", "HOLD_PROBE", "RAMP", "STEP", "SETPOINT_RUN", "CHECKS"),
                MechanismTests.KINDS.subList(0, 8));
        for (String k : new String[] {"MAX_SPEED", "EXERCISE", "BURST", "COAST"}) {
            assertTrue(k, MechanismTests.isKind(k));
            assertFalse(k, MechanismTests.RESERVED.contains(k));
            TestProcedure p = tests.create(k);
            assertNotNull(k, p);
            p.stopOutputs(); // never started: nothing to restore
            assertFalse(tests.busy());
        }
        assertTrue(MechanismTests.RESERVED.isEmpty());
    }

    @Test
    public void theFlywheelTestsRefuseTheWrongMechanismType() throws Exception {
        Map<String, Object> lift = MechanismTestsTest.lift(1);
        refused("COAST", lift, "runs on a flywheel or a roller");
        Map<String, Object> roller = with(flywheel("Intake"), "type", "roller");
        refused("BURST", mentor(roller, 0.8), "runs on a flywheel;");
        roller = with(flywheel("Intake"), "type", "roller", "gains", gains(), "setpoint", 1000.0);
        refused("EXERCISE", roller, "runs on a flywheel;");
    }

    // ------------------------------------------------------------------------------------------------ MAX SPEED

    @Test
    public void maxSpeedNeedsTheMentorCapAndOnBlocks() throws Exception {
        refused("MAX_SPEED", flywheel("Shooter"), "mentor power setting");
        Map<String, Object> p = with(flywheel("Shooter"), "limits", Json.obj("powerCap", 0.9));
        refused("MAX_SPEED", p, "on blocks");
        refused("MAX_SPEED", with(mentor(flywheel("Shooter"), 0.5), "power", 0.6), "at most the power cap");
        refused("MAX_SPEED", with(mentor(flywheel("Shooter"), 0.5), "durationS", 9.0), "durationS must be");
        assertEquals(0, io.restoreCalls); // refused before any hardware was touched
    }

    @Test
    public void maxSpeedRunsAtTheCapToASteadySpeedInFloatThenRestores() throws Exception {
        io.floatBefore[0] = false; // the team's code left BRAKE
        TestProcedure p = start("MAX_SPEED", mentor(flywheel("Shooter"), 0.8));
        assertTrue(p.powered());
        assertEquals("FLOAT", io.zeroPowerBehavior(0));
        assertEquals(TestProcedure.DONE, run(p, 1000));
        Map<String, Object> r = p.result();
        assertEquals(Boolean.TRUE, r.get("reachedSteady"));
        double steady = num(r.get("steadyTps"));
        double expect = (0.8 * 12.6 - io.kS) / io.kV;
        assertEquals(expect, steady, 0.03 * expect);
        assertTrue(num(r.get("peakTps")) >= steady - 1);
        assertEquals(12.6, num(r.get("batteryVolts")), 1e-9);
        assertTrue(num(r.get("timeToSteadyS")) < MechanismTests.MAX_SPEED_DEFAULT_S);
        assertEquals(0.8, io.maxWheelPower, 1e-9);
        assertEquals(0.8 * 12.6, rows.get(5)[7], 1e-6); // aux2 = commanded volts
        assertEquals(1.0, rows.get(5)[6], 0); // aux1 = SPIN
        assertTrue(io.v < 0.5 * steady); // coasted down before the restore
        assertEnded();
        assertEquals("BRAKE", io.zeroPowerBehavior(0)); // the team's behavior is back
    }

    @Test
    public void maxSpeedStopsAtItsDurationWhenTheSpeedNeverSettles() throws Exception {
        io.kA = 0.02; // a heavy wheel: 5 s time constant
        TestProcedure p = start("MAX_SPEED", with(mentor(flywheel("Shooter"), 0.6), "durationS", 1.0));
        assertEquals(TestProcedure.DONE, run(p, 2000));
        Map<String, Object> r = p.result();
        assertEquals(Boolean.FALSE, r.get("reachedSteady"));
        assertNull(r.get("steadyTps"));
        assertTrue(num(r.get("durationS")) < 1.0 + MechanismTests.SPIN_DOWN_S + 0.2);
        assertEnded();
    }

    // ------------------------------------------------------------------------------------------------ COAST

    @Test
    public void coastCutsThePowerInFloatAndRestoresTheTeamsBehavior() throws Exception {
        for (boolean teamFloat : new boolean[] {false, true}) {
            setUp();
            io.floatBefore[0] = teamFloat;
            TestProcedure p = start("COAST", with(flywheel("Shooter"), "volts", 4.0));
            assertEquals(TestProcedure.DONE, run(p, 2000));
            Map<String, Object> r = p.result();
            double cut = num(r.get("cutTps"));
            assertEquals((4.0 - io.kS) / io.kV, cut, 0.05 * cut);
            assertEquals(Boolean.TRUE, r.get("stopped"));
            assertTrue(num(r.get("stopTimeS")) > 0);
            assertEquals(4.0, num(r.get("volts")), 1e-9);
            // the coast rows: zero volts in aux2 and a falling speed
            int coastRows = 0;
            for (double[] row : rows) {
                if (row[6] == 2) {
                    coastRows++;
                    assertEquals(0, row[7], 0);
                    assertEquals(0, row[1], 0);
                }
            }
            assertTrue("coast rows " + coastRows, coastRows > 10);
            assertFalse(io.floatLog.contains("0:BRAKE"));
            assertEnded();
            String team = teamFloat ? "FLOAT" : "BRAKE";
            assertEquals(team, io.zeroPowerBehavior(0));
            assertEquals(team, r.get("zeroPowerAfter"));
        }
    }

    @Test
    public void coastKeepsItsVoltsUnderThePowerCap() throws Exception {
        TestProcedure p = start("COAST", with(flywheel("Shooter"), "volts", 12.0));
        assertEquals(TestProcedure.DONE, run(p, 2000));
        assertEquals(TuneLimits.DEFAULT_POWER_CAP * 12.6, num(p.result().get("volts")), 1e-6);
        assertTrue(io.maxWheelPower <= TuneLimits.DEFAULT_POWER_CAP + 1e-9);
        refused("COAST", with(flywheel("Shooter"), "volts", 13.0), "at most 12");
    }

    @Test
    public void coastFailsWhenTheWheelDoesNotSpin() throws Exception {
        io.stuck = true;
        TestProcedure p = start("COAST", with(flywheel("Shooter"), "volts", 4.0));
        assertEquals(TestProcedure.FAULT, run(p, 2000));
        String err = String.valueOf(p.result().get("error"));
        assertTrue(err, err.contains("stalled") || err.contains("did not spin up"));
        assertEnded();
    }

    // ------------------------------------------------------------------------------------------------ EXERCISE

    @Test
    public void exerciseNeedsGainsAndThreeSpeeds() throws Exception {
        refused("EXERCISE", with(flywheel("Shooter"), "setpoint", 1000.0), "kV and kP are both 0");
        refused("EXERCISE", with(flywheel("Shooter"), "gains", gains()), "needs speeds");
        refused("EXERCISE", with(flywheel("Shooter"), "gains", gains(), "speeds", Arrays.asList(500.0, 900.0)),
                "exactly three speeds");
    }

    @Test
    public void exerciseRunsThePatternAndTimesEveryStep() throws Exception {
        Map<String, Object> p0 = with(flywheel("Shooter"), "gains", gains(), "speeds", Arrays.asList(1500.0, 900.0,
                1200.0), "rampS", 1.0, "coastS", 0.5, "holdS", 1.0, "limits", Json.obj("powerCap", 0.9));
        TestProcedure p = start("EXERCISE", p0);
        assertEquals(TestProcedure.DONE, run(p, 5000));
        Map<String, Object> r = p.result();
        assertEquals(Arrays.asList(900.0, 1200.0, 1500.0), r.get("speeds"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> steps = (List<Map<String, Object>>) r.get("steps");
        assertEquals(MechanismTests.Exercise.ORDER.length, steps.size());
        double[] expected = {900, 1200, 1500, 900, 1500, 1200, 900};
        for (int i = 0; i < steps.size(); i++) {
            Map<String, Object> s = steps.get(i);
            assertEquals(expected[i], num(s.get("setpoint")), 0);
            assertEquals("step " + i, Boolean.TRUE, s.get("reached"));
            assertTrue("step " + i + " error " + s.get("finalError"), Math.abs(num(s.get("finalError"))) < 0.05
                    * expected[i]);
        }
        // the phases in order: ramp up, coast, ramp down, the steps, then the spin-down
        List<Integer> phases = new ArrayList<Integer>();
        for (double[] row : rows) {
            int ph = (int) row[6];
            if (phases.isEmpty() || phases.get(phases.size() - 1) != ph) phases.add(ph);
        }
        assertEquals(Arrays.asList(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20), phases);
        assertTrue(aux2Has(1500.0)); // aux2 = the reference (raw ticks/s)
        assertTrue(io.maxWheelPower <= 0.9 + 1e-9);
        assertNotNull(r.get("gains"));
        assertEnded();
    }

    // ------------------------------------------------------------------------------------------------ BURST

    static Map<String, Object> burst(String name, Object feeder) {
        Map<String, Object> p = mentor(with(flywheel(name), "gains", gains(), "setpoint", 1500.0, "balls", 3.0,
                "intervalS", 0.8), 0.9);
        if (feeder != null) p.put("feeder", feeder);
        return p;
    }

    @Test
    public void burstNeedsTheMentorCapOnBlocksAndASetpoint() throws Exception {
        Map<String, Object> p = with(flywheel("Shooter"), "gains", gains(), "setpoint", 1500.0);
        refused("BURST", p, "mentor power setting");
        p.put("limits", Json.obj("powerCap", 0.9));
        refused("BURST", p, "on blocks");
        refused("BURST", with(burst("Shooter", null), "balls", 2.5), "whole number");
        refused("BURST", with(burst("Shooter", null), "balls", 21.0), "whole number");
        Map<String, Object> q = burst("Shooter", null);
        q.remove("setpoint");
        refused("BURST", q, "needs setpoint");
        refused("BURST", with(burst("Shooter", null), "setpoint", 0.0), "needs setpoint");
        refused("BURST", burst("Shooter", Json.obj("kind", "motor", "name", "m0")), "also one of the mechanism's motors");
        refused("BURST", burst("Shooter", Json.obj("kind", "belt", "name", "f")), "motor, servo, or hand");
        refused("BURST", burst("Shooter", Json.obj("kind", "motor", "name", "feed", "pulseS", 0.9)), "pulseS");
    }

    @Test
    public void aHandFeederNeedsNoDeviceName() throws Exception {
        TestProcedure p = start("BURST", burst("Shooter", Json.obj("kind", "hand")));
        assertEquals(-1, io.feederCh); // nothing extra is bound
        assertEquals(TestProcedure.DONE, run(p, 3000));
        assertEquals("hand", p.result().get("feeder"));
        assertEnded();
    }

    @Test
    public void burstWithAFeederMotorCountsEveryDipAndMarksEachBall() throws Exception {
        TestProcedure p = start("BURST", burst("Shooter", Json.obj("kind", "motor", "name", "feed", "power", 0.7)));
        assertEquals(1, io.feederCh);
        assertEquals("feed", io.channels.motor(1));
        assertTrue(io.prepared[1]);
        assertEquals(TestProcedure.DONE, run(p, 3000));
        Map<String, Object> r = p.result();
        assertEquals(3.0, num(r.get("fed")), 0);
        assertEquals(3.0, num(r.get("counted")), 0);
        assertEquals("motor", r.get("feeder"));
        assertEquals(0.7, io.maxFeederPower, 1e-9);
        assertTrue(io.maxWheelPower <= 0.9 + 1e-9);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> balls = (List<Map<String, Object>>) r.get("perBall");
        assertEquals(3, balls.size());
        for (Map<String, Object> b : balls) {
            double dip = num(b.get("dipPct"));
            assertTrue("dip " + dip, dip > 10 && dip < 30); // the fake takes 20% per piece
            assertNotNull(b.get("recoveryS"));
            assertTrue(num(b.get("entryTps")) > num(b.get("minTps")));
        }
        assertNull(balls.get(0).get("intervalS"));
        assertEquals(0.8, num(balls.get(1).get("intervalS")), 0.03);
        assertEquals(1 / 0.8, num(r.get("shotsPerSecond")), 0.05);
        assertTrue(num(r.get("worstDipPct")) >= num(r.get("meanDipPct")));
        assertTrue(num(r.get("timeToFirstShotS")) > num(r.get("timeToBandS")));
        assertNotNull(r.get("firstShotOvershootPct"));
        @SuppressWarnings("unchecked")
        Map<String, Object> band = (Map<String, Object>) r.get("suggestedBand");
        assertTrue(num(band.get("belowFrac")) >= 0.02 && num(band.get("aboveFrac")) <= 0.15);
        for (int k = 1; k <= 3; k++) {
            assertTrue("feed marker " + k, aux2Has(k));
            assertTrue("dip marker " + k, aux2Has(-k));
        }
        assertEnded();
        assertEquals(3, tests.lastBurst("Shooter").fed);
        assertEquals(3, tests.lastBurst("Shooter").dips);
    }

    /** A wheel that shoots in reverse: the same numbers as forward, with negative speeds. */
    @Test
    @SuppressWarnings("unchecked")
    public void burstAtANegativeShotSpeedMeasuresTheSameDips() throws Exception {
        Object feeder = Json.obj("kind", "motor", "name", "feed");
        TestProcedure p = start("BURST", burst("Shooter", feeder));
        assertEquals(TestProcedure.DONE, run(p, 3000));
        Map<String, Object> f = p.result();
        rows.clear();
        io = new FakeFlywheelIO(1);
        tests = new MechanismTests(io);
        p = start("BURST", with(burst("Shooter", feeder), "setpoint", -1500.0));
        assertEquals(TestProcedure.DONE, run(p, 3000));
        Map<String, Object> r = p.result();
        assertEquals(-1500.0, num(r.get("setpoint")), 0);
        assertEquals(-1500.0, num(r.get("setpointTps")), 0);
        assertEquals(3.0, num(r.get("counted")), 0);
        for (String k : new String[]{"timeToBandS", "timeToFirstShotS", "meanDipPct", "worstDipPct", "shotsPerSecond",
                "firstShotOvershootPct"}) {
            assertEquals(k, num(f.get(k)), num(r.get(k)), 1e-6);
        }
        assertEquals(f.get("suggestedBand"), r.get("suggestedBand"));
        Map<String, Object> a = ((List<Map<String, Object>>) f.get("perBall")).get(1);
        Map<String, Object> b = ((List<Map<String, Object>>) r.get("perBall")).get(1);
        assertEquals(-num(a.get("minTps")), num(b.get("minTps")), 1e-6);
        assertEquals(-num(a.get("entryTps")), num(b.get("entryTps")), 1e-6);
        assertEquals(num(a.get("recoveryS")), num(b.get("recoveryS")), 1e-6);
        assertTrue(io.maxWheelPower <= 0.9 + 1e-9);
        for (int k = 1; k <= 3; k++) assertTrue("dip marker " + k, aux2Has(-k));
        assertEnded();
    }


    @Test
    public void burstFedByHandCountsTheDipsTheStudentMakes() throws Exception {
        TestProcedure p = start("BURST", burst("Shooter", null));
        int fedByHand = 0;
        double[] row = new double[8];
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < 3000 && r == TestProcedure.RUNNING; i++) {
            r = p.step(io.now);
            if (p.row(row) == 8 && row[7] > 0) {
                io.feed(); // the progress card said "feed ball k now"
                fedByHand++;
            }
            io.step(DT);
        }
        assertEquals(TestProcedure.DONE, r);
        assertEquals(3, fedByHand);
        Map<String, Object> res = p.result();
        assertEquals("hand", res.get("feeder"));
        assertEquals(3.0, num(res.get("counted")), 0);
        assertEnded();
    }

    @Test
    public void aFeedJamCountsFewerDipsThanFeeds() throws Exception {
        io.jam = true;
        TestProcedure p = start("BURST", burst("Shooter", Json.obj("kind", "motor", "name", "feed")));
        assertEquals(TestProcedure.DONE, run(p, 3000));
        assertEquals(3.0, num(p.result().get("fed")), 0);
        assertEquals(0.0, num(p.result().get("counted")), 0);
        assertEnded();
    }

    @Test
    public void theTeamOutputCapAlsoLimitsTheFeederMotor() throws Exception {
        Kinetic.tuning.maxPower(0.5);
        TestProcedure p = start("BURST", burst("Shooter", Json.obj("kind", "motor", "name", "feed", "power", 0.7)));
        run(p, 3000);
        assertTrue(io.maxFeederPower > 0);
        assertEquals(0.5, io.maxFeederPower, 1e-9);
    }

    @Test
    public void burstWithAFeederServoPulsesItAndLeavesItAtRest() throws Exception {
        TestProcedure p = start("BURST", burst("Shooter", Json.obj("kind", "servo", "name", "gate", "feedPosition", 0.8,
                "restPosition", 0.2)));
        assertEquals(TestProcedure.DONE, run(p, 3000));
        assertEquals(3.0, num(p.result().get("counted")), 0);
        int feeds = 0;
        for (double d : io.servoLog) if (d == 0.8) feeds++;
        assertEquals(3, feeds);
        assertEquals(0.2, io.servoLog.get(io.servoLog.size() - 1), 0);
        assertEnded();

        setUp();
        io.hasFeederServo = false;
        refused("BURST", burst("Shooter", Json.obj("kind", "servo", "name", "gate")), "No servo named gate");
    }

    @Test
    public void aStopDuringABurstZeroesTheFeederAndRecordsNothing() throws Exception {
        TestProcedure p = start("BURST", burst("Stopped", Json.obj("kind", "motor", "name", "feed")));
        boolean feeding = false;
        for (int i = 0; i < 3000 && !feeding; i++) {
            p.step(io.now);
            feeding = io.power[io.feederCh] != 0;
            io.step(DT);
        }
        assertTrue(feeding);
        p.stopOutputs();
        assertEquals(TestProcedure.FAULT, p.step(io.now));
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
        assertEnded();
        assertNull(tests.lastBurst("Stopped"));
    }

    @Test
    public void burstFailsWhenTheWheelCannotReachTheBand() throws Exception {
        Map<String, Object> p0 = with(burst("Shooter", null), "setpoint", 4000.0, "spinUpS", 1.5);
        TestProcedure p = start("BURST", p0);
        assertEquals(TestProcedure.FAULT, run(p, 3000));
        String err = String.valueOf(p.result().get("error"));
        assertTrue(err, err.contains("did not hold 4000"));
        assertEnded();
        assertNull(tests.lastBurst("Shooter"));
    }

    // ------------------------------------------------------------------------------------------------ time caps

    @Test
    public void everyFlywheelTestHasATimeCapInsideTheRunnersBackstop() throws Exception {
        Map<String, Map<String, Object>> runs = new java.util.LinkedHashMap<String, Map<String, Object>>();
        runs.put("MAX_SPEED", mentor(flywheel("Shooter"), 0.8));
        runs.put("COAST", flywheel("Shooter"));
        runs.put("EXERCISE", with(flywheel("Shooter"), "gains", gains(), "setpoint", 1500.0, "rampS", 10.0, "holdS",
                5.0));
        runs.put("BURST", with(burst("Shooter", null), "balls", 20.0, "intervalS", 5.0, "spinUpS", 10.0));
        for (Map.Entry<String, Map<String, Object>> e : runs.entrySet()) {
            setUp();
            MechanismTests.Proc p = (MechanismTests.Proc) start(e.getKey(), e.getValue());
            assertTrue(e.getKey() + " " + p.timeoutS, p.timeoutS > 0
                    && p.timeoutS <= MechanismTests.LONGEST_DEFAULT_TIMEOUT_S);
            p.stopOutputs();
        }
        // BURST: its spin-up and settle, the feeds, plus 3 s, plus the spin-down
        setUp();
        MechanismTests.Proc b = (MechanismTests.Proc) start("BURST", burst("Shooter", null));
        assertEquals(5 + MechanismTests.BURST_SETTLE_S + 3 * 0.8 + MechanismTests.BURST_TAIL_S
                + MechanismTests.SPIN_DOWN_S, b.timeoutS, 1e-9);
        b.stopOutputs();
    }

    @Test
    public void aFlywheelTestOnAnIoWithoutExtrasStillRuns() throws Exception {
        FakeTuneIO plain = new FakeTuneIO();
        plain.top = 1e12;
        plain.kG = 0;
        MechanismTests t = new MechanismTests(plain);
        TestProcedure p = t.create("COAST");
        p.start(with(flywheel("Shooter"), "volts", 4.0), plain.now);
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < 2000 && r == TestProcedure.RUNNING; i++) {
            r = p.step(plain.now);
            plain.step(DT);
        }
        assertEquals(TestProcedure.DONE, r);
        assertNull(p.result().get("zeroPowerAfter"));
        assertEquals(1, plain.restoreCalls);
    }
}
