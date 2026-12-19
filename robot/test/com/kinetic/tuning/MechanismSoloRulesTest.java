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
import com.kinetic.tuning.fakes.FakeFlywheelIO;
import com.kinetic.tuning.fakes.FakeTuneIO;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The mechanism tests' solo rules (SOLO-TESTING-SPEC §5 Phase C, lane solo-c2b), all only with testStart params.run:
 * the guard feed (the power beyond the gravity hold while the test's own stall rule is armed, and the encoder speed),
 * the runner's stall stop under 2% of the motor's top speed, the top speed's sources and the refusal without one, the A
 * gate of Max speed with its power in the prompt, keep, again, and discard, SWEEP reading no gamepad, and competition
 * mode. Only a person's gamepad confirms; a Kinetic virtual gamepad stops only.
 */
public class MechanismSoloRulesTest {
    static final double DT = 0.01;
    static final int RUNNING = TestProcedure.RUNNING, DONE = TestProcedure.DONE, FAULT = TestProcedure.FAULT;
    static final long MS = 1000000L;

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
            int b = 0;
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, g2.a);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, g2.b);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, g2.x);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, g2.back);
            GamepadSnapshot.pack(snap, 0, 0, 0, 0, 0, 0, b, 0, 0, 0, 0,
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
    }

    /**
     * A flywheel whose encoder creeps while any motor has power ({@code creepTps}, rising 10 ticks/s every second so
     * Spin-down never reads it as a steady speed) and reads 0 otherwise, so a run can creep just above the test's own
     * stall speed and below 2% of the top speed. Synthetic: no library code.
     */
    static final class CreepIO implements TuneIO, MechanismTests.Devices {
        double creepTps, poweredS;
        long now = 2_000_000_000L;
        double[] power = new double[0];
        double x, maxPower;
        int restores;

        @Override
        public TuneIO bind(MechanismTests.Channels c) {
            power = new double[c.motorCount()];
            return this;
        }

        @Override
        public long nanoTime() {
            return now;
        }

        @Override
        public double batteryVolts() {
            return 12;
        }

        @Override
        public void setPower(int ch, double p) {
            if (ch >= 0 && ch < power.length) power[ch] = p;
            maxPower = Math.max(maxPower, Math.abs(p));
        }

        boolean powered() {
            for (double p : power) if (p != 0) return true;
            return false;
        }

        @Override
        public double position(int ch) {
            return x;
        }

        @Override
        public double velocity(int ch) {
            return powered() ? creepTps + 10 * poweredS : 0;
        }

        @Override
        public boolean digital(int ch) {
            return false;
        }

        @Override
        public void prepareForTest(int ch) {
        }

        @Override
        public void setFloat(int ch, boolean on) {
        }

        @Override
        public String previousRunMode(int ch) {
            return null;
        }

        @Override
        public void restore() {
            restores++;
        }

        void step(double dt) {
            x += velocity(0) * dt;
            if (powered()) poweredS += dt;
            now += (long) (dt * 1e9);
        }
    }

    /**
     * A mechanism procedure the test shapes: it sends {@code power} with {@code holdVolts} of gravity hold, marks
     * commanded motion while {@code moving}, and ends DONE after {@code endS}.
     */
    static final class Custom extends MechanismTests.Proc {
        double out, hold, endS = 1;
        boolean moving = true;

        Custom(MechanismTests owner, String kind) {
            super(owner, kind);
        }

        @Override
        double defaultCap() {
            return 1;
        }

        @Override
        boolean needsSoftLimits() {
            return false;
        }

        @Override
        int tick() {
            all(out);
            motion = moving;
            holdVolts = hold;
            return t >= endS ? DONE : RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("custom", Boolean.TRUE);
        }
    }

    Pads pads;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        TuneLimits.setTeamMax(Double.NaN);
        MechanismTests.ratedSpeeds(null);
        pads = new Pads();
        GamepadFeedback.setPlatform(pads);
    }

    @After
    public void tearDown() {
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(Double.NaN);
        MechanismTests.ratedSpeeds(null);
        Kinetic.competitionMode(false);
    }

    // ------------------------------------------------------------------------------------------------ harness

    static Map<String, Object> run(String attend) {
        return Json.obj("attend", attend, "countdownS", 3.0);
    }

    static List<Object> oneMotor() {
        List<Object> m = new ArrayList<Object>();
        m.add(Json.obj("name", "m0", "direction", "FORWARD", "encoder", true));
        return m;
    }

    /** A flywheel's params: limits from {@code limits} (key, value pairs), then the other keys. */
    static Map<String, Object> flywheel(Object[] limits, Object... kv) {
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Shooter", "motors", oneMotor(), "units",
                "ticks");
        p.put("limits", Json.obj(limits));
        for (int i = 0; i + 1 < kv.length; i += 2) p.put(String.valueOf(kv[i]), kv[i + 1]);
        return p;
    }

    /** Max speed params: on blocks, power cap 1, top speed 3000 ticks/s, and {@code run} when attend is not null. */
    static Map<String, Object> maxSpeed(String attend) {
        Map<String, Object> p = flywheel(new Object[] {"powerCap", 1.0, "topTps", 3000.0}, "onBlocks", Boolean.TRUE);
        if (attend != null) p.put("run", run(attend));
        return p;
    }

    static int step(TestProcedure p, FakeFlywheelIO io) {
        int r = p.step(io.now);
        io.step(DT);
        return r;
    }

    static int steps(TestProcedure p, FakeFlywheelIO io, double s) {
        int r = RUNNING;
        int k = (int) Math.round(s / DT);
        for (int i = 0; i < k && r == RUNNING; i++) r = step(p, io);
        return r;
    }

    static int step(TestProcedure p, FakeTuneIO io) {
        int r = p.step(io.now);
        io.step(DT);
        return r;
    }

    static int steps(TestProcedure p, FakeTuneIO io, double s) {
        int r = RUNNING;
        int k = (int) Math.round(s / DT);
        for (int i = 0; i < k && r == RUNNING; i++) r = step(p, io);
        return r;
    }

    static String message(TestProcedure p) {
        return (String) p.progress().get("message");
    }

    /** Presses and releases A on {@code g}, one step each; returns the state after the press step. */
    static int tapA(TestProcedure p, FakeFlywheelIO io, GamepadState g) {
        g.a = true;
        int r = step(p, io);
        g.a = false;
        if (r == RUNNING) step(p, io);
        return r;
    }

    /** Runs Max speed through its gate (pressing A) until it asks for the review; fails after 15 s. */
    static void toReview(TestProcedure p, FakeFlywheelIO io, Pads pads) {
        step(p, io);
        assertEquals(RUNNING, tapA(p, io, pads.g1));
        for (int i = 0; i < 1500; i++) {
            if (DriveTests.Proc.REVIEW_PROMPT.equals(message(p))) return;
            assertEquals(String.valueOf(p.result()), RUNNING, step(p, io));
        }
        fail("no review; " + p.result());
    }

    /** A positional lift's params (calibrated, so it has soft limits) with {@code run} when attend is not null. */
    static Map<String, Object> lift(String attend) {
        Map<String, Object> p = Json.obj("type", "lift", "name", "Lift", "motors", oneMotor(), "units", "ticks",
                "calibration", Json.obj("zeroTicks", 100.0, "topTicks", 3100.0),
                "limits", Json.obj("topTps", 2000.0));
        if (attend != null) p.put("run", run(attend));
        return p;
    }

    // ------------------------------------------------------------------------------------------------ plain runs

    @Test
    public void withoutRunMaxSpeedSpinsAtOnceAndAsksForNothing() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed(null), io.now);
        step(p, io);
        step(p, io);
        assertTrue(io.maxWheelPower > 0.9);
        assertEquals(DONE, steps(p, io, 10));
        assertNull(p.result().get("review"));
        assertEquals(0, ((MechanismTests.Proc) p).guardPower(), 0);
        assertTrue(pads.cues.isEmpty());
    }

    // ------------------------------------------------------------------------------------------------ A gate

    @Test
    public void soloMaxSpeedWaitsForAAndItsPromptSaysFullPower() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        assertEquals("press A to start Max speed at full power", message(p));
        // 8 s at the gate: past Max speed's own 7 s cap, which the wait does not count toward
        pads.g2.a = false;
        assertEquals(RUNNING, steps(p, io, 8));
        assertEquals(0, io.maxWheelPower, 0);
        assertTrue(pads.cues.contains("1:CONFIRM"));
        assertEquals(RUNNING, tapA(p, io, pads.g1));
        assertEquals("spinning at power 1.00", message(p));
        steps(p, io, 0.5);
        assertTrue(io.maxWheelPower > 0.9);
    }

    @Test
    public void theGatePromptNamesALowerPower() throws Exception {
        Kinetic.tuning.maxPower(0.8);
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        Map<String, Object> params = maxSpeed("stand");
        params.put("power", 0.8);
        p.start(params, io.now);
        assertEquals("press A to start Max speed at power 0.8", message(p));
        p.stopOutputs();
    }

    @Test
    public void theGateEndsTheTestAfter30sWithoutA() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("walk"), io.now);
        assertEquals(FAULT, steps(p, io, 31));
        assertEquals(DriveTests.Proc.GATE_TIMEOUT, p.result().get("error"));
        assertEquals(0, io.maxWheelPower, 0);
        assertEquals(1, io.restoreCalls);
    }

    @Test
    public void aVirtualGamepadNeverOpensTheGate() throws Exception {
        pads.injected2 = true;
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        step(p, io);
        assertEquals(RUNNING, tapA(p, io, pads.g2));
        steps(p, io, 1);
        assertEquals(0, io.maxWheelPower, 0);
        assertTrue(message(p).startsWith("press A to start"));
        p.stopOutputs();
    }

    @Test
    public void anAHeldAtTheStartDoesNotOpenTheGate() throws Exception {
        pads.g1.a = true;
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        steps(p, io, 1);
        assertEquals(0, io.maxWheelPower, 0);
        pads.g1.a = false;
        step(p, io);
        assertEquals(RUNNING, tapA(p, io, pads.g1));
        steps(p, io, 0.3);
        assertTrue(io.maxWheelPower > 0.9);
        p.stopOutputs();
    }

    @Test
    public void aHeldRunHasNoGateAndNoReview() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("hold"), io.now);
        steps(p, io, 0.3);
        assertTrue(io.maxWheelPower > 0.9);
        assertEquals(DONE, steps(p, io, 10));
        assertNull(p.result().get("review"));
    }

    // ------------------------------------------------------------------------------------------------ review

    @Test
    public void aKeepsTheResult() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        toReview(p, io, pads);
        assertEquals(1, io.restoreCalls); // the motors are put back while the person answers
        assertEquals(RUNNING, steps(p, io, 5));
        assertEquals(DONE, tapA(p, io, pads.g1));
        Map<String, Object> r = p.result();
        assertEquals("keep", r.get("review"));
        assertTrue(r.get("peakTps") instanceof Number);
        assertEquals(1, io.restoreCalls);
    }

    @Test
    public void xRunsAgainAndBOrBackDiscards() throws Exception {
        String[][] cases = {{"x", "again"}, {"b", "discard"}, {"back", "discard"}};
        for (String[] c : cases) {
            pads.g1.x = pads.g1.b = pads.g1.back = false;
            FakeFlywheelIO io = new FakeFlywheelIO(1);
            TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
            p.start(maxSpeed("stand"), io.now);
            toReview(p, io, pads);
            if ("x".equals(c[0])) pads.g1.x = true;
            else if ("b".equals(c[0])) pads.g1.b = true;
            else pads.g1.back = true;
            assertEquals(c[0], FAULT, step(p, io));
            Map<String, Object> r = p.result();
            assertEquals(c[0], c[1], r.get("review"));
            assertEquals(c[0], Boolean.TRUE, r.get("stopped"));
            assertEquals(c[0], KineticTestGuard.STOP_KEY, r.get("error"));
        }
        pads.g1.x = pads.g1.b = pads.g1.back = false;
    }

    @Test
    public void aStopFromTheRunnersGuardDuringTheReviewKeepsItsAnswer() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        toReview(p, io, pads);
        pads.g1.b = true;
        p.stopOutputs(); // the runner's guard saw B before this step
        assertEquals("discard", p.result().get("review"));
        pads.g1.b = false;
    }

    @Test
    public void aVirtualGamepadsStopKeyStopsTheReviewWithNoAnswer() throws Exception {
        pads.injected2 = true;
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        toReview(p, io, pads);
        pads.g2.x = true;
        assertEquals(FAULT, step(p, io));
        assertNull(p.result().get("review"));
        pads.g2.x = false;
    }

    @Test
    public void withNoAnswerIn20sTheResultStands() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("MAX_SPEED");
        p.start(maxSpeed("stand"), io.now);
        toReview(p, io, pads);
        assertEquals(RUNNING, steps(p, io, 19.5));
        assertEquals(DONE, steps(p, io, 1));
        assertNull(p.result().get("review"));
    }

    @Test
    public void readsHandRunsJogAndSetpointRunAreNotReviewed() throws Exception {
        for (String attend : new String[] {"read", "hand"}) {
            FakeTuneIO io = new FakeTuneIO(1);
            MechanismTests tests = new MechanismTests(io);
            Custom p = new Custom(tests, "STEP");
            p.out = 0.1;
            p.start(lift(attend), io.now);
            assertEquals(attend, DONE, steps(p, io, 2));
            assertNull(p.result().get("review"));
        }
        MechanismTests tests = new MechanismTests(new FakeTuneIO(1));
        assertFalse(((MechanismTests.Proc) tests.create("JOG")).reviewed());
        tests = new MechanismTests(new FakeTuneIO(1));
        assertFalse(((MechanismTests.Proc) tests.create("SETPOINT_RUN")).reviewed());
        tests = new MechanismTests(new FakeTuneIO(1));
        assertTrue(((MechanismTests.Proc) tests.create("STEP")).reviewed());
    }

    @Test
    public void aStandBackResultOfAnyReviewedTestWaitsForTheAnswer() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        Custom p = new Custom(new MechanismTests(io), "STEP");
        p.out = 0.1;
        p.start(lift("stand"), io.now);
        assertEquals(RUNNING, steps(p, io, 2));
        assertEquals(DriveTests.Proc.REVIEW_PROMPT, message(p));
        assertEquals(0, io.power[0], 0);
        pads.g1.a = true;
        assertEquals(DONE, step(p, io));
        pads.g1.a = false;
        assertEquals("keep", p.result().get("review"));
        assertEquals(Boolean.TRUE, p.result().get("custom"));
    }

    // ------------------------------------------------------------------------------------------------ guard feed

    @Test
    public void theGuardSeesThePowerBeyondTheHoldOnlyWhileTheStallRuleIsArmed() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        io.battery = 12;
        Custom p = new Custom(new MechanismTests(io), "STEP");
        p.out = 0.5;
        p.hold = 2.4; // 0.2 power at 12 V
        p.endS = 100;
        p.start(lift("stand"), io.now);
        steps(p, io, 0.1);
        assertEquals(0.3, p.guardPower(), 1e-6);
        assertEquals(2000, p.guardTopSpeed(), 0);
        assertTrue(Double.isNaN(p.guardTurnRate()));
        assertFalse(p.guardStallAfterMotion());
        p.hold = -2.4; // a hold the other way: never more than the power sent
        steps(p, io, 0.1);
        assertEquals(0.5, p.guardPower(), 1e-6);
        p.moving = false; // holding still, or a search for where motion starts: not a stall
        steps(p, io, 0.1);
        assertEquals(0, p.guardPower(), 0);
        p.stopOutputs();
    }

    @Test
    public void withoutRunTheGuardSeesNoPower() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        Custom p = new Custom(new MechanismTests(io), "STEP");
        p.out = 0.5;
        p.endS = 100;
        p.start(lift(null), io.now);
        steps(p, io, 0.1);
        assertEquals(0, p.guardPower(), 0);
        p.stopOutputs();
    }

    @Test
    public void theRunnerStopsACreepUnder2PercentOfTheTopSpeed() throws Exception {
        CreepIO io = new CreepIO();
        io.creepTps = 40; // above the test's own stall speed (20 ticks/s), under 2% of 3000
        KineticTestRunner runner = KineticTestRunner.forMechanism(io, "Kinetic Mechanism Tuning", null);
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        runner.attach(sink);
        Map<String, Object> params = flywheel(new Object[] {"topTps", 3000.0}, "run", run("stand"));
        runner.start("COAST", Json.obj("kind", "mechanism", "name", "Shooter"), params);
        loops(runner, io, 30); // 0.6 s
        assertTrue(runner.running());
        loops(runner, io, 20);
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_STALL_MECHANISM, sink.last("testResult").get("message"));
        assertTrue(io.maxPower >= 0.3);
    }

    @Test
    public void theRunnerKeepsAMechanismAbove2PercentRunning() throws Exception {
        CreepIO io = new CreepIO();
        io.creepTps = 80; // over 2% of 3000
        KineticTestRunner runner = KineticTestRunner.forMechanism(io, "Kinetic Mechanism Tuning", null);
        runner.attach(new KineticTestRunnerTest.Sink());
        Map<String, Object> params = flywheel(new Object[] {"topTps", 3000.0}, "run", run("stand"));
        runner.start("COAST", Json.obj("kind", "mechanism", "name", "Shooter"), params);
        loops(runner, io, 50); // 1 s
        assertTrue(runner.running());
        runner.stop("done");
    }

    static void loops(KineticTestRunner runner, CreepIO io, int n) {
        for (int i = 0; i < n; i++) {
            io.step(0.02);
            runner.heartbeat(true);
            runner.step(io.now);
        }
    }

    // ------------------------------------------------------------------------------------------------ top speed

    @Test
    public void theTopSpeedComesFromTheAppThenTheTypedMotorThenTheConfiguration() {
        Map<String, Object> p = flywheel(new Object[] {"topTps", 2500.0});
        p.put("physics", Json.obj("motorOther", Json.obj("freeRpm", 6000.0, "encoderCountsPerRev", 28.0)));
        MechanismTests.ratedSpeeds(new MechanismTests.RatedSpeeds() {
            @Override
            public double ratedTicksPerSecond(String motor) {
                return "m0".equals(motor) ? 1500 : Double.NaN;
            }
        });
        assertEquals(2500, MechanismTests.topTps(MechanismTests.Config.parse(p)), 1e-9);
        p.put("limits", Json.obj());
        assertEquals(2800, MechanismTests.topTps(MechanismTests.Config.parse(p)), 1e-9);
        p.remove("physics");
        assertEquals(1500, MechanismTests.topTps(MechanismTests.Config.parse(p)), 1e-9);
        MechanismTests.ratedSpeeds(new MechanismTests.RatedSpeeds() {
            @Override
            public double ratedTicksPerSecond(String motor) {
                throw new IllegalStateException("no motor type");
            }
        });
        assertTrue(Double.isNaN(MechanismTests.topTps(MechanismTests.Config.parse(p))));
        MechanismTests.ratedSpeeds(null);
        assertTrue(Double.isNaN(MechanismTests.topTps(MechanismTests.Config.parse(p))));
    }

    @Test
    public void aSoloRunThatDrivesMotorsIsRefusedWithoutATopSpeed() throws Exception {
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("COAST");
        try {
            p.start(flywheel(new Object[0], "run", run("stand")), io.now);
            fail("a solo run needs the top speed");
        } catch (IllegalStateException e) {
            assertEquals(MechanismTests.REFUSED_TOP_SPEED, e.getMessage());
        }
        assertEquals(0, io.maxWheelPower, 0);
        assertEquals(1, io.restoreCalls);
        // without run, nothing needs it
        io = new FakeFlywheelIO(1);
        p = new MechanismTests(io).create("COAST");
        p.start(flywheel(new Object[0]), io.now);
        assertEquals(RUNNING, step(p, io));
        p.stopOutputs();
    }

    @Test
    public void testsThatDriveNoMotorsNeedNoTopSpeed() throws Exception {
        // the read-only checks
        FakeFlywheelIO io = new FakeFlywheelIO(1);
        TestProcedure p = new MechanismTests(io).create("CHECKS");
        List<Object> ids = new ArrayList<Object>();
        ids.add("runMode");
        p.start(flywheel(new Object[0], "checks", ids, "run", run("read")), io.now);
        assertEquals(1, ((MechanismTests.Proc) p).guardTopSpeed(), 0);
        assertEquals(DONE, steps(p, io, 5));
        // a moving check needs it
        io = new FakeFlywheelIO(1);
        p = new MechanismTests(io).create("CHECKS");
        ids.add("stall");
        try {
            p.start(flywheel(new Object[0], "checks", ids, "run", run("stand")), io.now);
            fail("the Stall check moves the flywheel");
        } catch (IllegalStateException e) {
            assertEquals(MechanismTests.REFUSED_TOP_SPEED, e.getMessage());
        }
    }

    // ------------------------------------------------------------------------------------------------ SWEEP

    @Test
    public void sweepReadsNoGamepadAndNeverAsksForA() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        TestProcedure p = new MechanismTests(io).create("SWEEP");
        Map<String, Object> params = Json.obj("type", "lift", "name", "Lift", "motors", oneMotor(), "units", "ticks",
                "run", run("hand"));
        p.start(params, io.now);
        assertEquals(1, ((MechanismTests.Proc) p).guardTopSpeed(), 0); // no top speed needed: nothing is powered
        for (int i = 0; i < 5; i++) {
            pads.g1.a = true; // the app's Calibrate marks with gamepad A
            assertEquals(RUNNING, step(p, io));
            pads.g1.a = false;
            assertEquals(RUNNING, step(p, io));
        }
        assertEquals("move it by hand from stop to stop", message(p));
        assertTrue(pads.cues.isEmpty());
        p.stopOutputs(); // the app ends a sweep
        assertEquals(DONE, ((MechanismTests.Proc) p).state);
        assertNull(p.result().get("review"));
    }

    @Test
    public void aSweepThroughTheRunnerIgnoresAButStopsOnX() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        KineticTestRunner runner = KineticTestRunner.forMechanism(io, "Kinetic Mechanism Tuning", null);
        KineticTestRunnerTest.Sink sink = new KineticTestRunnerTest.Sink();
        runner.attach(sink);
        Map<String, Object> params = Json.obj("type", "lift", "name", "Lift", "motors", oneMotor(), "units", "ticks",
                "run", run("hand"));
        runner.start("SWEEP", Json.obj("kind", "mechanism", "name", "Lift"), params);
        for (int i = 0; i < 20; i++) {
            pads.g1.a = i % 2 == 0;
            io.now += 20 * MS;
            runner.heartbeat(true);
            runner.step(io.now);
        }
        pads.g1.a = false;
        assertTrue(runner.running());
        pads.g1.x = true;
        io.now += 20 * MS;
        runner.heartbeat(true);
        runner.step(io.now);
        pads.g1.x = false;
        assertFalse(runner.running());
        assertEquals(KineticTestGuard.STOP_KEY, sink.last("testResult").get("message"));
    }

    // ------------------------------------------------------------------------------------------------ stops

    @Test
    public void xBAndBackStopASoloRun() throws Exception {
        for (String k : new String[] {"x", "b", "back"}) {
            FakeTuneIO io = new FakeTuneIO(1);
            Custom p = new Custom(new MechanismTests(io), "STEP");
            p.out = 0.1;
            p.endS = 100;
            p.start(lift("stand"), io.now);
            steps(p, io, 0.1);
            if ("x".equals(k)) pads.g1.x = true;
            else if ("b".equals(k)) pads.g1.b = true;
            else pads.g1.back = true;
            assertEquals(k, FAULT, step(p, io));
            assertEquals(k, KineticTestGuard.STOP_KEY, p.result().get("error"));
            assertEquals(k, 0, io.power[0], 0);
            pads.g1.x = pads.g1.b = pads.g1.back = false;
        }
    }

    @Test
    public void competitionModeStopsASoloRun() throws Exception {
        FakeTuneIO io = new FakeTuneIO(1);
        Custom p = new Custom(new MechanismTests(io), "STEP");
        p.out = 0.1;
        p.endS = 100;
        p.start(lift("stand"), io.now);
        steps(p, io, 0.1);
        Kinetic.competitionMode(true);
        assertEquals(FAULT, step(p, io));
        assertEquals(KineticTestGuard.STOP_COMPETITION, p.result().get("error"));
        assertEquals(0, io.power[0], 0);
    }
}
