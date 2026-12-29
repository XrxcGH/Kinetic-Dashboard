package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadState;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The runner's solo guard: only with testStart params.run; X, B, and BACK on
 * either Driver Station gamepad stop, other keys stay free for the procedures; requireHold refuses a powered run started
 * any other way than the hold control; competition mode refuses; a procedure that reports power and speed
 * (GuardFeed) gets the output cap and the stall rule; and the rumble and light cues.
 */
public class KineticTestRunnerSoloTest {
    static final long MS = 1000000L;

    /** The Driver Station gamepads and the cues played on them. */
    static final class Pads implements GamepadFeedback.Platform {
        final GamepadState g1 = new GamepadState(), g2 = new GamepadState();
        final List<String> cues = new ArrayList<String>();

        @Override
        public Object pad(int slot) {
            return slot == 1 ? g1 : g2;
        }

        @Override
        public int buttons(Object pad) {
            return -1; // GamepadFeedback reads a GamepadState itself
        }

        double linkAgeS = Double.NaN;

        @Override
        public double linkAgeS() {
            return linkAgeS;
        }

        @Override
        public boolean cue(Object pad, GamepadFeedback.Cue cue) {
            cues.add((pad == g1 ? "1:" : "2:") + cue.name());
            return true;
        }
    }

    /** A procedure that never ends and reports a power and a speed the test sets. */
    static final class FeedProc implements TestProcedure, GuardFeed {
        double power, speed, top, turn = Double.NaN;
        boolean isPowered = true, stopped, afterMotion;

        @Override
        public String[] columns() {
            return new String[] {"t"};
        }

        @Override
        public void start(Map<String, Object> params, long nowNanos) {
        }

        @Override
        public int step(long nowNanos) {
            return RUNNING;
        }

        @Override
        public void stopOutputs() {
            stopped = true;
        }

        @Override
        public Map<String, Object> result() {
            return Json.obj();
        }

        @Override
        public int row(double[] dst) {
            return 0;
        }

        @Override
        public Map<String, Object> progress() {
            return null;
        }

        @Override
        public boolean powered() {
            return isPowered;
        }

        @Override
        public double guardPower() {
            return power;
        }

        @Override
        public double guardSpeed() {
            return speed;
        }

        @Override
        public double guardTurnRate() {
            return turn;
        }

        @Override
        public double guardTopSpeed() {
            return top;
        }

        @Override
        public boolean guardStallAfterMotion() {
            return afterMotion;
        }
    }

    /** A family whose next procedure the test builds. */
    static final class Family implements TestFamily {
        long now = 1000 * MS;
        String kind = "drive";
        FeedProc next = new FeedProc();
        FeedProc last;

        @Override
        public long nanoTime() {
            return now;
        }

        @Override
        public String kind() {
            return kind;
        }

        @Override
        public TestProcedure create(String test) {
            last = next;
            next = new FeedProc();
            return last;
        }

        @Override
        public Map<String, Object> apply(Map<String, Object> target, Object value) {
            return Json.obj("target", target, "error", null);
        }

        @Override
        public Map<String, Object> read(Map<String, Object> target) {
            return Json.obj("target", target, "error", null);
        }

        @Override
        public boolean canRebuild() {
            return false;
        }

        @Override
        public Map<String, Object> rebuild(String factory) {
            return null;
        }

        @Override
        public void stopDirect() {
        }

        @Override
        public void drivenMotors(Map<String, Object> params, List<String> out) {
        }

        @Override
        public double batteryVolts() {
            return 12.8;
        }

        @Override
        public double defaultTimeCapS() {
            return 20;
        }

        @Override
        public String takeNonFinite() {
            return null;
        }
    }

    Pads pads;
    Family fam;
    KineticTestRunnerTest.Sink sink;
    KineticTestRunner runner;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        KineticCore.get().setSoloRequireHold(false);
        TuneLimits.setTeamMax(Double.NaN);
        pads = new Pads();
        GamepadFeedback.setPlatform(pads);
        fam = new Family();
        sink = new KineticTestRunnerTest.Sink();
        runner = new KineticTestRunner(fam, "Kinetic Drive Tuning", null);
        runner.attach(sink);
    }

    @After
    public void tearDown() {
        GamepadFeedback.setPlatform(null);
        KineticCore.get().setSoloRequireHold(false);
        TuneLimits.setTeamMax(Double.NaN);
        Kinetic.competitionMode(false);
    }

    static Map<String, Object> run(String attend) {
        return Json.obj("attend", attend, "countdownS", 3.0);
    }

    void start(Map<String, Object> params) throws Exception {
        runner.start("VMAX", Json.obj("kind", fam.kind, "group", "pedro3"), params);
    }

    /** n steps of 20 ms with a held heartbeat. */
    void loops(int n) {
        for (int i = 0; i < n; i++) {
            fam.now += 20 * MS;
            runner.heartbeat(true);
            runner.step(fam.now);
        }
    }

    String lastMessage() {
        return (String) sink.last("testResult").get("message");
    }

    // ------------------------------------------------------------------------------------------------ keys

    @Test
    public void withoutParamsRunTheGamepadsDoNotStopATest() throws Exception {
        start(Json.obj());
        loops(2);
        pads.g1.x = true;
        pads.g2.b = true;
        loops(3);
        assertTrue(runner.running());
        assertTrue(pads.cues.isEmpty()); // no cues either
        runner.stop("done");
    }

    @Test
    public void xBAndBackOnEitherGamepadStopASoloRun() throws Exception {
        String[] keys = {"x", "b", "back"};
        for (int pad = 1; pad <= 2; pad++) {
            for (String k : keys) {
                pads.g1.x = pads.g1.b = pads.g1.back = pads.g2.x = pads.g2.b = pads.g2.back = false;
                start(Json.obj("run", run("stand")));
                loops(2);
                GamepadState s = pad == 1 ? pads.g1 : pads.g2;
                if ("x".equals(k)) s.x = true;
                else if ("b".equals(k)) s.b = true;
                else s.back = true;
                loops(1);
                assertFalse(k + " on gamepad " + pad, runner.running());
                assertEquals(KineticTestGuard.STOP_KEY, lastMessage());
                assertEquals(KineticTestRunner.STOPPED, sink.last("testProgress").get("state"));
            }
        }
    }

    @Test
    public void otherKeysStayFreeForTheProcedures() throws Exception {
        start(Json.obj("run", run("walk")));
        loops(2);
        pads.g1.a = true;
        pads.g1.y = true;
        pads.g2.dpad_up = true;
        pads.g2.left_bumper = true;
        pads.g2.right_bumper = true;
        loops(3);
        assertTrue(runner.running());
        runner.stop("done");
    }

    // ------------------------------------------------------------------------------------------------ refusals

    @Test
    public void requireHoldRefusesAPoweredRunStartedWithoutTheHoldControl() throws Exception {
        KineticCore.get().setSoloRequireHold(true);
        for (String attend : new String[] {"stand", "walk", "read"}) {
            try {
                start(Json.obj("run", run(attend)));
                fail(attend + " should be refused");
            } catch (IllegalStateException e) {
                assertEquals(KineticTestRunner.HOLD_REQUIRED, e.getMessage());
            }
            assertFalse(runner.running());
            assertTrue(fam.last.stopped); // the procedure restored what it touched
        }
        start(Json.obj("run", run("hold")));
        assertTrue(runner.running());
        runner.stop("done");
        try {
            start(Json.obj()); // an app that sends no run cannot say the test is held
            fail("a powered test without params.run should be refused");
        } catch (IllegalStateException e) {
            assertEquals(KineticTestRunner.HOLD_REQUIRED_UPDATE, e.getMessage());
        }
        assertFalse(runner.running());
        assertTrue(fam.last.stopped);
        fam.next.isPowered = false; // an unpowered (hand) run needs no hold, with or without run
        start(Json.obj("run", run("hand")));
        assertTrue(runner.running());
        runner.stop("done");
        fam.next.isPowered = false;
        start(Json.obj());
        assertTrue(runner.running());
        runner.stop("done");
        KineticCore.get().setSoloRequireHold(false);
        start(Json.obj()); // without requireHold an older app runs as before
        assertTrue(runner.running());
        runner.stop("done");
    }

    @Test
    public void aSoloRunIsRefusedInCompetitionMode() throws Exception {
        Kinetic.competitionMode(true);
        try {
            start(Json.obj("run", run("stand")));
            fail("competition mode should refuse");
        } catch (IllegalStateException e) {
            assertEquals(KineticTestGuard.REFUSED_COMPETITION, e.getMessage());
        }
        assertFalse(runner.running());
    }

    // ------------------------------------------------------------------------------------------------ guard feed

    @Test
    public void aReportedPowerAboveTheOutputCapStops() throws Exception {
        fam.next.power = 0.7; // above the Kinetic default cap of 0.6
        fam.next.speed = 20;
        start(Json.obj("run", run("stand")));
        loops(1);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_OVER_CAP, lastMessage());
    }

    @Test
    public void anExplicitTestCapReplacesTheTierDefaultButNotTheTeamCap() throws Exception {
        Kinetic.tuning.maxPower(1.0);
        fam.next.power = 0.8; // above WALK's 0.5, allowed by the app's "run without the 0.5 limit"
        fam.next.speed = 20;
        start(Json.obj("run", run("walk"), "limits", Json.obj("powerCap", 1.0)));
        loops(5);
        assertTrue(runner.running());
        runner.stop("done");
        Kinetic.tuning.maxPower(0.75);
        fam.next.power = 0.8;
        fam.next.speed = 20;
        start(Json.obj("run", run("walk"), "limits", Json.obj("powerCap", 1.0)));
        loops(1);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_OVER_CAP, lastMessage());
    }

    @Test
    public void withoutATestCapTheTierDefaultDoesNotApply() throws Exception {
        Kinetic.tuning.maxPower(1.0);
        for (String attend : new String[] {"walk", "read"}) {
            fam.next.power = 0.8; // Burst by hand, Confirm Hold: Walk-up runs the app sends no cap for
            fam.next.speed = 20;
            start(Json.obj("run", run(attend)));
            loops(5);
            assertTrue(attend, runner.running());
            runner.stop("done");
        }
        TuneLimits.setTeamMax(Double.NaN);
        fam.next.power = 0.7; // the team cap (here the Kinetic default) is still the ceiling
        fam.next.speed = 20;
        start(Json.obj("run", run("walk")));
        loops(1);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_OVER_CAP, lastMessage());
    }

    @Test
    public void aReportedTurnRateKeepsATurnInPlaceRunning() throws Exception {
        fam.next.power = 0.5;
        fam.next.speed = 0;
        fam.next.turn = 1.0; // rad/s
        start(Json.obj("run", run("stand")));
        loops(60);
        assertTrue(runner.running());
        fam.last.turn = 0;
        loops(40);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, lastMessage());
    }

    @Test
    public void aLostDriverStationLinkStopsTheRun() throws Exception {
        pads.linkAgeS = 0.1;
        fam.next.power = 0.4;
        fam.next.speed = 30;
        start(Json.obj("run", run("walk")));
        loops(20);
        assertTrue(runner.running());
        pads.linkAgeS = 0.6;
        loops(1);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_LINK, lastMessage());
    }

    @Test
    public void aLinkThatWasLostBeforeTheStartStopsTheRunInItsFirstLoop() throws Exception {
        pads.linkAgeS = 0.7;
        fam.next.power = 0.4;
        fam.next.speed = 30;
        start(Json.obj("run", run("walk")));
        loops(1);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_LINK, lastMessage());

        pads.linkAgeS = Double.POSITIVE_INFINITY; // a robot that is tuned without a Driver Station
        fam.next.power = 0.4;
        fam.next.speed = 30;
        start(Json.obj("run", run("walk")));
        loops(20);
        assertTrue(runner.running());
    }

    @Test
    public void aRampProcedureStartsTheStallRuleAfterItsFirstMotion() throws Exception {
        fam.next.power = 0.4;
        fam.next.speed = 0;
        fam.next.afterMotion = true;
        start(Json.obj("run", run("stand")));
        loops(60);
        assertTrue(runner.running());
        fam.last.speed = 3;
        loops(1);
        fam.last.speed = 0;
        loops(40);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, lastMessage());
    }

    @Test
    public void aDriveStallStopsAfter0_75s() throws Exception {
        fam.next.power = 0.4;
        fam.next.speed = 0.5;
        start(Json.obj("run", run("stand")));
        loops(37); // 720 ms of stall (the first loop starts it)
        assertTrue(runner.running());
        loops(2);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, lastMessage());
    }

    @Test
    public void aMechanismProcedureGetsThe2PercentRule() throws Exception {
        fam.kind = "mechanism";
        fam.next.top = 2000;
        fam.next.power = 0.4;
        fam.next.speed = 50; // above 2% of 2000
        start(Json.obj("run", run("stand")));
        loops(60);
        assertTrue(runner.running());
        fam.last.speed = 30;
        loops(40);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_MECHANISM, lastMessage());
    }

    @Test
    public void aMechanismProcedureWithoutATopSpeedIsRefused() throws Exception {
        fam.kind = "mechanism";
        fam.next.top = 0;
        try {
            start(Json.obj("run", run("stand")));
            fail("a mechanism solo run needs a top speed");
        } catch (IllegalStateException e) {
            assertEquals(KineticTestGuard.REFUSED_TOP_SPEED, e.getMessage());
        }
        assertFalse(runner.running());
        assertTrue(fam.last.stopped);
    }

    @Test
    public void aDriveProcedureKeepsTheDriveRuleWhateverTopSpeedItReports() throws Exception {
        fam.next.top = 2000;
        fam.next.power = 0.4;
        fam.next.speed = 30; // ticks/s would be under 2% of 2000; as in/s it is moving
        start(Json.obj("run", run("stand")));
        loops(60);
        assertTrue(runner.running());
        runner.stop("done");
    }

    // ------------------------------------------------------------------------------------------------ cap note

    @Test
    public void theStartNoteSaysWhenTheTeamCapLowersTheTestCap() throws Exception {
        start(Json.obj("limits", Json.obj("powerCap", 1.0)));
        assertEquals("Output cap 0.6 (Kinetic default): this test runs at 0.6, not 1.0.",
                sink.last("testProgress").get("message"));
        runner.stop("done");
        Kinetic.tuning.maxPower(0.8);
        start(Json.obj("run", run("stand"), "limits", Json.obj("powerCap", 0.9)));
        assertEquals("Output cap 0.8: this test runs at 0.8, not 0.9.", sink.last("testProgress").get("message"));
        runner.stop("done");
        start(Json.obj("limits", Json.obj("powerCap", 0.8))); // not above the team cap: no note
        assertEquals(null, sink.last("testProgress").get("message"));
        runner.stop("done");
        fam.next.isPowered = false; // an unpowered test drives nothing: no note
        start(Json.obj("limits", Json.obj("powerCap", 1.0)));
        assertEquals(null, sink.last("testProgress").get("message"));
        runner.stop("done");
    }

    // ------------------------------------------------------------------------------------------------ cues

    @Test
    public void cuesMarkTheStartAndTheEndOfAPoweredSoloRun() throws Exception {
        start(Json.obj("run", run("stand")));
        loops(1);
        assertEquals("[1:RUNNING, 2:RUNNING]", pads.cues.toString());
        pads.g2.b = true;
        loops(2);
        assertEquals("[1:RUNNING, 2:RUNNING, 1:STOPPED, 2:STOPPED]", pads.cues.toString());
        pads.cues.clear();
        pads.g2.b = false;
        fam.next.isPowered = false;
        start(Json.obj("run", run("hand")));
        loops(1);
        runner.stop("done");
        loops(1);
        assertTrue(pads.cues.isEmpty()); // hand runs are quiet
    }

    @Test
    public void stopNowPlaysTheEndCueWhenNoStepFollows() throws Exception {
        start(Json.obj("run", run("stand")));
        loops(1);
        pads.cues.clear();
        runner.stopNow("The OpMode stopped.");
        assertEquals("[1:STOPPED, 2:STOPPED]", pads.cues.toString()); // the green light does not stay on
        loops(1);
        assertEquals("[1:STOPPED, 2:STOPPED]", pads.cues.toString()); // played once
    }
}
