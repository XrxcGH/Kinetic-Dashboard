package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.tuning.MechanismTests;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The CHECKS fault matrix (plan item 7a S3; MECHANISM-TOOLS-SPEC §5.4): for each mechanism {@link SimFaults} flag, the
 * real CHECKS suite runs through {@link SimTuneIO} and exactly the expected checks fail. The lift is the mechanisms
 * profile's own rig ({@link KineticSim.MechanismRig}: two motors on a spool, the follower REVERSE in the team's init, a
 * bottom limit switch); the arm and the flywheel are the fixture generator's {@code KvKaPlant}s with known gains (built-in
 * motor, so no catalog file is needed). Feed jam is left out (T31, BURST). §5.4's examples: "follower reversed, no
 * follower encoder" fails Follower direction only; "motor left in RUN_USING_ENCODER" fails nothing, Run mode warns, and
 * the restore returns the mode; "velocity wrap" fails nothing (the fit's recovery of the truth from the wrapped
 * flywheel's RAMP is app/tests/characterize/mechanismFixtures.test.mjs).
 * <p>
 * Warnings are not part of the matrix except Run mode's: a fault can change how far a slow move coasts, so Soft limits is
 * checked to never fail where it runs. The clean lift and arm pass every check without a warning: at the lower soft limit
 * a lift or arm that back-drives holds its gravity volts instead of sinking on at zero power.
 */
public class MechanismChecksFaultMatrixTest {
    /** Every mechanism flag but feed jam. */
    static final String[] FLAGS = {SimFaults.REVERSED_MOTOR, SimFaults.REVERSED_ENCODER, SimFaults.SWAPPED_MOTORS,
            SimFaults.FOLLOWER_REVERSED, SimFaults.FOLLOWER_REVERSED_NO_ENCODER, SimFaults.ENCODER_DEAD,
            SimFaults.BINDING, SimFaults.BACKLASH, SimFaults.BELT_SLIP, SimFaults.BATTERY_SAG,
            SimFaults.LEFT_IN_RUN_USING_ENCODER, SimFaults.FRICTIONLESS_FLOAT, SimFaults.VELOCITY_WRAP};

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
    }

    static Map<String, List<String>> expect(Object... flagThenFails) {
        Map<String, List<String>> m = new LinkedHashMap<String, List<String>>();
        for (String f : FLAGS) m.put(f, Collections.<String>emptyList());
        for (int i = 0; i < flagThenFails.length; i += 2) {
            m.put((String) flagThenFails[i], Arrays.asList((String[]) flagThenFails[i + 1]));
        }
        return m;
    }

    static String[] fails(String... ids) {
        return ids;
    }

    /** The checks of one CHECKS result, by id. */
    @SuppressWarnings("unchecked")
    static Map<String, Map<String, Object>> checks(Map<String, Object> values) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<String, Map<String, Object>>();
        Object list = values.get("checks");
        assertNotNull("no checks in " + values, list);
        for (Object o : (List<Object>) list) {
            Map<String, Object> c = (Map<String, Object>) o;
            out.put(String.valueOf(c.get("id")), c);
        }
        return out;
    }

    static TreeSet<String> withResult(Map<String, Map<String, Object>> checks, String result) {
        TreeSet<String> out = new TreeSet<String>();
        for (Map<String, Object> c : checks.values()) if (result.equals(c.get("result"))) out.add((String) c.get("id"));
        return out;
    }

    static String describe(Map<String, Map<String, Object>> checks) {
        StringBuilder sb = new StringBuilder();
        for (Map<String, Object> c : checks.values()) {
            sb.append("\n  ").append(c.get("id")).append(' ').append(c.get("result")).append(": ").append(c.get("message"));
        }
        return sb.toString();
    }

    /** Asserts one run's failing checks, Run mode, and that every check reported with a message. */
    static void assertMatrix(String mech, String flag, List<String> expectedFails, Map<String, Map<String, Object>> c) {
        String where = mech + " with " + (flag == null ? "no fault" : flag) + ":" + describe(c);
        for (String id : MechanismTests.CHECK_IDS) {
            assertNotNull(id + " missing; " + where, c.get(id));
            Object msg = c.get(id).get("message");
            assertTrue("a message for " + id + "; " + where, msg instanceof String && !((String) msg).isEmpty());
        }
        assertEquals(where, new TreeSet<String>(expectedFails), withResult(c, "fail"));
        String runMode = (String) c.get("runMode").get("result");
        assertEquals(where, SimFaults.LEFT_IN_RUN_USING_ENCODER.equals(flag) ? "warn" : "pass", runMode);
    }

    // ------------------------------------------------------------------------------------------------ the lift

    static Map<String, Object> liftParams(KineticSim.MechanismRig rig) {
        Map<String, Object> p = SimTuneIOTest.liftParams(rig, true);
        p.put("homing", "limitSwitch");
        return p;
    }

    static Map<String, Map<String, Object>> liftChecks(String flag, SimMotor.RunMode[] after) throws Exception {
        KineticSim.MechanismRig rig = SimTuneIOTest.rig();
        rig.teamInit(); // the team's code ran first: liftRight REVERSE, RUN_WITHOUT_ENCODER
        if (flag != null) rig.faults.set(flag, true, Double.NaN);
        Map<String, Object> r = SimTuneIOTest.runChecks(rig, liftParams(rig));
        assertEquals("CHECKS ends ok (the checks carry the verdicts): " + r, Boolean.TRUE, r.get("ok"));
        if (after != null) {
            after[0] = rig.liftLeft.mode();
            after[1] = rig.liftRight.mode();
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> values = (Map<String, Object>) r.get("values");
        return checks(values);
    }

    @Test
    public void theLiftFailsExactlyTheExpectedChecksPerFault() throws Exception {
        Map<String, List<String>> expected = expect(
                // pushes down into the bottom stop: the encoder cannot move (its message names a reversed motor)
                SimFaults.REVERSED_MOTOR, fails("encoderAlive"),
                SimFaults.REVERSED_ENCODER, fails("direction"),
                // each port drives the other side's motor, mirrored: both push down into the stop
                SimFaults.SWAPPED_MOTORS, fails("encoderAlive"),
                SimFaults.FOLLOWER_REVERSED, fails("followerDirection"),
                SimFaults.FOLLOWER_REVERSED_NO_ENCODER, fails("followerDirection"),
                // the follower's encoder still counts: the two encoders disagree
                SimFaults.ENCODER_DEAD, fails("encoderAlive", "followerAgreement"),
                // the slide binds: the nudge power cannot move it
                SimFaults.BINDING, fails("encoderAlive"));
        Map<String, Map<String, Object>> clean = liftChecks(null, null);
        assertMatrix("lift", null, Collections.<String>emptyList(), clean);
        assertTrue("the clean lift passes every motion check:" + describe(clean),
                withResult(clean, "warn").isEmpty());
        for (Map.Entry<String, List<String>> e : expected.entrySet()) {
            SimMotor.RunMode[] after = new SimMotor.RunMode[2];
            Map<String, Map<String, Object>> c = liftChecks(e.getKey(), after);
            assertMatrix("lift", e.getKey(), e.getValue(), c);
            assertFalse("Soft limits never fails here:" + describe(c), "fail".equals(c.get("softLimits").get("result")));
            SimMotor.RunMode team = SimFaults.LEFT_IN_RUN_USING_ENCODER.equals(e.getKey())
                    ? SimMotor.RunMode.RUN_USING_ENCODER : SimMotor.RunMode.RUN_WITHOUT_ENCODER;
            assertEquals("restored: " + e.getKey(), team, after[0]);
            assertEquals("restored: " + e.getKey(), team, after[1]);
        }
    }

    @Test
    public void followerReversedWithoutItsEncoderFailsFollowerDirectionOnly() throws Exception {
        Map<String, Map<String, Object>> c = liftChecks(SimFaults.FOLLOWER_REVERSED_NO_ENCODER, null);
        assertEquals(describe(c), new TreeSet<String>(Collections.singletonList("followerDirection")),
                withResult(c, "fail"));
        assertTrue(describe(c), ((String) c.get("followerDirection").get("message")).contains("liftRight"));
        assertTrue(describe(c), ((String) c.get("followerDirection").get("message")).contains("reverse"));
    }

    @Test
    public void aMotorLeftInRunUsingEncoderFailsNothingWarnsRunModeAndIsRestored() throws Exception {
        SimMotor.RunMode[] after = new SimMotor.RunMode[2];
        Map<String, Map<String, Object>> c = liftChecks(SimFaults.LEFT_IN_RUN_USING_ENCODER, after);
        assertTrue(describe(c), withResult(c, "fail").isEmpty());
        assertEquals(describe(c), "warn", c.get("runMode").get("result"));
        assertTrue(describe(c), ((String) c.get("runMode").get("message")).contains("RUN_USING_ENCODER"));
        assertEquals("the restore returns the team's mode", SimMotor.RunMode.RUN_USING_ENCODER, after[0]);
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, after[1]);
    }

    // ------------------------------------------------------------------------------------------------ the arm, flywheel

    static Map<String, Map<String, Object>> benchChecks(MechanismFixtures.Mech m, String flag, SimMotor.RunMode[] after)
            throws Exception {
        SimFaults f = new SimFaults();
        if (flag != null) f.set(flag, true, Double.NaN);
        MechanismFixtures.Bench b = new MechanismFixtures.Bench(m.plant, f, m.switchName, m.limit, 1);
        Map<String, Object> p = new LinkedHashMap<String, Object>(m.params);
        if ("arm".equals(m.kind)) p.put("homing", "stall");
        DriveHarness.Run r = b.run("CHECKS", m.group, p, 60);
        assertTrue("CHECKS ends ok: " + r.result, r.ok());
        if (after != null) after[0] = m.plant.motor(0).mode();
        return checks(r.values());
    }

    @Test
    public void theArmFailsExactlyTheExpectedChecksPerFault() throws Exception {
        Map<String, List<String>> expected = expect(
                SimFaults.REVERSED_MOTOR, fails("encoderAlive"),
                SimFaults.REVERSED_ENCODER, fails("direction"),
                SimFaults.ENCODER_DEAD, fails("encoderAlive"),
                // it moves at the nudge power, then the slow soft-limit move stalls
                SimFaults.BINDING, fails("stall"));
        Map<String, Map<String, Object>> clean = benchChecks(MechanismFixtures.kvkaArm(), null, null);
        assertMatrix("arm", null, Collections.<String>emptyList(), clean);
        assertEquals("the arm sinks back at zero power, and its nudge still reads up" + describe(clean), "pass",
                clean.get("direction").get("result"));
        assertTrue("the clean arm passes every motion check, Soft limits included:" + describe(clean),
                withResult(clean, "warn").isEmpty());
        assertEquals(describe(clean), "pass", clean.get("softLimits").get("result"));
        for (Map.Entry<String, List<String>> e : expected.entrySet()) {
            SimMotor.RunMode[] after = new SimMotor.RunMode[1];
            Map<String, Map<String, Object>> c = benchChecks(MechanismFixtures.kvkaArm(), e.getKey(), after);
            assertMatrix("arm", e.getKey(), e.getValue(), c);
            assertFalse("Soft limits never fails here:" + describe(c), "fail".equals(c.get("softLimits").get("result")));
            assertEquals("restored: " + e.getKey(), SimFaults.LEFT_IN_RUN_USING_ENCODER.equals(e.getKey())
                    ? SimMotor.RunMode.RUN_USING_ENCODER : SimMotor.RunMode.RUN_WITHOUT_ENCODER, after[0]);
        }
    }

    @Test
    public void theFlywheelFailsExactlyTheExpectedChecksPerFault() throws Exception {
        Map<String, List<String>> expected = expect(
                // nothing stops a flywheel: a reversed motor spins it backward
                SimFaults.REVERSED_MOTOR, fails("direction"),
                SimFaults.REVERSED_ENCODER, fails("direction"),
                SimFaults.ENCODER_DEAD, fails("encoderAlive"));
        assertMatrix("flywheel", null, Collections.<String>emptyList(),
                benchChecks(MechanismFixtures.kvkaFlywheel(MechanismFixtures.FLY_TPR), null, null));
        for (Map.Entry<String, List<String>> e : expected.entrySet()) {
            // the wrap run uses an 8192 counts-per-turn encoder, fast enough that the hub's 16-bit velocity wraps; its
            // expected list is empty, so assertMatrix checks that velocity wrap fails nothing
            double tpr = SimFaults.VELOCITY_WRAP.equals(e.getKey()) ? 8192 : MechanismFixtures.FLY_TPR;
            Map<String, Map<String, Object>> c = benchChecks(MechanismFixtures.kvkaFlywheel(tpr), e.getKey(), null);
            assertMatrix("flywheel", e.getKey(), e.getValue(), c);
        }
    }
}
