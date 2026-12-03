package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.tuning.MechanismTests;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Homing on the physics lift (plan item 7a S3, T19 sim proof; MECHANISM-TOOLS-SPEC §3 L3 stall-homing contract): the
 * CHECKS Homing check, run through {@link SimTuneIO} on an {@link ElevatorPlant}, drives toward the bottom at
 * {@link MechanismTests#HOME_VOLTS} until the velocity stays within {@link MechanismTests#HOME_STALL_TPS} for
 * {@link MechanismTests#HOME_STALL_S} (stall homing) or the limit switch reads pressed, and gives up after
 * {@link MechanismTests#HOME_TIMEOUT_S}. Stall homing must stop within 2% of travel of the true bottom; limit-switch
 * homing must stop on the switch. CHECKS nudges the lift before it homes (this lift sinks a little at zero power), and at
 * 1.5 V it comes down at about 4.5 in/s, so the starts stay within what 3 s can reach.
 */
public class MechanismHomingTest {
    /** The Homing phase of CHECKS in the samples' aux1 column (MechanismTests.Checks.HOMING). */
    static final double HOMING_PHASE = 6;

    /** Start heights (in above the bottom) that 3 s at 1.5 V can bring down. */
    static final double[] STARTS_IN = {8, 12, 15};

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
    }

    /**
     * The lift placed at rest {@code heightIn} above its bottom stop. The encoders read zero there, so Calibrate's Zero
     * (the bottom) is that many ticks below: the params carry it as the team's saved calibration would.
     */
    static MechanismFixtures.Bench placed(MechanismFixtures.Mech m, double heightIn) {
        ((ElevatorPlant) m.plant).placeAt(heightIn * MechanismFixtures.IN);
        return new MechanismFixtures.Bench(m.plant, null, m.switchName, m.limit, 3);
    }

    static double tpi(MechanismFixtures.Mech m) {
        return ((Number) m.params.get("ticksPerUnit")).doubleValue();
    }

    static Map<String, Object> homingParams(MechanismFixtures.Mech m, String homing, double startIn) {
        Map<String, Object> p = new LinkedHashMap<String, Object>(m.params);
        double zero = -Math.round(startIn * tpi(m));
        p.put("calibration", Json.obj("zeroTicks", zero, "topTicks", zero + travelTicks(m), "encoderSign", 1.0));
        p.put("homing", homing);
        p.put("checks", Arrays.asList("homing"));
        return p;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> homingCheck(DriveHarness.Run r) {
        for (Object o : (List<Object>) r.values().get("checks")) {
            Map<String, Object> c = (Map<String, Object>) o;
            if ("homing".equals(c.get("id"))) return c;
        }
        throw new AssertionError("no homing check in " + r.result);
    }

    /** The rows of the Homing phase. */
    static List<Integer> homingRows(DriveHarness.Run r) {
        double[] phase = r.column("aux1");
        List<Integer> rows = new java.util.ArrayList<Integer>();
        for (int i = 0; i < phase.length; i++) if (phase[i] == HOMING_PHASE) rows.add(i);
        return rows;
    }

    static double travelTicks(MechanismFixtures.Mech m) {
        @SuppressWarnings("unchecked")
        Map<String, Object> cal = (Map<String, Object>) m.params.get("calibration");
        return ((Number) cal.get("topTicks")).doubleValue() - ((Number) cal.get("zeroTicks")).doubleValue();
    }

    @Test
    public void theContractConstantsAreTheGeneratedHomesOwn() {
        assertEquals(1.5, MechanismTests.HOME_VOLTS, 0);
        assertEquals(20, MechanismTests.HOME_STALL_TPS, 0);
        assertEquals(0.3, MechanismTests.HOME_STALL_S, 0);
        assertEquals(3.0, MechanismTests.HOME_TIMEOUT_S, 0);
    }

    @Test
    public void stallHomingStopsWithinTwoPercentOfTravelOfTheBottom() throws Exception {
        for (double startIn : STARTS_IN) {
            MechanismFixtures.Mech m = MechanismFixtures.elevatorLift();
            MechanismFixtures.Bench b = placed(m, startIn);
            ElevatorPlant p = (ElevatorPlant) m.plant;
            DriveHarness.Run r = b.run("CHECKS", m.group, homingParams(m, "stall", startIn), 20);
            Map<String, Object> c = homingCheck(r);
            String where = "from " + startIn + " in: " + c.get("message");
            assertEquals(where, "pass", c.get("result"));
            double travel = travelTicks(m);
            Object stop = r.values().get("homingStopTicks");
            assertNotNull(where, stop);
            double zero = -Math.round(startIn * tpi(m));
            assertTrue(where, Math.abs(((Number) stop).doubleValue() - zero) <= 0.02 * travel);
            // the truth: the carriage sits on the bottom stop, and the encoder agrees
            assertEquals(where, 0, p.heightM() / MechanismFixtures.IN, 0.02 * 0.70 / MechanismFixtures.IN);
            assertEquals(where, zero, m.plant.motor(0).getCurrentPosition(), 0.02 * travel);
            // it drove down at HOME_VOLTS (power × battery volts), the contract's voltage
            double[] volts = r.column("appliedVolts");
            int atHome = 0;
            for (int i : homingRows(r)) if (Math.abs(volts[i] + MechanismTests.HOME_VOLTS) < 1e-3) atHome++;
            assertTrue(where + ": " + atHome + " rows at -" + MechanismTests.HOME_VOLTS + " V", atHome > 10);
            // and stopped only after it had been still for HOME_STALL_S
            double[] t = r.column("tNanos"), vel = r.column("velocity");
            int last = t.length - 1;
            double stillFor = 0;
            for (int i = last; i > 0 && Math.abs(vel[i]) <= MechanismTests.HOME_STALL_TPS; i--) {
                stillFor = (t[last] - t[i - 1]) / 1e9;
            }
            assertTrue(where + ": still for " + stillFor + " s", stillFor >= MechanismTests.HOME_STALL_S - 0.05);
        }
    }

    @Test
    public void limitSwitchHomingStopsOnTheSwitch() throws Exception {
        for (double startIn : STARTS_IN) {
            MechanismFixtures.Mech m = MechanismFixtures.elevatorLift();
            MechanismFixtures.Bench b = placed(m, startIn);
            ElevatorPlant p = (ElevatorPlant) m.plant;
            DriveHarness.Run r = b.run("CHECKS", m.group, homingParams(m, "limitSwitch", startIn), 20);
            Map<String, Object> c = homingCheck(r);
            String where = "from " + startIn + " in: " + c.get("message");
            assertEquals(where, "pass", c.get("result"));
            assertEquals(where, "The limit switch reads pressed at the bottom.", c.get("message"));
            assertTrue(where, m.limit.pressed());
            // it stopped at the switch (0.25 in above the bottom stop), not later
            assertTrue(where + ": " + p.heightM() / MechanismFixtures.IN + " in",
                    p.heightM() / MechanismFixtures.IN <= MechanismFixtures.LIFT_SWITCH_IN + 0.25);
        }
    }

    @Test
    public void aSwitchThatNeverClosesTimesOutWithAPlainMessage() throws Exception {
        MechanismFixtures.Mech m = MechanismFixtures.elevatorLift();
        // the same lift, its switch unplugged
        MechanismFixtures.Mech dead = new MechanismFixtures.Mech(m.kind, m.group, m.plant, m.params, m.truth,
                m.switchName, new SimTuneIO.Switch() {
                    @Override
                    public boolean pressed() {
                        return false;
                    }
                });
        MechanismFixtures.Bench b = placed(dead, 8);
        DriveHarness.Run r = b.run("CHECKS", dead.group, homingParams(dead, "limitSwitch", 8), 20);
        Map<String, Object> c = homingCheck(r);
        assertEquals(String.valueOf(c.get("message")), "fail", c.get("result"));
        assertEquals("The limit switch never read pressed in 3 s: check its wiring and where it is mounted.",
                c.get("message"));
        List<Integer> rows = homingRows(r);
        double[] t = r.column("tNanos");
        double span = (t[rows.get(rows.size() - 1)] - t[rows.get(0)]) / 1e9;
        assertEquals("gave up after HOME_TIMEOUT_S", MechanismTests.HOME_TIMEOUT_S, span, 0.15);
    }

    @Test
    public void stallHomingBlockedAboveTheBottomFails() throws Exception {
        MechanismFixtures.Mech m = MechanismFixtures.elevatorLift();
        MechanismFixtures.Bench b = placed(m, 12);
        // something under the carriage at 6 in: a hard stop there stalls it 20% of travel above Zero
        m.plant.limits(6 * MechanismFixtures.IN / 0.019, m.plant.upperStop());
        DriveHarness.Run r = b.run("CHECKS", m.group, homingParams(m, "stall", 12), 20);
        Map<String, Object> c = homingCheck(r);
        assertEquals(String.valueOf(c.get("message")), "fail", c.get("result"));
        assertTrue(String.valueOf(c.get("message")), String.valueOf(c.get("message")).contains("more than 2% of travel"));
    }
}
