package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadState;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeDriveIO;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The drive tests' solo rules (SOLO-TESTING-SPEC §5 Phase C, lane solo-c2a), all only with testStart params.run: the
 * output cap on every power sent, the guard feed (power, pose speed, turn rate) and the runner's stall stop, the
 * frozen-localizer stop, no latched powered run without a pose, the hands-on fence and 0.5 limit (hold loops and
 * Confirm Hold, held on a team follower through setMaxPower), run.loopS and the check-ins, the per-trial A gate, X, B,
 * and BACK stops, the FF_CHECK reposition on A, the push end rule with tape adjust, keep, again, and discard, and
 * competition mode. Only a person's gamepad confirms; a Kinetic virtual gamepad stops only.
 */
public class DriveSoloRulesTest {
    static final double DT = 0.01;
    static final double E = 1e-9;
    static final int RUNNING = TestProcedure.RUNNING, DONE = TestProcedure.DONE, FAULT = TestProcedure.FAULT;

    /** The Driver Station gamepads; gamepad 2 can read as a Kinetic virtual gamepad (not a person). */
    static final class Pads implements GamepadFeedback.Platform {
        final GamepadState g1 = new GamepadState(), g2 = new GamepadState();
        boolean injected2;
        final List<String> cues = new ArrayList<String>();

        @Override
        public Object pad(int slot) {
            if (slot == 1) return g1;
            if (!injected2) return g2;
            double[] snap = new double[GamepadSnapshot.LENGTH]; // as a Kinetic virtual gamepad's input reads
            GamepadSnapshot.pack(snap, 0, 0, 0, 0, 0, 0, bits(g2), 0, 0, 0, 0,
                    GamepadSnapshot.FLAG_ASSIGNED | GamepadSnapshot.FLAG_INJECTED);
            return snap;
        }

        @Override
        public int buttons(Object pad) {
            return -1; // GamepadFeedback reads a GamepadState and a snapshot itself
        }

        @Override
        public boolean cue(Object pad, GamepadFeedback.Cue cue) {
            cues.add((pad == g1 ? "1:" : "2:") + cue.name());
            return true;
        }

        static int bits(GamepadState s) {
            int b = 0;
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, s.a);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, s.b);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, s.x);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_Y, s.y);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, s.back);
            return b;
        }
    }

    /** A drive procedure the test shapes: it drives forward at {@code power} and needs no pose of its own. */
    static final class Custom extends DriveTests.Proc {
        double power;

        Custom(DriveTests owner, String kind, double power) {
            super(owner, kind);
            this.power = power;
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 60; }

        @Override
        int tick() {
            drive(power, 0, 0);
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
        }
    }

    Pads pads;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        TuneLimits.setTeamMax(Double.NaN);
        pads = new Pads();
        GamepadFeedback.setPlatform(pads);
    }

    @After
    public void tearDown() {
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(Double.NaN);
        Kinetic.competitionMode(false);
    }

    // ------------------------------------------------------------------------------------------------ harness

    static Map<String, Object> run(String attend) {
        return Json.obj("attend", attend, "countdownS", 3.0);
    }

    static Map<String, Object> solo(String attend, Object... kv) {
        Map<String, Object> p = Json.obj(kv);
        p.put("run", run(attend));
        return p;
    }

    static DriveTests.Proc start(DriveTests dt, String kind, Map<String, Object> p) throws Exception {
        DriveTests.Proc proc = (DriveTests.Proc) dt.create(kind);
        proc.start(p, dt.io().nanoTime());
        return proc;
    }

    static int step(DriveTests.Proc p, FakeDriveIO io) {
        int r = p.step(io.nanoTime());
        io.step(DT);
        return r;
    }

    /** Steps for {@code s} seconds or until the procedure ends; returns the last state. */
    static int steps(DriveTests.Proc p, FakeDriveIO io, double s) {
        int r = RUNNING;
        int k = (int) Math.round(s / DT);
        for (int i = 0; i < k && r == RUNNING; i++) r = step(p, io);
        return r;
    }

    static String phase(DriveTests.Proc p) {
        return (String) p.progress().get("message");
    }

    /** Steps until the phase starts with {@code prefix} (fails after {@code maxS}). */
    static void until(DriveTests.Proc p, FakeDriveIO io, String prefix, double maxS) {
        int k = (int) Math.round(maxS / DT);
        for (int i = 0; i < k; i++) {
            if (phase(p).startsWith(prefix)) return;
            assertEquals(String.valueOf(p.result()), RUNNING, step(p, io));
        }
        fail("never reached \"" + prefix + "\"; phase " + phase(p) + ", result " + p.result());
    }

    static void set(GamepadState g, String key, boolean on) {
        if ("a".equals(key)) g.a = on;
        else if ("b".equals(key)) g.b = on;
        else if ("x".equals(key)) g.x = on;
        else if ("y".equals(key)) g.y = on;
        else if ("back".equals(key)) g.back = on;
        else if ("up".equals(key)) g.dpad_up = on;
        else if ("down".equals(key)) g.dpad_down = on;
        else throw new IllegalArgumentException(key);
    }

    /** Presses and releases a key on {@code g}, one step each; returns the state after the press step. */
    static int tap(DriveTests.Proc p, FakeDriveIO io, GamepadState g, String key) {
        set(g, key, true);
        int r = step(p, io);
        set(g, key, false);
        if (r == RUNNING) step(p, io);
        return r;
    }

    static String error(DriveTests.Proc p) {
        return String.valueOf(p.result().get("error"));
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    // ------------------------------------------------------------------------------------------------ output cap

    @Test
    public void aSoloRunSendsNoPowerAboveTheOutputCapAndAPlainRunIsUnchanged() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("hold", "power", 1.0, "limits",
                Json.obj("powerCap", 1.0)));
        assertEquals(0.6, p.powerCap, E); // the Kinetic default output cap
        assertEquals(1.0, p.requestedCap, E);
        steps(p, io, 0.5);
        assertEquals(0.6, io.maxAbsPower(), 1e-9);
        p.stopOutputs();

        TuneLimits.setTeamMax(0.8);
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("hold", "power", 1.0, "limits", Json.obj("powerCap", 1.0)));
        assertEquals(0.8, p.powerCap, E); // the team's cap
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", Json.obj("power", 1.0, "limits", Json.obj("powerCap", 1.0)));
        assertEquals(1.0, p.powerCap, E); // without params.run nothing changes
        assertFalse(p.solo);
        steps(p, io, 0.5);
        assertEquals(1.0, io.maxAbsPower(), 1e-9);
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ guard feed

    @Test
    public void theGuardFeedReportsPowerPoseSpeedAndTurnRateInASoloRunOnly() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
        assertTrue(Double.isNaN(p.guardSpeed())); // unknown until the first window: counts as not moving
        steps(p, io, 0.6);
        assertEquals(0.4, p.guardPower(), 1e-9);
        assertTrue(String.valueOf(p.guardSpeed()), p.guardSpeed() > 10);
        assertEquals(0, p.guardTurnRate(), 0.05);
        assertEquals(0, p.guardTopSpeed(), 0);
        assertFalse(p.guardStallAfterMotion());
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", Json.obj());
        steps(p, io, 0.6);
        assertEquals(0, p.guardPower(), 0); // a plain run reports nothing
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "DIRECTIONS", solo("stand"));
        steps(p, io, 0.3);
        assertTrue(io.maxAbsPower() > 0);
        assertEquals(0, p.guardPower(), 0); // exempt: on blocks the wheels spin in the air
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "RAMP_FORWARD", solo("stand"));
        assertTrue(p.guardStallAfterMotion());
        p.stopOutputs();

        // IMU needs no pose: the turn rate then comes from the IMU
        io = new FakeDriveIO(4);
        io.poseAvailable = false;
        p = start(new DriveTests(io), "IMU", solo("stand"));
        steps(p, io, 1.0);
        assertTrue(Double.isNaN(p.guardSpeed()));
        assertTrue(String.valueOf(p.guardTurnRate()), p.guardTurnRate() > 0.5);
        p.stopOutputs();
    }

    @Test
    public void aTeamFollowersRunReportsNoPower() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = FollowerBridgePathsTest.rebuilt(io, FollowerBridgePathsTest.PEDRO2);
        TuneLimits.setTeamMax(1.0);
        DriveTests.Proc p = start(dt, "VALIDATE", solo("stand", "follower", "pedro2", "path", "Line", "distanceIn", 24.0));
        steps(p, io, 0.5);
        assertEquals(0, p.guardPower(), 0);
        assertTrue(p.guardSpeed() > 1); // the delegate's pose speed
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ frozen localizer

    @Test
    public void wheelsThatTurnWhileThePoseStaysPutStopASoloRun() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.deadLocalizer = true;
        DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
        assertEquals(FAULT, steps(p, io, 2.0));
        assertEquals(DriveTests.Proc.STOP_FROZEN, error(p));
        assertEquals(0, io.maxAbsPower(), E);

        io = new FakeDriveIO(4); // without params.run the test runs on
        io.deadLocalizer = true;
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", Json.obj());
        assertEquals(DONE, steps(p, io, 10));

        io = new FakeDriveIO(4); // DIRECTIONS is exempt
        io.deadLocalizer = true;
        p = start(new DriveTests(io), "DIRECTIONS", solo("hold"));
        assertEquals(DONE, steps(p, io, 10));
    }

    // ------------------------------------------------------------------------------------------------ pose

    @Test
    public void aLatchedPoweredRunNeedsAPose() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.poseAvailable = false;
        DriveTests dt = new DriveTests(io);
        try {
            new Custom(dt, "CUSTOM", 0.4).start(solo("stand"), io.nanoTime());
            fail("a stand-back run without a pose must be refused");
        } catch (IllegalStateException e) {
            assertEquals(DriveTests.Proc.REFUSED_NO_POSE, e.getMessage());
        }
        assertEquals(1, io.restoreCalls);
        new Custom(dt, "CUSTOM", 0.4).start(solo("hold"), io.nanoTime()); // held: allowed
        new Custom(dt, "CUSTOM", 0.4).start(Json.obj(), io.nanoTime()); // no params.run: allowed
        new Custom(dt, "IMU", 0.4).start(solo("walk"), io.nanoTime()); // a test that needs no pose

        io = new FakeDriveIO(4);
        Custom c = new Custom(new DriveTests(io), "CUSTOM", 0.4);
        c.start(solo("walk"), io.nanoTime());
        assertEquals(RUNNING, steps(c, io, 0.2));
        io.poseAvailable = false;
        assertEquals(FAULT, step(c, io));
        assertEquals(DriveTests.Proc.STOP_NO_POSE, error(c));
    }

    // ------------------------------------------------------------------------------------------------ hands-on

    @Test
    public void holdLoopsDefaultToHalfPowerAndStopPastTheHandsOnFence() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = new DriveTests(io);
        Custom c = new Custom(dt, "PIDF_LOOP", 0);
        c.start(solo("walk", "loop", "translational"), io.nanoTime());
        assertTrue(c.handsOnRun);
        assertEquals(0.5, c.powerCap, E);
        steps(c, io, 0.2);
        io.teleport(17, 0);
        assertEquals(RUNNING, step(c, io));
        io.teleport(2, 0);
        assertEquals(FAULT, step(c, io));
        assertEquals("Stopped: the robot moved 19 in from where the hold started (limit 18 in).", error(c));

        io = new FakeDriveIO(4);
        c = new Custom(new DriveTests(io), "PIDF_LOOP", 0);
        c.start(solo("walk", "loop", "heading"), io.nanoTime());
        int r = RUNNING;
        for (int i = 0; i < 4 && r == RUNNING; i++) { // turned by hand in four steps of 25 degrees
            io.pose[2] += Math.toRadians(25);
            r = step(c, io);
        }
        assertEquals(FAULT, r);
        assertEquals("Stopped: the robot turned 100° from where the hold started (limit 90°).", error(c));

        // the app's own cap wins over the 0.5 default ("Run without the 0.5 limit"), within the output cap
        c = new Custom(new DriveTests(new FakeDriveIO(4)), "PIDF_LOOP", 0);
        c.start(solo("walk", "loop", "heading", "limits", Json.obj("powerCap", 1.0)), 0);
        assertEquals(0.6, c.powerCap, E);
        // the drive loop is not a hold loop
        c = new Custom(new DriveTests(new FakeDriveIO(4)), "PIDF_LOOP", 0);
        c.start(solo("stand", "loop", "drive"), 0);
        assertFalse(c.handsOnRun);
        // without params.run, no fence and no limit
        c = new Custom(new DriveTests(new FakeDriveIO(4)), "PIDF_LOOP", 0);
        c.start(Json.obj("loop", "translational"), 0);
        assertEquals(1.0, c.powerCap, E);
        assertFalse(c.handsOnRun);
    }

    @Test
    public void confirmHoldHoldsTheLimitOnAFollowerThatTakesIt() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = FollowerBridgePathsTest.rebuilt(io, FollowerBridgePathsTest.PEDRO2);
        com.kinetic.tuning.fakes.pedro2.Follower f = (com.kinetic.tuning.fakes.pedro2.Follower) dt.follower();
        DriveTests.Proc p = start(dt, "VALIDATE", solo("walk", "follower", "pedro2", "path", "Hold", "holdS", 2.0));
        assertEquals(0.5, ((DriveFollowTests.ByFollower) p).delegate().powerCap, E);
        assertEquals(RUNNING, steps(p, io, 0.5));
        assertEquals(0.5, f.maxPower, E);
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 5);
        assertEquals(1.0, f.maxPower, E); // restored when the result was ready
        assertEquals(DONE, tap(p, io, pads.g1, "a"));
        assertEquals(Boolean.TRUE, p.result().get("maxPowerCapped"));
        assertEquals(DriveTests.Proc.REVIEW_KEEP, p.result().get("review"));
    }

    @Test
    public void aFollowerWithoutSetMaxPowerSaysWhyASoloRunCannotGoOn() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests dt = FollowerBridgePathsTest.rebuilt(io, FollowerBridgePathsTest.PEDRO3);
        DriveTests.Proc p = start(dt, "VALIDATE", solo("walk", "follower", "pedro3", "path", "Hold"));
        assertEquals(FAULT, step(p, io));
        assertTrue(error(p), error(p).endsWith("so Kinetic cannot hold a power limit of 0.5 on it: run it without the "
                + "limit."));
        assertEquals(0, io.maxAbsPower(), E);

        io = new FakeDriveIO(4);
        dt = FollowerBridgePathsTest.rebuilt(io, FollowerBridgePathsTest.PEDRO3);
        p = start(dt, "VALIDATE", solo("stand", "follower", "pedro3", "path", "Line", "limits", Json.obj("powerCap", 1.0)));
        assertEquals(FAULT, step(p, io));
        assertTrue(error(p), error(p).contains("cannot hold the output cap (0.6) on it. To run it through your follower, "
                + "raise the cap with Kinetic.tuning.maxPower(1.0) in your robot code."));

        TuneLimits.setTeamMax(1.0); // the team allows full power: the run goes on
        io = new FakeDriveIO(4);
        dt = FollowerBridgePathsTest.rebuilt(io, FollowerBridgePathsTest.PEDRO3);
        p = start(dt, "VALIDATE", solo("stand", "follower", "pedro3", "path", "Line", "distanceIn", 24.0));
        assertEquals(RUNNING, steps(p, io, 0.5));
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ loopS, check-ins

    @Test
    public void aLoopTestEndsAtItsRunLength() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        Map<String, Object> params = solo("walk");
        map(params.get("run")).put("loopS", 20.0);
        DriveTests.Proc p = start(new DriveTests(io, new DriveTestsTest.Pad()), "LOCALIZATION", params);
        assertFalse(p.checkIns); // 20 s: no check-in needed
        assertEquals(RUNNING, steps(p, io, 19.9));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 0.5);
        assertEquals(DONE, tap(p, io, pads.g1, "a"));
        assertEquals("Ended at the run length (20 s).", p.result().get("note"));
        assertEquals(DriveTests.Proc.REVIEW_KEEP, p.result().get("review"));
    }

    @Test
    public void longLoopRunsNeedAPersonsAEveryThirtySeconds() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        Map<String, Object> params = solo("stand");
        map(params.get("run")).put("loopS", 100.0);
        DriveTests.Proc p = start(new DriveTests(io, new DriveTestsTest.Pad()), "LOCALIZATION", params);
        assertTrue(p.checkIns);
        assertEquals(RUNNING, steps(p, io, 29.9));
        assertEquals("driving (0 marks)", phase(p));
        steps(p, io, 0.2);
        assertEquals(DriveTests.Proc.CHECK_IN_PROMPT, phase(p));
        assertTrue(pads.cues.contains("1:CONFIRM"));
        assertEquals(DONE, steps(p, io, 10)); // no answer: the run ends with its data
        assertEquals(DriveTests.Proc.CHECK_IN_MISSED, p.result().get("note"));
        assertNull(p.result().get("review"));

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io, new DriveTestsTest.Pad()), "LOCALIZATION", params);
        steps(p, io, 35);
        assertEquals(RUNNING, tap(p, io, pads.g1, "a")); // checked in (and marked)
        assertEquals("driving (1 marks)", phase(p));
        assertEquals(RUNNING, steps(p, io, 25)); // 60 s in: the next check-in is due at 65 s
        p.stopOutputs();

        io = new FakeDriveIO(4);
        params = solo("hold");
        map(params.get("run")).put("loopS", 100.0);
        p = start(new DriveTests(io, new DriveTestsTest.Pad()), "LOCALIZATION", params);
        assertFalse(p.checkIns); // held: the hold is the attendance
        assertEquals(RUNNING, steps(p, io, 50));
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ A gate

    @Test
    public void vmaxWaitsForAPersonsABeforeEachRun() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", solo("stand", "limits", Json.obj("powerCap", 1.0)));
        assertEquals(RUNNING, steps(p, io, 5));
        assertEquals(0, io.maxAbsPower(), E);
        assertEquals("press A to start the forward run (power up to 0.6)", phase(p));
        assertTrue(pads.cues.contains("1:CONFIRM") && pads.cues.contains("2:CONFIRM"));
        assertEquals(RUNNING, tap(p, io, pads.g2, "a")); // either gamepad
        assertEquals(RUNNING, steps(p, io, 0.2));
        assertEquals(0.6, io.maxAbsPower(), 1e-9);
        until(p, io, "press A to start the left run", 10);
        assertEquals(0, io.maxAbsPower(), E);
        assertTrue(p.result().containsKey("forward"));
        steps(p, io, 18); // waiting never runs into the test's own 20 s cap
        assertEquals(RUNNING, tap(p, io, pads.g1, "a"));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 10);
        assertEquals(DONE, tap(p, io, pads.g1, "a"));
        assertTrue(p.result().containsKey("left"));
    }

    @Test
    public void theGateEndsTheTestAfterThirtySecondsWithoutA() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "DECEL", solo("walk"));
        assertEquals("press A to start trial 1 of 3 (power up to 0.6)", phase(p));
        assertEquals(FAULT, steps(p, io, 31)); // no trial ran
        assertEquals(DriveTests.Proc.GATE_TIMEOUT, error(p));

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "DECEL", solo("walk"));
        tap(p, io, pads.g1, "a");
        until(p, io, "press A to start trial 2 of 3", 10);
        assertEquals(DONE, steps(p, io, 31)); // the first trial is kept
        assertEquals(DriveTests.Proc.GATE_TIMEOUT, p.result().get("note"));
        assertEquals(1, list(p.result().get("trials")).size());
    }

    @Test
    public void heldAOrAVirtualGamepadsANeverOpensTheGate() throws Exception {
        pads.g1.a = true; // held before the start
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "BRAKE", solo("stand"));
        assertEquals(RUNNING, steps(p, io, 1));
        assertTrue(p.gateWaiting);
        pads.g1.a = false;
        pads.injected2 = true;
        assertEquals(RUNNING, tap(p, io, pads.g2, "a"));
        assertTrue(p.gateWaiting);
        assertEquals(RUNNING, tap(p, io, pads.g1, "a"));
        assertFalse(p.gateWaiting);
        assertEquals("trial 1 of 5, out", phase(p));
        p.stopOutputs();

        // HEADING_BRAKE gates too; a held run never does
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "HEADING_BRAKE", solo("stand"));
        assertTrue(p.gateWaiting);
        p.stopOutputs();
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "VMAX", solo("hold"));
        assertFalse(p.gateWaiting);
        steps(p, io, 0.2);
        assertEquals(0.6, io.maxAbsPower(), 1e-9);
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ stop keys

    @Test
    public void xBAndBackStopASoloRunEvenFromAVirtualGamepad() throws Exception {
        for (String key : new String[] {"x", "b", "back"}) {
            FakeDriveIO io = new FakeDriveIO(4);
            pads.injected2 = "b".equals(key);
            DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
            steps(p, io, 0.3);
            set(pads.g2, key, true);
            assertEquals(key, FAULT, step(p, io));
            set(pads.g2, key, false);
            assertEquals(KineticTestGuard.STOP_KEY, error(p));
            assertEquals(0, io.maxAbsPower(), E);
        }
        // without params.run the procedures do not read the stop keys (the app's own stops apply)
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", Json.obj());
        pads.g1.b = true;
        assertEquals(RUNNING, steps(p, io, 0.5));
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ FF_CHECK

    @Test
    public void ffCheckRepositionResumesOnAPersonsA() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTestsTest.Pad gamepad = new DriveTestsTest.Pad();
        DriveTests.Proc p = start(new DriveTests(io, gamepad), "FF_CHECK",
                solo("stand", "feedforward", Json.obj("kV", 0.015)));
        steps(p, io, 0.3);
        assertEquals(RUNNING, tap(p, io, pads.g1, "y"));
        assertEquals("repositioning: press A to resume", phase(p));
        gamepad.buttons = GamepadSnapshot.BIT_B; // B on the stick source no longer resumes
        steps(p, io, 0.2);
        gamepad.buttons = 0;
        assertEquals("repositioning: press A to resume", phase(p));
        pads.injected2 = true;
        tap(p, io, pads.g2, "a"); // a virtual gamepad's A does not resume
        assertEquals("repositioning: press A to resume", phase(p));
        tap(p, io, pads.g1, "a");
        assertEquals("pass 1, out", phase(p));
        p.stopOutputs();

        // a plain run keeps B
        io = new FakeDriveIO(4);
        gamepad = new DriveTestsTest.Pad();
        p = start(new DriveTests(io, gamepad), "FF_CHECK", Json.obj("feedforward", Json.obj("kV", 0.015)));
        gamepad.buttons = GamepadSnapshot.BIT_Y;
        steps(p, io, 0.05);
        assertEquals("repositioning: press B to resume", phase(p));
        gamepad.buttons = GamepadSnapshot.BIT_B;
        steps(p, io, 0.05);
        assertEquals("pass 1, out", phase(p));
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ push end rule

    @Test
    public void aSoloPushEndsAfterTwoStillSecondsNearTheTape() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PUSH_FORWARD", solo("hand", "distanceIn", 48.0));
        assertEquals("waiting for a push", phase(p));
        io.hand = new double[] {24, 0, 0};
        steps(p, io, 1.9); // about 46 in: past 90% of the tape
        io.hand = new double[] {0, 0, 0};
        assertEquals("pushed: press A at the mark, or hold still to finish", phase(p));
        assertEquals(RUNNING, steps(p, io, 1.8));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 0.5);
        double d = ((Number) p.result().get("distanceIn")).doubleValue();
        io.teleport(10, 0); // the result stands as it was while the person answers
        assertEquals(d, ((Number) p.result().get("distanceIn")).doubleValue(), E);
        assertEquals(DONE, tap(p, io, pads.g1, "a"));
        assertEquals("still", p.result().get("endReason"));
        assertEquals(48.0, ((Number) p.result().get("tapeIn")).doubleValue(), E);
        assertEquals(d, ((Number) p.result().get("distanceIn")).doubleValue(), E);
    }

    @Test
    public void aShortSoloPushWaitsTenStillSecondsOrA() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PUSH_FORWARD", solo("hand", "distanceIn", 48.0));
        assertEquals(RUNNING, tap(p, io, pads.g1, "a")); // before any push, A does nothing
        io.hand = new double[] {20, 0, 0};
        steps(p, io, 1.0);
        io.hand = new double[] {0, 0, 0};
        assertEquals(RUNNING, steps(p, io, 9.5));
        assertEquals(RUNNING, steps(p, io, 0.7)); // ten still seconds end it
        assertTrue(p.reviewing);
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "PUSH_LATERAL", solo("hand", "distanceIn", 48.0));
        io.hand = new double[] {0, 20, 0};
        steps(p, io, 1.0);
        io.hand = new double[] {0, 0, 0};
        for (String k : new String[] {"up", "up", "up", "down"}) tap(p, io, pads.g1, k);
        assertEquals("pushed: press A at the mark, or hold still to finish (tape 49.0 in)", phase(p));
        assertEquals(RUNNING, tap(p, io, pads.g1, "a")); // "I'm at the mark"
        assertTrue(p.reviewing);
        assertEquals(DONE, tap(p, io, pads.g1, "a"));
        assertEquals("mark", p.result().get("endReason"));
        assertEquals(49.0, ((Number) p.result().get("tapeIn")).doubleValue(), E);
    }

    // ------------------------------------------------------------------------------------------------ review

    @Test
    public void afterAResultAKeepsXRunsAgainAndBOrBackDiscard() throws Exception {
        String[][] cases = {{"a", DriveTests.Proc.REVIEW_KEEP}, {"x", DriveTests.Proc.REVIEW_AGAIN},
                {"b", DriveTests.Proc.REVIEW_DISCARD}, {"back", DriveTests.Proc.REVIEW_DISCARD}};
        for (String[] c : cases) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
            until(p, io, DriveTests.Proc.REVIEW_PROMPT, 10);
            assertEquals(0, io.maxAbsPower(), E);
            assertEquals(1, io.restoreCalls); // the drive is released while the person answers
            assertEquals(0, p.guardPower(), 0);
            int r = tap(p, io, pads.g1, c[0]);
            assertEquals(c[0], "a".equals(c[0]) ? DONE : FAULT, r);
            Map<String, Object> res = p.result();
            assertEquals(c[0], c[1], res.get("review"));
            assertTrue(res.containsKey("forward")); // the measurement travels with every answer
            if (!"a".equals(c[0])) assertEquals(Boolean.TRUE, res.get("stopped"));
            set(pads.g1, c[0], false);
            assertEquals(1, io.restoreCalls);
        }

        // no answer in 20 s: the result stands, unreviewed
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 10);
        assertEquals(DONE, steps(p, io, 21));
        assertNull(p.result().get("review"));

        // a virtual gamepad's X stops the review with no answer
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 10);
        pads.injected2 = true;
        assertEquals(FAULT, tap(p, io, pads.g2, "x"));
        assertNull(p.result().get("review"));
        set(pads.g2, "x", false);

        // and a virtual gamepad's B stops it with no answer too (it never discards)
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("stand"));
        until(p, io, DriveTests.Proc.REVIEW_PROMPT, 10);
        assertEquals(FAULT, tap(p, io, pads.g2, "b"));
        assertNull(p.result().get("review"));
        set(pads.g2, "b", false);
        pads.injected2 = false;

        // a held run ends at its result (the person is at the laptop)
        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", solo("hold"));
        assertEquals(DONE, steps(p, io, 10));
        assertNull(p.result().get("review"));
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    @Test
    public void competitionModeStopsASoloRunAndPlaysNoCue() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", solo("stand"));
        Kinetic.competitionMode(true);
        assertEquals(FAULT, step(p, io));
        assertEquals(KineticTestGuard.STOP_COMPETITION, error(p));
        assertTrue(pads.cues.isEmpty());
        assertEquals(0, io.maxAbsPower(), E);
    }

    // ------------------------------------------------------------------------------------------------ through the runner

    /** One 10 ms loop through the runner with a held heartbeat. */
    static void loop(KineticTestRunner r, FakeDriveIO io) {
        r.heartbeat(true);
        r.step();
        io.step(DT);
    }

    @Test
    public void theRunnersGuardStopsAStallAndXDuringTheReviewMeansAgain() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.wheelSpeedIn = 0; // the wheels have power but the robot goes nowhere
        KineticTestRunner runner = KineticTestRunner.forDrive(io, null, "Kinetic Drive Tuning", null, null);
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        runner.attach(sink);
        Map<String, Object> target = Json.obj("kind", "drive", "group", "kinetic");
        runner.start("TRANSLATIONAL_ID", target, solo("stand"));
        for (int i = 0; i < 150 && runner.running(); i++) loop(runner, io);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_DRIVE, sink.last("testResult").get("message"));

        // a full-power test through the runner stays within the output cap (no guard trip), and X answers "again"
        io = new FakeDriveIO(4);
        runner = KineticTestRunner.forDrive(io, null, "Kinetic Drive Tuning", null, null);
        sink = new KineticTestRunnerTest.Sink();
        runner.attach(sink);
        runner.start("VMAX", target, solo("stand", "direction", "forward", "limits", Json.obj("powerCap", 1.0)));
        for (int i = 0; i < 20; i++) loop(runner, io);
        pads.g1.a = true;
        loop(runner, io);
        pads.g1.a = false;
        double max = 0;
        for (int i = 0; i < 1000 && runner.running(); i++) {
            loop(runner, io);
            max = Math.max(max, io.maxAbsPower());
            Map<String, Object> prog = sink.last("testProgress");
            if (prog != null && DriveTests.Proc.REVIEW_PROMPT.equals(prog.get("message"))) break;
        }
        assertTrue(runner.running());
        assertEquals(0.6, max, 1e-9);
        pads.g1.x = true;
        loop(runner, io);
        pads.g1.x = false;
        assertFalse(runner.running());
        Map<String, Object> res = sink.last("testResult");
        assertEquals(KineticTestGuard.STOP_KEY, res.get("message"));
        assertEquals(DriveTests.Proc.REVIEW_AGAIN, map(res.get("values")).get("review"));
        assertTrue(map(res.get("values")).containsKey("forward"));
    }
}
