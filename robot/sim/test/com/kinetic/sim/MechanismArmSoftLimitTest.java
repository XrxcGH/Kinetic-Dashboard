// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.MotorModel;

import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeNotNull;

/**
 * The Soft limits check's slow move to the upper limit on an arm under gravity: the fixture's physics arm
 * ({@code ArmPlant}, 0.8 kg on a 2:1 chain), the fixture's KvKa arm, and the mechanisms profile's arm (a
 * {@code HandArm} on the app's catalog motor), each with and without a kG. Rising past horizontal the gravity volts
 * fall with the cosine, so volts that held the arm lower down push it harder and harder: the check's speed loop alone
 * let the physics arm reach eight times the slow speed (400 ticks/s against 50) and coast 15 ticks past the upper limit
 * after the guard cut the power (the check warns past 10). With the cosine feedforward ({@code Creeper.followGravity})
 * every arm reaches the limit within twice the slow speed and stops within 4 ticks of it, and the check passes (both
 * limits inside its allowance, so the lower limit's slow move is covered too).
 */
public class MechanismArmSoftLimitTest {
    static final double DT = KineticSim.DT;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
    }

    /** One CHECKS run at the upper limit: the farthest the arm went past it, and its speed when it got there. */
    static final class Upper {
        double hi, overshoot = Double.NEGATIVE_INFINITY, speedAtLimit = Double.NaN, slowSpeed;
        Map<String, Object> result;
    }

    static Upper run(MotorModel.Catalog catalog, double[] limitsDeg, boolean withKg) throws Exception {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog, KineticSim.configuredDevices());
        double tpd = rig.armPlant.countsPerUnit(0) * Math.PI / 180;
        double kG = withKg ? rig.armPlant.gravityHoldVolts() : 0;
        Map<String, Object> params = MechanismProfileArmChecksTest.armParams(rig, limitsDeg, kG);
        params.put("checks", Arrays.asList("softLimits"));
        double travel = Math.floor(125 * tpd);
        Upper u = new Upper();
        u.hi = limitsDeg != null ? limitsDeg[1] * tpd : (1 - 0.03) * travel;
        u.slowSpeed = Math.max(0.1 * travel, 50);
        final List<String> sent = new ArrayList<String>();
        rig.attach(new TestHandler.Sink() {
            @Override
            public void send(String json, boolean droppable) {
                sent.add(json);
            }
        });
        Map<String, Object> target = Json.obj("kind", TestHandler.KIND_MECHANISM, "group", "Arm");
        rig.handle("testHeartbeat", Json.obj("t", "testHeartbeat", "held", true));
        rig.handle("testStart", Json.obj("t", "testStart", "test", "CHECKS", "target", target, "params", params));
        double last = rig.arm.getCurrentPosition();
        for (int i = 0; i < 4000 && rig.running(); i++) {
            rig.handle("testHeartbeat", Json.obj("t", "testHeartbeat", "held", true));
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, 0.5);
            double p = rig.arm.getCurrentPosition();
            if (p >= u.hi && last < u.hi) u.speedAtLimit = (p - last) / DT;
            u.overshoot = Math.max(u.overshoot, p - u.hi);
            last = p;
        }
        assertFalse("CHECKS finished", rig.running());
        for (int i = sent.size() - 1; i >= 0 && u.result == null; i--) {
            Map<String, Object> m = Json.parseObject(sent.get(i));
            if ("testResult".equals(m.get("t"))) u.result = m;
        }
        return u;
    }

    /** The Soft limits check's result and message in one CHECKS result, or "missing". */
    @SuppressWarnings("unchecked")
    static String softLimits(Map<String, Object> result) {
        Map<String, Map<String, Object>> c = MechanismChecksFaultMatrixTest.checks(
                (Map<String, Object>) result.get("values"));
        Map<String, Object> s = c.get("softLimits");
        return s == null ? "missing" : s.get("result") + " (" + s.get("message") + ")";
    }

    @Test
    public void theSlowMoveReachesTheUpperLimitSlowlyAndStopsAtIt() throws Exception {
        File f = MechanismProfileArmChecksTest.appCatalog();
        assumeNotNull(f); // the profile's arm motor comes from the app's catalog
        MotorModel.Catalog catalog = MotorModel.Catalog.load(f);
        List<String> bad = new ArrayList<String>();
        for (double[] lim : new double[][]{null, {5, 120}, {10, 110}}) {
            for (boolean withKg : new boolean[]{false, true}) {
                Upper u = run(catalog, lim, withKg);
                String where = "limits " + Arrays.toString(lim) + ", kG " + withKg + ": overshoot "
                        + u.overshoot + " ticks, " + u.speedAtLimit + " ticks/s at the limit (slow speed "
                        + u.slowSpeed + ")";
                assertEquals(where + " " + u.result, Boolean.TRUE, u.result.get("ok"));
                // near the slow speed (the speed loop's own error and the encoder's steps), not several times it, and
                // the coast after the guard cuts the power only a few ticks (the check allows 2% of travel, 20 ticks)
                String soft = softLimits(u.result);
                if (!(u.speedAtLimit <= 2 * u.slowSpeed) || !(u.overshoot <= 4) || !soft.startsWith("pass ")) {
                    bad.add(where + ", softLimits " + soft);
                }
            }
        }
        assertTrue(bad.toString(), bad.isEmpty());
    }

    /** CHECKS (Soft limits only) on a fixture bench arm, with or without its kG: the upper limit's overshoot, speed. */
    static Upper bench(MechanismFixtures.Mech m, boolean withKg, double kG) throws Exception {
        MechanismFixtures.Bench b = new MechanismFixtures.Bench(m.plant, null, null, null, 1);
        Map<String, Object> p = new LinkedHashMap<String, Object>(m.params);
        p.put("homing", "stall");
        p.put("checks", Arrays.asList("softLimits"));
        if (withKg) p.put("gains", Json.obj("kG", kG, "gravity", "COSINE"));
        p.put("gravity", "COSINE");
        @SuppressWarnings("unchecked")
        Map<String, Object> cal = (Map<String, Object>) p.get("calibration");
        @SuppressWarnings("unchecked")
        Map<String, Object> lim = (Map<String, Object>) p.get("limits");
        double tpu = ((Number) p.get("ticksPerUnit")).doubleValue();
        double travel = ((Number) cal.get("topTicks")).doubleValue();
        Upper u = new Upper();
        u.hi = ((Number) lim.get("max")).doubleValue() * tpu;
        u.slowSpeed = Math.max(0.1 * travel, 50);
        Kinetic.competitionMode(false);
        b.sink.clear();
        b.runner.start("CHECKS", Json.obj("kind", TestHandler.KIND_MECHANISM, "group", m.group), p);
        double t0 = m.plant.timeS(), last = m.plant.motor(0).getCurrentPosition(), lastT = t0;
        while (b.runner.running() && m.plant.timeS() - t0 < 60) {
            b.loop(b.nextDt());
            double pos = m.plant.motor(0).getCurrentPosition(), now = m.plant.timeS();
            if (pos >= u.hi && last < u.hi) u.speedAtLimit = (pos - last) / (now - lastT);
            u.overshoot = Math.max(u.overshoot, pos - u.hi);
            last = pos;
            lastT = now;
        }
        assertFalse("CHECKS finished", b.runner.running());
        u.result = b.sink.last("testResult");
        return u;
    }

    @Test
    public void theFixtureArmsReachTheUpperLimitSlowlyAndStopAtIt() throws Exception {
        List<String> bad = new ArrayList<String>();
        for (String which : new String[]{"ArmPlant", "KvKaPlant"}) {
            for (boolean withKg : new boolean[]{false, true}) {
                MechanismFixtures.Mech m = "ArmPlant".equals(which) ? MechanismFixtures.physicsArm()
                        : MechanismFixtures.kvkaArm();
                double kG = ((Number) m.truth.get("kG")).doubleValue();
                Upper u = bench(m, withKg, kG);
                String where = which + ", kG " + withKg + ": overshoot " + u.overshoot + " ticks, " + u.speedAtLimit
                        + " ticks/s at the limit (slow speed " + u.slowSpeed + ")";
                assertEquals(where + " " + u.result, Boolean.TRUE, u.result.get("ok"));
                String soft = softLimits(u.result);
                if (!(u.speedAtLimit <= 2 * u.slowSpeed) || !(u.overshoot <= 4) || !soft.startsWith("pass ")) {
                    bad.add(where + ", softLimits " + soft);
                }
            }
        }
        assertTrue(bad.toString(), bad.isEmpty());
    }
}
