// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadState;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneLimits;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * The robot library's solo rules in the simulator (SOLO-TESTING-SPEC §5 Phase C, lane solo-c3): the simulator's gamepad
 * platform ({@link SimSoloPads}) gives the tests the injected gamepads, so a Max speed run with {@code params.run} waits
 * at "press A to start", goes on A, and stops on B; the review's keep, again, and discard arrive in
 * {@code values.review}; a mechanism run that turns slower than 2% of its top speed stops as a stall; the simulator's
 * rated speeds keep a mechanism solo run from being refused; the Device Tester's power stays within the output cap; the
 * Driver Station lines add the cap and the prompt; and runs without {@code params.run} (VALIDATE's path in
 * {@code params.path} too) run as before. Synthetic data only; no server.
 */
public class SoloRunSimTest {
    static final double DT = 0.02;
    /** The library's review prompt and answers (DriveTests.Proc, package-private there). */
    static final String REVIEW_PROMPT = "press A to keep the result, X to run again, or B to discard it";
    static final String KEEP = "keep", AGAIN = "again", DISCARD = "discard";

    /** The two injected gamepads the platform reads (a Kinetic virtual gamepad, in the simulator). */
    private final GamepadState[] pads = new GamepadState[3];
    private double clock;
    private SimSoloPads platform;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        TuneLimits.setTeamMax(Double.NaN);
        MechanismTests.ratedSpeeds(null);
        pads[1] = new GamepadState();
        pads[2] = new GamepadState();
        platform = new SimSoloPads(new SimSoloPads.Pads() {
            @Override
            public GamepadState pad(int slot) {
                return pads[slot];
            }
        }, new SimSoloPads.Clock() {
            @Override
            public double t() {
                return clock;
            }
        });
        platform.register();
    }

    @After
    public void tearDown() {
        platform.unregister();
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(Double.NaN);
        MechanismTests.ratedSpeeds(null);
    }

    static Map<String, Object> run(String attend) {
        return Json.obj("attend", attend, "countdownS", 3.0);
    }

    // ------------------------------------------------------------------------------------------------ drive

    private DriveHarness drive() {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 3);
        return h;
    }

    /** One loop of the harness with the simulated clock. */
    private void loop(DriveHarness h) {
        h.loop(DT);
        clock += DT;
    }

    /** Loops until the runner ends or {@code maxS}; presses A (one press) at every gate; answers the review with {@code key}. */
    private DriveHarness.Run runAnswering(DriveHarness h, String test, Map<String, Object> params, char key, double maxS)
            throws Exception {
        h.start(test, params);
        double t0 = h.plant().time();
        boolean down = false;
        while (h.runner().running() && h.plant().time() - t0 < maxS) {
            String line = h.rig.soloPrompt.line();
            GamepadState g = pads[1];
            if (down) {
                g.a = g.x = g.b = false;
                down = false;
            } else if (line != null && line.startsWith("press A to start")) {
                g.a = true;
                down = true;
            } else if (REVIEW_PROMPT.equals(line)) {
                if (key == 'a') g.a = true;
                else if (key == 'x') g.x = true;
                else g.b = true;
                down = true;
            }
            loop(h);
        }
        g1Release();
        return h.collect(test, params);
    }

    private void g1Release() {
        pads[1].a = pads[1].b = pads[1].x = pads[1].back = false;
    }

    @Test
    public void maxSpeedWaitsForAThenRunsAndBStopsIt() throws Exception {
        DriveHarness h = drive();
        Map<String, Object> params = Json.obj("run", run("stand"));
        h.start("VMAX", params);
        double x0 = h.plant().x(), y0 = h.plant().y();
        for (int i = 0; i < 50; i++) loop(h); // 1 s with no A
        assertTrue("still waiting", h.runner().running());
        String line = h.rig.soloPrompt.line();
        assertNotNull("the prompt is shown", line);
        assertTrue(line, line.startsWith("press A to start "));
        assertTrue(line, line.contains("(power up to "));
        assertEquals("nothing moved while the gate waits", 0, Math.hypot(h.plant().x() - x0, h.plant().y() - y0), 1e-6);
        assertSame("the confirm cue on gamepad 1", GamepadFeedback.Cue.CONFIRM, platform.lastCue[1]);
        assertSame("and on gamepad 2", GamepadFeedback.Cue.CONFIRM, platform.lastCue[2]);
        // A: the trial runs and the robot moves
        pads[1].a = true;
        loop(h);
        pads[1].a = false;
        for (int i = 0; i < 40; i++) loop(h);
        assertTrue("running after A", h.runner().running());
        assertNull("no prompt while it runs", h.rig.soloPrompt.line());
        assertTrue("the robot moved", Math.hypot(h.plant().x() - x0, h.plant().y() - y0) > 1);
        // B on gamepad 2: it stops
        pads[2].b = true;
        for (int i = 0; i < 5 && h.runner().running(); i++) loop(h);
        pads[2].b = false;
        assertFalse("B stopped it", h.runner().running());
        DriveHarness.Run r = h.collect("VMAX", params);
        assertFalse(r.toString(), r.ok());
        assertEquals(KineticTestGuard.STOP_KEY, r.message());
    }

    @Test
    public void theReviewAnswersArriveInValuesReview() throws Exception {
        String[] expect = {KEEP, AGAIN, DISCARD};
        char[] keys = {'a', 'x', 'b'};
        for (int i = 0; i < keys.length; i++) {
            DriveHarness h = drive();
            DriveHarness.Run r = runAnswering(h, "VMAX", Json.obj("run", run("stand")), keys[i], 60);
            assertFalse("ended", h.runner().running());
            Map<String, Object> v = r.values();
            assertNotNull(r.toString(), v);
            assertEquals(r.toString(), expect[i], v.get("review"));
            assertEquals("keep is a done result; again and discard stop it", i == 0, r.ok());
        }
    }

    @Test
    public void aHeldRunIsNeverGatedOrReviewed() throws Exception {
        DriveHarness h = drive();
        h.start("VMAX", Json.obj("run", Json.obj("attend", "hold", "countdownS", 0.0)));
        loop(h);
        loop(h);
        assertNull("no gate on a held run", h.rig.soloPrompt.line());
    }

    @Test
    public void aRunWithoutParamsRunIsUnchanged() throws Exception {
        DriveHarness h = drive();
        DriveHarness.Run r = h.run("VMAX", Json.obj(), 60);
        assertTrue(r.toString(), r.ok());
        assertNull("no review without params.run", r.values().get("review"));
        assertNull("no gamepad cue without params.run", platform.lastCue[1]);
    }

    @Test
    public void validateWithParamsPathAndRunRunsTheLine() throws Exception {
        DriveHarness h = drive();
        // a solo robot (1.9.3 or later) gets the path in params.path and the run descriptor in params.run
        h.start("VALIDATE", Json.obj("path", "Line", "run", Json.obj("attend", "stand", "countdownS", 3.0, "loopS", 60.0)));
        assertTrue("VALIDATE started on Line", h.runner().running());
        assertEquals("VALIDATE", h.runner().runningTest());
        h.rig.handle("testStop", Json.obj("t", "testStop"));
    }

    // ------------------------------------------------------------------------------------------------ mechanism

    private static Map<String, Object> launcher(Object... limits) {
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Launcher", "motors", Arrays.asList(
                Json.obj("name", KineticSim.MechanismRig.LAUNCHER, "direction", "FORWARD", "encoder", true)),
                "units", "rev", "ticksPerUnit", 28.0);
        Map<String, Object> l = Json.obj("powerCap", 1.0);
        for (int i = 0; i + 1 < limits.length; i += 2) l.put(String.valueOf(limits[i]), limits[i + 1]);
        p.put("limits", l);
        p.put("onBlocks", Boolean.TRUE); // Max speed's confirmation
        return p;
    }

    /**
     * A KineticSim in Kinetic Mechanism Tuning with this test's gamepads injected, its INIT hook run: the simulator's
     * gamepad platform and the rated speeds.
     */
    private KineticSim mechanismSim(KineticSim.MechanismRig rig) {
        KineticSim s = new KineticSim();
        s.mechRig = rig;
        s.active = KineticCore.MECHANISM_TUNING_OPMODE;
        s.gamepad1 = pads[1]; // as a Kinetic virtual gamepad injects them
        s.gamepad2 = pads[2];
        s.soloInit();
        return s;
    }

    @Test
    public void theSimulatorsRatedSpeedsKeepAMechanismSoloRunFromBeingRefused() throws Exception {
        KineticSim.MechanismRig rig = MechanismRigTest.rig();
        KineticSim s = mechanismSim(rig);
        assertTrue("the platform is the simulator's", GamepadFeedback.platform() instanceof SimSoloPads);
        double rated = rig.ratedTicksPerSecond(KineticSim.MechanismRig.LAUNCHER);
        assertTrue("" + rated, rated > 1000);
        DriveHarness.Sink sink = new DriveHarness.Sink();
        rig.teamInit();
        rig.newRunner(null);
        rig.attach(sink);
        Map<String, Object> params = launcher();
        params.put("run", run("stand"));
        rig.runner().start("MAX_SPEED", Json.obj("kind", TestHandler.KIND_MECHANISM, "group", "Launcher"), params);
        assertTrue("started with the rated speed", rig.runner().running());
        for (int i = 0; i < 20 && rig.soloPrompt.line() == null; i++) { // progress goes out every 200 ms
            rig.runner().heartbeat(true);
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, KineticSim.MechanismRig.OTHER_LOAD_A);
        }
        String line = rig.soloPrompt.line();
        assertNotNull("Max speed waits for A", line);
        assertTrue(line, line.startsWith("press A to start ") && line.endsWith(" at full power"));
        rig.handle("testStop", Json.obj("t", "testStop"));
        s.soloStop();
        assertNull("stop removes the platform", GamepadFeedback.platform());
        platform.register(); // tearDown's
    }

    /** Runs a Launcher STEP (4 V) with params.run until it ends, keeping the result at the review; returns the result. */
    private Map<String, Object> launcherStep(KineticSim.MechanismRig rig, Map<String, Object> params) throws Exception {
        DriveHarness.Sink sink = new DriveHarness.Sink();
        rig.teamInit();
        rig.newRunner(null);
        rig.attach(sink);
        params.put("run", run("stand"));
        rig.runner().start("STEP", Json.obj("kind", TestHandler.KIND_MECHANISM, "group", "Launcher"), params);
        boolean down = false;
        for (double t = 0; t < 10 && rig.runner().running(); t += DT) {
            if (down) {
                pads[1].a = false;
                down = false;
            } else if (REVIEW_PROMPT.equals(rig.soloPrompt.line())) {
                pads[1].a = true;
                down = true;
            }
            rig.runner().heartbeat(true);
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, KineticSim.MechanismRig.OTHER_LOAD_A);
            clock += DT;
        }
        pads[1].a = false;
        assertFalse(rig.runner().running());
        Map<String, Object> res = sink.last("testResult");
        assertNotNull(res);
        return res;
    }

    @Test
    public void aMechanismSoloRunSlowerThanTwoPercentOfTopSpeedStopsAsAStall() throws Exception {
        // a top speed so high that the flywheel's whole speed range is under 2% of it: the runner's guard stops it
        Map<String, Object> res = launcherStep(MechanismRigTest.rig(), launcher("topTps", 1e6));
        assertEquals(String.valueOf(res), KineticTestGuard.STOP_STALL_MECHANISM, res.get("message"));
        // the simulator's rated speed (free speed times counts): the same step spins well above 2% and is kept
        KineticSim.MechanismRig rig = MechanismRigTest.rig();
        KineticSim s = mechanismSim(rig);
        res = launcherStep(rig, launcher());
        s.soloStop();
        platform.register();
        assertEquals(String.valueOf(res), Boolean.TRUE, res.get("ok"));
        @SuppressWarnings("unchecked")
        Map<String, Object> v = (Map<String, Object>) res.get("values");
        assertEquals("kept at the review", KEEP, v.get("review"));
    }

    // ------------------------------------------------------------------------------------------------ Device Tester

    private static KineticSim tester() {
        KineticSim s = new KineticSim();
        s.simHubs = new KineticSim.SimHubs(s, 2);
        for (String m : new String[]{Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) s.motors.put(m, new double[3]);
        s.active = KineticCore.DEVICE_TESTER_OPMODE;
        s.state = "RUNNING";
        s.testerReset();
        return s;
    }

    @Test
    public void theDeviceTestersPowerStaysWithinTheOutputCap() {
        KineticSim s = tester();
        assertEquals(Hardware.INTAKE_MOTOR + " power = 0.600, limited by the output cap",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", 1.0));
        assertEquals("the Last line shows the power sent", Hardware.INTAKE_MOTOR + ": power 0.600", s.testerLast);
        assertEquals(Hardware.INTAKE_MOTOR + " power = -0.600, limited by the output cap",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", -0.9));
        assertEquals("under the cap: the robot's plain reply", Hardware.INTAKE_MOTOR + " power = 0.500",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", 0.5));
        Kinetic.tuning.maxPower(0.4);
        assertEquals(Hardware.INTAKE_MOTOR + " power = 0.400, limited by the output cap",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", 0.5));
        Kinetic.tuning.maxPower(1.0);
        assertEquals("the team's cap of 1 lifts the Kinetic default", Hardware.INTAKE_MOTOR + " power = 0.900",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", 0.9));
        assertEquals("above 1 is still clamped to 1 with the plain reply", Hardware.INTAKE_MOTOR + " power = 1.500",
                s.testerCommand(Hardware.INTAKE_MOTOR, "power", 1.5));
    }

    // ------------------------------------------------------------------------------------------------ Driver Station lines

    @Test
    public void theTuningLinesAddTheCapAndThePrompt() {
        KineticSim s = new KineticSim();
        SimSoloPads.Prompt prompt = new SimSoloPads.Prompt();
        List<String[]> items = new ArrayList<String[]>();
        s.soloLines(items, prompt);
        assertEquals(1, items.size());
        assertEquals("Output cap 0.6 (Kinetic default)", items.get(0)[1]);
        prompt.read("{\"t\":\"testProgress\",\"test\":\"VMAX\",\"state\":\"running\",\"elapsedS\":1.0,"
                + "\"message\":\"press A to start the forward run (power up to 0.6)\"}");
        items.clear();
        s.soloLines(items, prompt);
        assertEquals(2, items.size());
        assertEquals("Gamepad: press A to start the forward run (power up to 0.6)", items.get(1)[1]);
        prompt.read("{\"t\":\"testProgress\",\"test\":\"VMAX\",\"state\":\"running\",\"elapsedS\":2.0,"
                + "\"message\":\"forward\"}");
        assertNull("a phase is not a prompt", prompt.line());
        prompt.read("{\"t\":\"testProgress\",\"test\":\"VMAX\",\"state\":\"running\",\"elapsedS\":3.0,"
                + "\"message\":\"" + REVIEW_PROMPT + "\"}");
        assertEquals(REVIEW_PROMPT, prompt.line());
        prompt.read("{\"t\":\"testResult\",\"test\":\"VMAX\",\"ok\":true}");
        assertNull("the result ends the prompt", prompt.line());
        Kinetic.tuning.maxPower(0.8);
        items.clear();
        s.soloLines(items, prompt);
        assertEquals("Output cap 0.8", items.get(0)[1]);
    }

    @Test
    public void cuesAreTopicsPerGamepad() {
        clock = 2.5;
        assertTrue(GamepadFeedback.cue(pads[2], GamepadFeedback.Cue.DONE));
        assertSame(GamepadFeedback.Cue.DONE, platform.lastCue[2]);
        assertNull(platform.lastCue[1]);
        assertFalse("a pad that is not injected is not ours", platform.cue(new GamepadState(), GamepadFeedback.Cue.DONE));
        assertSame("pad(1) is the injected gamepad 1", pads[1], platform.pad(1));
        assertNull(platform.pad(3));
        assertEquals(-1, platform.buttons(pads[1]));
    }
}
