// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.physics.SimMotor;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The Phase 2 flywheel tests and checks end to end in the simulator (plan item 10 S18 and S19): MAX_SPEED and COAST
 * through {@code KineticTestRunner.forMechanism} and {@link SimTuneIO} on the physics flywheel, FLOAT during COAST and
 * the team's zero-power behavior restored after, the Zero-power FLOAT check reading what the team's code left, the
 * current alert cleared after a test, and a feeder servo refused with a plain message (the simulator has none).
 */
public class MechanismFlywheelSimTest {
    static final double MAX_S = 20;

    static MechanismFixtures.Bench bench() {
        return new MechanismFixtures.Bench(MechanismFixtures.physicsFlywheel().plant, null, null, null, 1);
    }

    static Map<String, Object> params() {
        return MechanismFixtures.flywheelParams(MechanismFixtures.bare6000().countsPerShaftRev());
    }

    static SimMotor launcher(MechanismFixtures.Bench b) {
        return b.plant.motor(0);
    }

    @Test
    public void coastRunsInFloatAndPutsBackTheTeamsZeroPowerBehavior() throws Exception {
        for (SimMotor.ZeroPowerBehavior team : SimMotor.ZeroPowerBehavior.values()) {
            MechanismFixtures.Bench b = bench();
            launcher(b).setZeroPowerBehavior(team);
            Map<String, Object> p = params();
            p.put("volts", 6.0);
            p.put("limits", Json.obj("powerCap", 0.6));
            DriveHarness.Run r = b.run("COAST", "Launcher", p, MAX_S);
            assertTrue(team + ": " + r, r.ok());
            Map<String, Object> v = r.values();
            assertTrue(team + ": " + v, ((Number) v.get("cutTps")).doubleValue() > 500);
            assertEquals(team.name(), v.get("zeroPowerAfter"));
            assertEquals(team, launcher(b).zeroPowerBehavior());
            assertFalse(launcher(b).prepared());
            assertEquals(0, launcher(b).power(), 0);
            // the coast rows: zero power, the speed falling
            double[] phase = r.column("aux1"), power = r.column("power"), vel = r.column("velocity");
            int first = -1, last = -1;
            for (int i = 0; i < phase.length; i++) {
                if (phase[i] != 2) continue;
                if (first < 0) first = i;
                last = i;
                assertEquals(0, power[i], 0);
            }
            assertTrue(first > 0 && last > first + 20);
            assertTrue(vel[last] < 0.8 * vel[first]);
        }
    }

    @Test
    public void maxSpeedReachesASteadySpeedAtTheMentorsCap() throws Exception {
        MechanismFixtures.Bench b = bench();
        Map<String, Object> p = params();
        p.put("limits", Json.obj("powerCap", 1.0));
        p.put("onBlocks", Boolean.TRUE);
        DriveHarness.Run r = b.run("MAX_SPEED", "Launcher", p, MAX_S);
        assertTrue(r.toString(), r.ok());
        Map<String, Object> v = r.values();
        double peak = ((Number) v.get("peakTps")).doubleValue();
        // a 6000 RPM motor with 28 counts per turn: at most 2800 ticks/s at 12 V
        assertTrue("peak " + peak, peak > 1500 && peak < 3200);
        assertNotNull(v.get("batteryVolts"));
        assertEquals(SimMotor.ZeroPowerBehavior.BRAKE, launcher(b).zeroPowerBehavior());
    }

    @Test
    public void maxSpeedIsRefusedWithoutTheMentorCap() throws Exception {
        MechanismFixtures.Bench b = bench();
        try {
            b.run("MAX_SPEED", "Launcher", params(), MAX_S);
            throw new AssertionError("MAX_SPEED should refuse");
        } catch (Exception e) {
            assertTrue(e.getMessage(), e.getMessage().contains("mentor power setting"));
        }
        assertFalse(launcher(b).prepared());
    }

    @Test
    public void zeroPowerFloatReadsWhatTheTeamsCodeLeft() throws Exception {
        for (SimMotor.ZeroPowerBehavior team : SimMotor.ZeroPowerBehavior.values()) {
            MechanismFixtures.Bench b = bench();
            launcher(b).setZeroPowerBehavior(team);
            Map<String, Object> p = params();
            p.put("bangBang", Boolean.TRUE);
            p.put("checks", Arrays.<Object>asList("zeroPowerFloat", "countedVsFed"));
            DriveHarness.Run r = b.run("CHECKS", "Launcher", p, MAX_S);
            assertTrue(r.toString(), r.ok());
            Map<String, Object> c = check(r, "zeroPowerFloat");
            assertEquals(team + ": " + c, team == SimMotor.ZeroPowerBehavior.FLOAT ? "pass" : "fail", c.get("result"));
            assertEquals("skip", check(r, "countedVsFed").get("result"));
            assertEquals(team, launcher(b).zeroPowerBehavior());
        }
    }

    @Test
    public void theCurrentAlertIsClearedAfterTheChecks() throws Exception {
        MechanismFixtures.Bench b = bench();
        Map<String, Object> p = params();
        p.put("limits", Json.obj("currentCheck", Boolean.TRUE, "currentLimitA", 15.0));
        p.put("checks", Arrays.<Object>asList("stall"));
        DriveHarness.Run r = b.run("CHECKS", "Launcher", p, MAX_S);
        assertTrue(r.toString(), r.ok());
        Map<String, Object> c = check(r, "stall");
        assertEquals(String.valueOf(c), "pass", c.get("result"));
        assertTrue(String.valueOf(c.get("message")), String.valueOf(c.get("message")).contains("current alert"));
        SimTuneIO io = b.devices.last();
        assertFalse(io.currentAlert(0));
        io.prepareForTest(0);
        assertFalse("no alert left set", io.currentAlert(0));
        io.restore();
    }

    @Test
    public void aFeederServoIsRefusedInTheSimulator() throws Exception {
        MechanismFixtures.Bench b = bench();
        Map<String, Object> p = params();
        p.put("limits", Json.obj("powerCap", 0.9));
        p.put("onBlocks", Boolean.TRUE);
        p.put("gains", Json.obj("kS", 0.2, "kV", 0.12, "kP", 0.05));
        p.put("setpoint", 40.0);
        p.put("feeder", Json.obj("kind", "servo", "name", "gate"));
        try {
            b.run("BURST", "Launcher", p, MAX_S);
            throw new AssertionError("BURST should refuse");
        } catch (Exception e) {
            assertTrue(e.getMessage(), e.getMessage().contains("The simulator has no feeder servo (gate)"));
        }
        assertFalse(launcher(b).prepared());
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> check(DriveHarness.Run r, String id) {
        for (Object o : (List<Object>) r.values().get("checks")) {
            Map<String, Object> c = (Map<String, Object>) o;
            if (id.equals(c.get("id"))) return c;
        }
        throw new AssertionError("no " + id + " in " + r);
    }
}
