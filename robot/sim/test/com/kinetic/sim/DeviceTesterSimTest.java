// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.SimFaults;

import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

/**
 * The simulator's Device Tester checks and servo setup (MECHANISM-TOOLS-SPEC §4.8 (d), (e), (g); plan item 7a S4),
 * mirroring {@code KineticDeviceTester} (7a L5): the sign check flags each mechanism fault, the pair nudge stops on
 * divergence, the result topics are empty while a check runs and after an interruption, the servo clamp, the PWM range
 * put back at the OpMode stop, the refusals while a trip is latched, and the limits of {@code DEVICE_TESTER_CHECKS}.
 * The whole simulator steps with {@code --profile mechanisms} (the built-in motor fallback, no catalog file); the
 * Device Tester is in INIT and then running. Synthetic data only; no server.
 */
public class DeviceTesterSimTest {
    private static final String LAUNCHER = KineticSim.MechanismRig.LAUNCHER, LIFT_LEFT = KineticSim.MechanismRig.LIFT_LEFT,
            LIFT_RIGHT = KineticSim.MechanismRig.LIFT_RIGHT, WRIST = KineticSim.MechanismRig.WRIST;
    private static final String PAIR_LIFT = LIFT_LEFT + "\n" + LIFT_RIGHT;

    private KineticSim s;
    private KineticSim.SimOpModeControl ops;
    private int tick;

    @Before
    public void setUp() {
        s = new KineticSim();
        s.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_MECHANISMS));
        s.mechRig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
        s.simHubs = new KineticSim.SimHubs(s, KineticSim.defaultHubs(KineticSim.PROFILE_MECHANISMS));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.mechRig.addDevices(s.motors, s.servos);
        s.setUpRoleTopics();
        s.mechRig.setUpTopics();
        s.simHubs.readToggles();
        ops = s.new SimOpModeControl();
        ops.init(KineticCore.DEVICE_TESTER_OPMODE);
        step(1);
        ops.start();
        step(20); // the lift and the arm settle on their lower stops
    }

    /** {@code n} whole simulator steps (commands, the tester, the physics, the hubs). */
    private void step(int n) {
        for (int i = 0; i < n; i++) s.step(tick++);
    }

    private String cmd(String name, String prop, double value) {
        return s.testerCommand(name, prop, value);
    }

    /** The message the tester refuses with (fails when it accepts). */
    private String refusal(String name, String prop, double value) {
        try {
            s.testerCommand(name, prop, value);
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted " + name + " " + prop + " " + value);
        return null;
    }

    private static Object topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        return t == null ? null : t.value();
    }

    private void fault(String flag) {
        s.mechRig.faults.set(flag, true, Double.NaN);
    }

    /** A whole sign check: queued, empty while it runs (15 steps of 20 ms), then its result. */
    private String signCheck(String motor, double power) {
        assertEquals("Sign check on " + motor + " at power " + KineticSim.format3(power), cmd(motor, "signCheck", power));
        step(1);
        assertNotNull("it runs", s.testerRun);
        assertEquals("empty while it runs", "", topic(KineticSim.signTopic(motor)));
        step(14);
        assertEquals("still empty after 280 ms", "", topic(KineticSim.signTopic(motor)));
        assertEquals(power, s.motors.get(motor)[0], 1e-9);
        step(1);
        assertNull("over after 300 ms", s.testerRun);
        assertEquals("its motor stops", 0, s.motors.get(motor)[0], 0);
        return (String) topic(KineticSim.signTopic(motor));
    }

    // ------------------------------------------------------------------------------------------------ sign check

    @Test
    public void theSignCheckReadsOkOnAGoodMotor() {
        assertEquals("ok", signCheck(LAUNCHER, 0.2));
        assertTrue(s.testerLast, s.testerLast.startsWith("Sign check launcher: ok ("));
        assertEquals("ok", signCheck(Hardware.INTAKE_MOTOR, 0.15));
    }

    @Test
    public void aReversedMotorReadsReversed() {
        fault(SimFaults.REVERSED_MOTOR);
        assertEquals("reversed", signCheck(LAUNCHER, 0.25));
    }

    @Test
    public void aReversedEncoderReadsReversed() {
        fault(SimFaults.REVERSED_ENCODER);
        assertEquals("reversed", signCheck(LAUNCHER, 0.2));
    }

    @Test
    public void aDeadEncoderReadsNoEncoderChange() {
        fault(SimFaults.ENCODER_DEAD);
        assertEquals("no encoder change", signCheck(LAUNCHER, 0.2));
    }

    @Test
    public void aMotorDrivingIntoItsStopReadsCurrentWithNoMotionOnlyWithTheCurrentChecksOn() {
        // reversed, liftLeft drives the lift down into its bottom stop: no motion, about 2 A
        fault(SimFaults.REVERSED_MOTOR);
        assertEquals("current with no motion", signCheck(LIFT_LEFT, 0.2));
        assertTrue(s.testerGuard.meanAmps(LIFT_LEFT) >= KineticSim.STALL_AMPS);
        assertNull("below the 8 A limit: no trip", s.testerGuard.tripped());
        cmd(null, "currentLimit", 0);
        step(1);
        assertEquals("no encoder change", signCheck(LIFT_LEFT, 0.2));
    }

    @Test
    public void theSignCheckRefusesWithTheRobotsTexts() {
        assertEquals("The sign check power must be 0.15 to 0.25 (got 0.300)", refusal(LAUNCHER, "signCheck", 0.3));
        assertEquals("The sign check power must be 0.15 to 0.25 (got -0.200)", refusal(LAUNCHER, "signCheck", -0.2));
        assertEquals("Value must be finite", refusal(LAUNCHER, "signCheck", Double.NaN));
        assertEquals("'" + Hardware.FEEDER + "' is not a motor; the sign check needs a motor and its encoder",
                refusal(Hardware.FEEDER, "signCheck", 0.2));
        assertEquals("'wrist' is not a motor; the sign check needs a motor and its encoder",
                refusal(WRIST, "signCheck", 0.2));
        assertEquals("No motor named 'liftDown' in the active configuration",
                refusal(KineticSim.MechanismRig.LIFT_DOWN, "signCheck", 0.2));
        cmd(Hardware.INTAKE_MOTOR, "power", 0.3);
        assertEquals("Stop the other motors first: the sign check runs only while nothing else moves",
                refusal(LAUNCHER, "signCheck", 0.2));
        cmd(Hardware.INTAKE_MOTOR, "power", 0);
        cmd(LAUNCHER, "signCheck", 0.2);
        step(1);
        assertEquals("Stop the other motors first: the pair nudge runs only while nothing else moves",
                refusal(PAIR_LIFT, "pairNudge", 0.2));
    }

    // ------------------------------------------------------------------------------------------------ interruptions

    @Test
    public void aNonzeroCommandToAnotherDeviceInterruptsTheCheckAndItsResultStaysEmpty() {
        cmd(LAUNCHER, "signCheck", 0.2);
        step(3);
        cmd(Hardware.FEEDER, "power", 0); // a zero command to another device: no interruption
        step(1);
        assertNotNull(s.testerRun);
        cmd(Hardware.INTAKE_MOTOR, "power", 0.3);
        step(1);
        assertNull("interrupted", s.testerRun);
        assertEquals(0, s.motors.get(LAUNCHER)[0], 0);
        assertEquals("the other device runs", 0.3, s.motors.get(Hardware.INTAKE_MOTOR)[0], 1e-9);
        step(20);
        assertEquals("", topic(KineticSim.signTopic(LAUNCHER)));
    }

    @Test
    public void anyCommandToOneOfItsMotorsInterruptsIt() {
        cmd(PAIR_LIFT, "pairNudge", 0.3);
        step(4);
        assertNotNull(s.testerRun);
        cmd(LIFT_RIGHT, "power", 0);
        step(1);
        assertNull(s.testerRun);
        step(20);
        assertEquals("", topic(KineticSim.PAIR_TOPIC));
        assertEquals(0, s.motors.get(LIFT_LEFT)[0], 0);
    }

    @Test
    public void stopAndTheOpModeStopInterruptACheck() {
        cmd(LAUNCHER, "signCheck", 0.2);
        step(5);
        assertEquals("Stopping all motors and continuous servos", cmd(null, "stop", 0));
        step(20);
        assertNull(s.testerRun);
        assertEquals("", topic(KineticSim.signTopic(LAUNCHER)));
        cmd(Hardware.INTAKE_MOTOR, "signCheck", 0.2);
        step(5);
        ops.stop();
        step(1);
        assertNull(s.testerRun);
        assertEquals("", topic(KineticSim.signTopic(Hardware.INTAKE_MOTOR)));
    }

    @Test
    public void aTripInterruptsACheckAndLatchedChecksAreRefused() {
        // a 1 A limit below the 1.31 A two demo motors draw at 0.3: the alert flag on two samples (100 ms apart) is a
        // stall, inside the 300 ms of the nudge
        cmd(null, "currentLimit", 1.0);
        String pair = Hardware.INTAKE_MOTOR + "\n" + Hardware.FRONT_LEFT_MOTOR;
        cmd(pair, "pairNudge", 0.3);
        step(1);
        assertNotNull(s.testerRun);
        step(11);
        PowerGuard.Trip t = s.testerGuard.tripped();
        assertNotNull(t);
        assertEquals(PowerGuard.Trip.STALL, t.kind);
        assertNull("interrupted", s.testerRun);
        assertEquals("both motors of the pair stop", 0, s.motors.get(Hardware.FRONT_LEFT_MOTOR)[0], 0);
        assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        step(10);
        assertEquals("", topic(KineticSim.PAIR_TOPIC));
        cmd(null, "currentLimit", 8.0);
        assertEquals(t.message, refusal(LAUNCHER, "signCheck", 0.2));
        assertEquals(t.message, refusal(PAIR_LIFT, "pairNudge", 0.2));
        assertEquals(t.message, refusal(WRIST, "pwmLow", 700));
        assertEquals(t.message, refusal(WRIST, "pwmEnable", 1));
        // never refused: the clamp, PWM off (the safe state), and a position
        assertEquals("wrist range 0.200 to 1.000", cmd(WRIST, "servoMin", 0.2));
        assertEquals("wrist PWM off (the servo goes limp)", cmd(WRIST, "pwmEnable", 0));
        assertEquals("wrist position = 0.300", cmd(WRIST, "position", 0.3));
        step(1);
        assertEquals(0.3, s.servos.get(WRIST)[0], 1e-9);
        assertEquals(0, s.pwmOf(WRIST)[2], 0);
        cmd(null, "clearFault", 0);
        step(1);
        assertNull(s.testerGuard.tripped());
        assertEquals("ok", signCheck(LAUNCHER, 0.2));
    }

    // ------------------------------------------------------------------------------------------------ pair nudge

    @Test
    public void aPairThatMovesTogetherIsOk() {
        assertEquals("Pair nudge on liftLeft and liftRight at power 0.300", cmd(PAIR_LIFT, "pairNudge", 0.3));
        step(1);
        assertEquals("", topic(KineticSim.PAIR_TOPIC));
        assertEquals(0.3, s.motors.get(LIFT_LEFT)[0], 1e-9);
        assertEquals(0.3, s.motors.get(LIFT_RIGHT)[0], 1e-9);
        step(15);
        String r = (String) topic(KineticSim.PAIR_TOPIC);
        assertTrue(r, r.startsWith("ok: liftLeft moved "));
        assertTrue(r, r.endsWith(" ticks together"));
        assertEquals(0, s.motors.get(LIFT_LEFT)[0], 0);
    }

    @Test
    public void thePairNudgeStopsAsSoonAsTheEncodersDiverge() {
        // the leader's encoder is dead: liftRight counts and liftLeft does not
        fault(SimFaults.ENCODER_DEAD);
        cmd(PAIR_LIFT, "pairNudge", 0.3);
        int steps = 0;
        do {
            step(1);
            steps++;
        } while (s.testerRun != null && steps < 20);
        assertTrue("stopped early, after " + steps + " steps", steps < 15);
        String r = (String) topic(KineticSim.PAIR_TOPIC);
        assertTrue(r, r.startsWith("diverged: liftLeft moved 0 and liftRight "));
        assertTrue(r, r.matches(".*; stopped after 0\\.[0-2]\\d s"));
        step(1);
        assertEquals(0, s.motors.get(LIFT_LEFT)[0], 0);
        assertEquals(0, s.motors.get(LIFT_RIGHT)[0], 0);
    }

    @Test
    public void encodersThatCountOppositeWaysReadOppositeBeforeDiverged() {
        // the launcher's encoder counts backward (a mechanism fault); the intake's is a plain demo motor
        fault(SimFaults.REVERSED_ENCODER);
        cmd(LAUNCHER + "\n" + Hardware.INTAKE_MOTOR, "pairNudge", 0.2);
        step(16);
        String r = (String) topic(KineticSim.PAIR_TOPIC);
        assertTrue(r, r.startsWith("opposite: launcher moved -"));
        assertTrue(r, r.contains(", in opposite directions (stopped after "));
        assertTrue(r, r.endsWith("; reverse one of them in your code or check the encoder wiring"));
    }

    @Test
    public void aPairIntoItsStopReadsNoEncoderChange() {
        cmd(PAIR_LIFT, "pairNudge", -0.3);
        step(16);
        assertEquals("no encoder change: liftLeft moved 0 and liftRight 0 ticks", topic(KineticSim.PAIR_TOPIC));
    }

    @Test
    public void thePairNudgeRefusesWithTheRobotsTexts() {
        assertEquals("The pair nudge power must be 0.05 to 0.4, forward or reverse (got 0.500)",
                refusal(PAIR_LIFT, "pairNudge", 0.5));
        assertEquals("The pair nudge power must be 0.05 to 0.4, forward or reverse (got -0.010)",
                refusal(PAIR_LIFT, "pairNudge", -0.01));
        assertEquals("The pair nudge needs two motor names joined by a line break", refusal(LIFT_LEFT, "pairNudge", 0.2));
        assertEquals("The pair nudge needs two motor names joined by a line break",
                refusal("a\nb\nc", "pairNudge", 0.2));
        assertEquals("The pair nudge needs two motor names joined by a line break", refusal("a\n", "pairNudge", 0.2));
        assertEquals("Pick two different motors for the pair nudge", refusal("arm\narm", "pairNudge", 0.2));
        assertEquals("'wrist' is not a motor; the pair nudge needs a motor and its encoder",
                refusal(LIFT_LEFT + "\n" + WRIST, "pairNudge", 0.2));
        assertEquals("No motor named 'turret' in the active configuration", refusal("turret\narm", "pairNudge", 0.2));
    }

    // ------------------------------------------------------------------------------------------------ the pure rules

    @Test
    public void theResultRulesMatchTheRobots() {
        assertEquals("ok", KineticSim.signResult(5, true, 3));
        assertEquals("reversed", KineticSim.signResult(-5, true, 3));
        assertEquals("current with no motion", KineticSim.signResult(4, true, 1.0));
        assertEquals("no encoder change", KineticSim.signResult(0, false, 5));
        assertEquals("no encoder change", KineticSim.signResult(0, true, 0.99));
        assertEquals("an unknown mean is never a stall", "no encoder change", KineticSim.signResult(0, true, Double.NaN));

        assertFalse(KineticSim.pairDiverged(100, 80));
        assertTrue(KineticSim.pairDiverged(100, 79));
        assertFalse("5% of the larger move", KineticSim.pairDiverged(1000, 950));
        assertTrue(KineticSim.pairDiverged(1000, 949));

        assertEquals("opposite: a moved 30 and b -30 ticks, in opposite directions (stopped after 0.06 s); reverse one"
                + " of them in your code or check the encoder wiring", KineticSim.pairResult("a", 30, "b", -30, true, 60));
        assertEquals("a small opposite move is never ok", "opposite: a moved 6 and b -6 ticks, in opposite directions;"
                + " reverse one of them in your code or check the encoder wiring",
                KineticSim.pairResult("a", 6, "b", -6, false, 300));
        assertEquals("diverged: a moved 40 and b 4 ticks; stopped after 0.10 s",
                KineticSim.pairResult("a", 40, "b", 4, true, 100));
        assertEquals("no encoder change: a moved 4 and b -4 ticks", KineticSim.pairResult("a", 4, "b", -4, false, 300));
        assertEquals("ok: a moved 100 and b 98 ticks together", KineticSim.pairResult("a", 100, "b", 98, false, 300));
        assertArrayEquals(new String[]{"liftLeft", "liftRight"}, KineticSim.pairNames(PAIR_LIFT));
    }

    // ------------------------------------------------------------------------------------------------ servos

    @Test
    public void theWristMovesAndKeepsItsMarkedRange() {
        assertEquals("wrist position = 0.700", cmd(WRIST, "position", 0.7));
        step(1);
        assertEquals(0.7, s.servos.get(WRIST)[0], 1e-9);
        assertEquals(0.7, s.mechRig.wristPosition, 1e-9);
        step(5);
        assertEquals("a position holds (no dead-man)", 0.7, s.servos.get(WRIST)[0], 1e-9);

        assertEquals("wrist range 0.200 to 1.000", cmd(WRIST, "servoMin", 0.2));
        assertEquals("wrist range 0.200 to 0.800", cmd(WRIST, "servoMax", 0.8));
        assertEquals("wrist position = 0.800 (clamped to the marked range 0.200 to 0.800)", cmd(WRIST, "position", 0.95));
        step(1);
        assertEquals(0.8, s.servos.get(WRIST)[0], 1e-9);
        assertEquals("wrist position = 0.200 (clamped to the marked range 0.200 to 0.800)", cmd(WRIST, "position", -1));
        step(1);
        assertEquals(0.2, s.servos.get(WRIST)[0], 1e-9);
        assertEquals("inside the range", "wrist position = 0.500", cmd(WRIST, "position", 0.5));

        assertEquals("servoMax must be 0 to 1 (got 1.200)", refusal(WRIST, "servoMax", 1.2));
        assertEquals("The servo minimum must be below its maximum (min 0.900, max 0.800)",
                refusal(WRIST, "servoMin", 0.9));
        assertEquals("'arm' is not a servo; a range applies to servos only", refusal("arm", "servoMin", 0.1));
        assertEquals("'" + Hardware.FEEDER + "' is not a servo; a range applies to servos only", refusal(Hardware.FEEDER, "servoMin", 0.1));
        assertEquals("No servo named 'claw' in the active configuration", refusal("claw", "servoMax", 0.5));
        assertEquals("'wrist' is a servo; set its position instead", refusal(WRIST, "power", 0.5));
        assertEquals("'wrist' does not support velocity control", refusal(WRIST, "velocity", 100));
        assertEquals("'arm' is not a servo; set its power instead", refusal("arm", "position", 0.5));
        assertEquals("'" + Hardware.FEEDER + "' is not a servo; set its power instead", refusal(Hardware.FEEDER, "position", 0.5));

        // the clamp lasts for this run of the tester only
        ops.stop();
        step(1);
        assertTrue(s.testerClamps.isEmpty());
        assertEquals("the servo keeps its position", 0.5, s.servos.get(WRIST)[0], 1e-9);
        ops.init(KineticCore.DEVICE_TESTER_OPMODE);
        step(1);
        assertEquals("wrist position = 0.950", cmd(WRIST, "position", 0.95));
    }

    @Test
    public void thePwmRangeIsPutBackWhenTheOpModeStops() {
        assertArrayEquals(new double[]{600, 2400, 1}, s.pwmOf(WRIST), 0);
        assertEquals("wrist PWM range 500 to 2,400 µs", cmd(WRIST, "pwmLow", 500));
        assertEquals("wrist PWM range 500 to 2,500 µs", cmd(WRIST, "pwmHigh", 2500));
        step(1);
        assertArrayEquals(new double[]{500, 2500, 1}, s.pwmOf(WRIST), 0);
        assertEquals("pwmHigh must be 500 to 2,500 µs (got 3,000)", refusal(WRIST, "pwmHigh", 3000));
        assertEquals("The PWM low must be below the PWM high (low 2,500 µs, high 2,500 µs)",
                refusal(WRIST, "pwmLow", 2500));
        assertEquals("'arm' is not a servo; a PWM range applies to servos only", refusal("arm", "pwmLow", 700));
        assertEquals("No servo named 'claw' in the active configuration", refusal("claw", "pwmLow", 700));
        assertEquals("pwmEnable needs 1 (on) or 0 (off) (got 0.500)", refusal(WRIST, "pwmEnable", 0.5));
        assertEquals("'arm' is not a servo; turning PWM on or off applies to servos only", refusal("arm", "pwmEnable", 0));
        // a continuous servo has PWM control too; with PWM off it goes limp
        assertEquals(Hardware.FEEDER + " PWM range 700 to 2,400 µs", cmd(Hardware.FEEDER, "pwmLow", 700));
        assertEquals(Hardware.FEEDER + " PWM off (the servo goes limp)", cmd(Hardware.FEEDER, "pwmEnable", 0));
        cmd(Hardware.FEEDER, "power", 0.5);
        step(1);
        assertEquals(0, s.crServos.get(Hardware.FEEDER)[0], 0);
        assertEquals(Hardware.FEEDER + " PWM on", cmd(Hardware.FEEDER, "pwmEnable", 1));
        cmd(Hardware.FEEDER, "power", 0.5);
        step(1);
        assertEquals(0.5, s.crServos.get(Hardware.FEEDER)[0], 0);
        cmd(WRIST, "pwmEnable", 0);
        step(1);

        ops.stop();
        step(1);
        assertArrayEquals("the range back; PWM never turned on as it stops", new double[]{600, 2400, 0},
                s.pwmOf(WRIST), 0);
        assertArrayEquals(new double[]{600, 2400, 1}, s.pwmOf(Hardware.FEEDER), 0);

        // the next run: PWM was off before it, so it is turned off again after
        ops.init(KineticCore.DEVICE_TESTER_OPMODE);
        step(1);
        assertEquals("the range asked for starts from the servo's own", "wrist PWM range 600 to 2,000 µs",
                cmd(WRIST, "pwmHigh", 2000));
        cmd(WRIST, "pwmEnable", 1);
        step(1);
        assertArrayEquals(new double[]{600, 2000, 1}, s.pwmOf(WRIST), 0);
        ops.stop();
        step(1);
        assertArrayEquals(new double[]{600, 2400, 0}, s.pwmOf(WRIST), 0);
    }

    // ------------------------------------------------------------------------------------------------ props and limits

    @Test
    public void theUnknownPropertyListsEveryProp() {
        assertEquals("Unknown property 'brightness' (use power, position, velocity, stop, currentLimit, clearFault,"
                + " signCheck, pairNudge, servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot)",
                refusal(LAUNCHER, "brightness", 1));
    }

    /** The limits equal {@code DEVICE_TESTER_CHECKS} in app/shared/protocol.ts (skipped when no app folder is above). */
    @Test
    public void theLimitsMatchTheProtocol() throws Exception {
        // from the compiled classes (robot/sim/out/tests) up to this checkout's app folder
        File protocol = null;
        File classes = new File(DeviceTesterSimTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        for (File d = classes.getAbsoluteFile(); d != null; d = d.getParentFile()) {
            File f = new File(d, "app/shared/protocol.ts");
            if (f.isFile()) {
                protocol = f;
                break;
            }
        }
        assumeTrue("app/shared/protocol.ts not found above " + classes, protocol != null);
        String text = new String(Files.readAllBytes(protocol.toPath()), StandardCharsets.UTF_8);
        Matcher block = Pattern.compile("DEVICE_TESTER_CHECKS = \\{([^}]*)\\}").matcher(text);
        assertTrue("DEVICE_TESTER_CHECKS in " + protocol, block.find());
        Map<String, Double> ts = new LinkedHashMap<String, Double>();
        Matcher m = Pattern.compile("(\\w+):\\s*([0-9.]+)").matcher(block.group(1));
        while (m.find()) ts.put(m.group(1), Double.parseDouble(m.group(2)));
        Map<String, Double> sim = new LinkedHashMap<String, Double>();
        sim.put("signMinPower", KineticSim.SIGN_MIN_POWER);
        sim.put("signMaxPower", KineticSim.SIGN_MAX_POWER);
        sim.put("signMs", (double) KineticSim.SIGN_MS);
        sim.put("minTicks", (double) KineticSim.MIN_TICKS);
        sim.put("stallAmps", KineticSim.STALL_AMPS);
        sim.put("pairMinPower", KineticSim.PAIR_MIN_POWER);
        sim.put("pairMaxPower", KineticSim.PAIR_MAX_POWER);
        sim.put("pairMs", (double) KineticSim.PAIR_MS);
        sim.put("divergeTicks", (double) KineticSim.PAIR_TICKS);
        sim.put("divergeFraction", KineticSim.PAIR_FRACTION);
        sim.put("pwmMinUs", KineticSim.PWM_MIN_US);
        sim.put("pwmMaxUs", KineticSim.PWM_MAX_US);
        sim.put("pwmDefaultLowUs", KineticSim.PWM_DEFAULT_LOW_US);
        sim.put("pwmDefaultHighUs", KineticSim.PWM_DEFAULT_HIGH_US);
        assertEquals(ts, sim);
        assertTrue(text.contains("TESTER_PAIR_RESULT_TOPIC = '" + KineticSim.PAIR_TOPIC + "'"));
        assertTrue(text.contains("SIGN_CHECK_RESULTS = ['ok', 'reversed', 'no encoder change', 'current with no motion']"));
    }
}
