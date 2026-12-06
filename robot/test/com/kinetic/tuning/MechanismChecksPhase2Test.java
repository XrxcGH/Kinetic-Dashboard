package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.tuning.fakes.FakeFlywheelIO;
import com.kinetic.tuning.fakes.FakeTuneIO;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import org.junit.Before;
import org.junit.Test;

/**
 * The Phase 2 checks (MECHANISM-TOOLS-SPEC §4.5, §8.2; plan item 10 S19): Zero-power FLOAT (bang-bang only), Counted
 * versus fed (after a BURST: the team's role-discovered shot counter, or Kinetic's dip count when there is none), and
 * the Stall check's second signal (the hub's current alert, set only inside the test and restored after), with the two
 * new ids at the end of CHECK_IDS. On the fake flywheel ({@link FakeFlywheelIO}) and the fake lift ({@link FakeTuneIO}).
 */
public class MechanismChecksPhase2Test {
    static final double DT = 0.01;

    FakeFlywheelIO io;
    MechanismTests tests;

    @Before
    public void setUp() {
        io = new FakeFlywheelIO(1);
        tests = new MechanismTests(io);
        Kinetic.competitionMode(false);
    }

    TestProcedure start(String kind, Map<String, Object> params) throws Exception {
        TestProcedure p = tests.create(kind);
        p.start(params, io.now);
        return p;
    }

    int run(TestProcedure p, int maxLoops) {
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < maxLoops; i++) {
            r = p.step(io.now);
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return r;
    }

    /** Runs CHECKS with only {@code ids} on {@code params}; returns the result. */
    Map<String, Object> checks(Map<String, Object> params, String... ids) throws Exception {
        params.put("checks", Arrays.<Object>asList((Object[]) ids));
        TestProcedure p = start("CHECKS", params);
        assertEquals(TestProcedure.DONE, run(p, 5000));
        return p.result();
    }

    static Map<String, Object> bangBang(String name) {
        Map<String, Object> p = MechanismFlywheelTestsTest.flywheel(name);
        p.put("bangBang", Boolean.TRUE);
        return p;
    }

    static Map<String, Object> check(Map<String, Object> r, String id) {
        return MechanismTestsTest.check(r, id);
    }

    static String result(Map<String, Object> r, String id) {
        Map<String, Object> c = check(r, id);
        assertNotNull(id, c);
        return (String) c.get("result");
    }

    static String message(Map<String, Object> r, String id) {
        return String.valueOf(check(r, id).get("message"));
    }

    // ------------------------------------------------------------------------------------------------ ids

    @Test
    public void theTwoNewIdsAreAtTheEnd() {
        List<String> ids = MechanismTests.CHECK_IDS;
        assertEquals(11, ids.size());
        assertEquals(Arrays.asList("runMode", "encoderAlive", "direction", "followerDirection", "followerAgreement",
                "softLimits", "stall", "homing", "servo"), ids.subList(0, 9));
        assertEquals("zeroPowerFloat", ids.get(9));
        assertEquals("countedVsFed", ids.get(10));
    }

    @Test
    public void aHealthyLiftSkipsBothNewChecks() throws Exception {
        FakeTuneIO lift = new FakeTuneIO(2);
        MechanismTests t = new MechanismTests(lift);
        TestProcedure p = t.create("CHECKS");
        p.start(MechanismTestsTest.with(MechanismTestsTest.lift(2), "homing", "stall"), lift.now);
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < 5000 && r == TestProcedure.RUNNING; i++) {
            r = p.step(lift.now);
            lift.step(DT);
        }
        assertEquals(TestProcedure.DONE, r);
        Map<String, Object> res = p.result();
        assertEquals("skip", result(res, "zeroPowerFloat"));
        assertEquals("skip", result(res, "countedVsFed"));
        assertTrue(message(res, "countedVsFed").contains("Only for a flywheel"));
    }

    // ------------------------------------------------------------------------------------------------ Zero-power FLOAT

    @Test
    public void zeroPowerFloatPassesWhenTheTeamLeftFloat() throws Exception {
        io.floatBefore[0] = true;
        Map<String, Object> r = checks(bangBang("Shooter"), "zeroPowerFloat");
        assertEquals("pass", result(r, "zeroPowerFloat"));
        @SuppressWarnings("unchecked")
        Map<String, Object> b = (Map<String, Object>) check(r, "zeroPowerFloat").get("behaviors");
        assertEquals("FLOAT", b.get("m0"));
    }

    @Test
    public void zeroPowerFloatFailsWhenTheTeamLeftBrake() throws Exception {
        io.floatBefore[0] = false;
        Map<String, Object> r = checks(bangBang("Shooter"), "zeroPowerFloat");
        assertEquals("fail", result(r, "zeroPowerFloat"));
        assertTrue(message(r, "zeroPowerFloat"), message(r, "zeroPowerFloat").contains("m0 (BRAKE)"));
        assertEquals("BRAKE", io.zeroPowerBehavior(0)); // restored after
    }

    @Test
    public void zeroPowerFloatIsOnlyForABangBangFlywheel() throws Exception {
        Map<String, Object> r = checks(MechanismFlywheelTestsTest.flywheel("Shooter"), "zeroPowerFloat");
        assertEquals("skip", result(r, "zeroPowerFloat"));
        setUp();
        Map<String, Object> roller = bangBang("Intake");
        roller.put("type", "roller");
        assertEquals("skip", result(checks(roller, "zeroPowerFloat"), "zeroPowerFloat"));
    }

    @Test
    public void zeroPowerFloatWarnsWhenTheIoCannotReadIt() throws Exception {
        FakeTuneIO plain = new FakeTuneIO(1);
        plain.top = 1e12;
        plain.kG = 0;
        MechanismTests t = new MechanismTests(plain);
        TestProcedure p = t.create("CHECKS");
        Map<String, Object> params = bangBang("Shooter");
        params.put("checks", Arrays.<Object>asList("zeroPowerFloat"));
        p.start(params, plain.now);
        assertEquals(TestProcedure.DONE, p.step(plain.now));
        assertEquals("warn", result(p.result(), "zeroPowerFloat"));
    }

    @Test
    public void aBangBangFlywheelIsCheckedInFloat() throws Exception {
        io.floatBefore[0] = true;
        Map<String, Object> r = checks(bangBang("Shooter"), "stall", "zeroPowerFloat");
        assertEquals("pass", result(r, "stall"));
        assertFalse(io.floatLog.toString(), io.floatLog.contains("0:BRAKE"));
        assertTrue(io.floatLog.contains("0:FLOAT"));
    }

    // ------------------------------------------------------------------------------------------------ Counted versus fed

    static Map<String, Object> burstParams(String name) {
        return MechanismFlywheelTestsTest.burst(name, Json.obj("kind", "motor", "name", "feed"));
    }

    void runBurst(String name) throws Exception {
        TestProcedure b = start("BURST", burstParams(name));
        assertEquals(TestProcedure.DONE, run(b, 3000));
        io.feederCh = -1; // the next test binds no feeder
    }

    @Test
    public void countedVsFedNeedsABurstFirst() throws Exception {
        Map<String, Object> r = checks(MechanismFlywheelTestsTest.flywheel("Fresh"), "countedVsFed");
        assertEquals("skip", result(r, "countedVsFed"));
        assertTrue(message(r, "countedVsFed").contains("Run Burst first"));
    }

    @Test
    public void countedVsFedPassesWhenTheTeamsCounterCountedEveryPiece() throws Exception {
        String topic = "CvfPass/ShotsCounted";
        KineticCore.get().topics().define(topic, Topic.DOUBLE, "value", false,
                Json.obj("role", KineticRoles.LAUNCH_COUNT), 0.0);
        try {
            io.counterTopic = topic;
            runBurst("CvfPass");
            Map<String, Object> r = checks(MechanismFlywheelTestsTest.flywheel("CvfPass"), "countedVsFed");
            assertEquals(message(r, "countedVsFed"), "pass", result(r, "countedVsFed"));
            assertTrue(message(r, "countedVsFed").contains("Your shot counter " + topic + " counted all 3 fed"));
            assertEquals(topic, check(r, "countedVsFed").get("shotCounter"));
        } finally {
            KineticCore.get().topics().remove(topic);
        }
    }

    @Test
    public void countedVsFedFailsWhenTheTeamsCounterMissesAPiece() throws Exception {
        String topic = "CvfMiss/ShotsCounted";
        KineticCore.get().topics().define(topic, Topic.DOUBLE, "value", false,
                Json.obj("role", KineticRoles.LAUNCH_COUNT), 0.0);
        try {
            // a counter that counts only every other piece (its threshold is too high)
            final String t = topic;
            io.counterTopic = null;
            TestProcedure b = start("BURST", burstParams("CvfMiss"));
            int r0 = TestProcedure.RUNNING;
            int lastShots = 0;
            for (int i = 0; i < 3000 && r0 == TestProcedure.RUNNING; i++) {
                r0 = b.step(io.now);
                io.step(DT);
                if (io.shots != lastShots) {
                    lastShots = io.shots;
                    KineticCore.get().topics().putDouble(t, (lastShots + 1) / 2);
                }
            }
            assertEquals(TestProcedure.DONE, r0);
            io.feederCh = -1;
            Map<String, Object> r = checks(MechanismFlywheelTestsTest.flywheel("CvfMiss"), "countedVsFed");
            assertEquals("fail", result(r, "countedVsFed"));
            assertTrue(message(r, "countedVsFed"), message(r, "countedVsFed").contains("counted 2 of 3 fed"));
        } finally {
            KineticCore.get().topics().remove(topic);
        }
    }

    @Test
    public void withoutAMovingCounterKineticsDipsStandIn() throws Exception {
        runBurst("CvfDips");
        Map<String, Object> r = checks(MechanismFlywheelTestsTest.flywheel("CvfDips"), "countedVsFed");
        // the team's counter was not checked, so a match is a warning, never a pass
        assertEquals(message(r, "countedVsFed"), "warn", result(r, "countedVsFed"));
        assertTrue(message(r, "countedVsFed").contains("Kinetic's encoder dips stand in: 3 counted for 3 fed."));
        assertTrue(message(r, "countedVsFed").contains("Your own counter was not checked."));

        setUp();
        io.jam = true; // feed jam: fails Counted versus fed only
        runBurst("CvfJam");
        io.jam = false;
        r = checks(MechanismFlywheelTestsTest.flywheel("CvfJam"), "countedVsFed", "stall");
        assertEquals("fail", result(r, "countedVsFed"));
        assertTrue(message(r, "countedVsFed").contains("0 counted for 3 fed"));
        assertEquals("pass", result(r, "stall"));
    }

    // ------------------------------------------------------------------------------------------------ Stall, second signal

    static Map<String, Object> currentOn(Map<String, Object> p, double amps) {
        p.put("limits", Json.obj("currentCheck", Boolean.TRUE, "currentLimitA", amps));
        return p;
    }

    @Test
    public void theCurrentAlertIsSetOnlyDuringTheTestAndRestored() throws Exception {
        io.alertBefore[0] = 5.0;
        TestProcedure p = start("CHECKS", currentOn(MechanismFlywheelTestsTest.flywheel("Shooter"), 12.0));
        assertEquals(12.0, io.alertNow[0], 0);
        assertEquals(TestProcedure.DONE, run(p, 5000));
        Map<String, Object> r = p.result();
        assertEquals("pass", result(r, "stall"));
        assertTrue(message(r, "stall"), message(r, "stall").contains("current alert at 12.0 A"));
        assertTrue(message(r, "stall"), message(r, "stall").contains("peak"));
        assertEquals(12.0, ((Number) r.get("currentAlertA")).doubleValue(), 0);
        assertTrue(io.alertReads > 0);
        assertEquals(5.0, io.alertNow[0], 0); // the team's alert is back
    }

    @Test
    public void withoutTheCurrentCheckTheAlertIsNeverTouched() throws Exception {
        io.alertBefore[0] = 5.0;
        TestProcedure p = start("CHECKS", MechanismFlywheelTestsTest.flywheel("Shooter"));
        assertEquals(5.0, io.alertNow[0], 0);
        assertEquals(TestProcedure.DONE, run(p, 5000));
        assertEquals(0, io.alertReads);
        assertEquals(0, io.currentReads);
        assertEquals("No stall during a short powered move.", message(p.result(), "stall"));
    }

    @Test
    public void theHubsCurrentAlertStopsAStalledMove() throws Exception {
        // a binding wheel: it still turns (the velocity rule passes), but it draws far more current than it should
        io.ohms = 0.02;
        TestProcedure p = start("CHECKS", currentOn(MechanismFlywheelTestsTest.flywheel("Shooter"), 2.0));
        assertEquals(TestProcedure.DONE, run(p, 5000));
        Map<String, Object> r = p.result();
        assertEquals("fail", result(r, "stall"));
        assertTrue(message(r, "stall"), message(r, "stall").contains("over its 2.0 A current alert"));
        assertEquals("pass", result(r, "encoderAlive"));
        assertEquals(5.0, io.alertNow[0], 0);

        // the same wheel without the current check passes: the alert is the second signal
        setUp();
        io.ohms = 0.02;
        TestProcedure q = start("CHECKS", MechanismFlywheelTestsTest.flywheel("Shooter"));
        assertEquals(TestProcedure.DONE, run(q, 5000));
        assertEquals("pass", result(q.result(), "stall"));
    }

    @Test
    public void theAlertAlsoGuardsTheOtherPoweredTests() throws Exception {
        io.stuck = true;
        TestProcedure p = start("COAST", currentOn(MechanismFlywheelTestsTest.flywheel("Shooter"), 2.0));
        assertEquals(TestProcedure.FAULT, run(p, 2000));
        String err = String.valueOf(p.result().get("error"));
        assertTrue(err, err.contains("current alert"));
        assertEquals(5.0, io.alertNow[0], 0);
        assertEquals(1, io.restoreCalls);
    }
}
