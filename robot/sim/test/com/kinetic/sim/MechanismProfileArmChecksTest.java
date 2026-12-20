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
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeNotNull;

/**
 * CHECKS on the mechanisms profile's own arm ({@link KineticSim.MechanismRig}: a 1.2 kg arm on a 2:1 chain that
 * back-drives, rest 45 degrees below horizontal), run through the rig's runner as {@code --profile mechanisms} runs it,
 * with the app's motor catalog (app/shared/motorCatalog.json, as run-sim passes it; skipped when it is not found). With
 * the calibration's own soft limits or limits typed in degrees, and with or without a kG, every check passes cleanly:
 * at the lower soft limit the arm holds its gravity volts instead of sinking on at zero power (plan item 7a L3 fix; the
 * Soft limits check used to warn about 30 ticks past the limit).
 */
public class MechanismProfileArmChecksTest {
    static final double DT = KineticSim.DT;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
    }

    /** The app's motor catalog, found above the compiled tests (robot/sim/out/tests) or the working folder, or null. */
    static File appCatalog() {
        List<File> starts = new ArrayList<File>();
        try {
            starts.add(new File(MechanismProfileArmChecksTest.class.getProtectionDomain().getCodeSource().getLocation()
                    .toURI()));
        } catch (Exception ignored) {
            // no code source: the working folder only
        }
        starts.add(new File("").getAbsoluteFile());
        for (File dir : starts) {
            for (int i = 0; i < 6 && dir != null; i++, dir = dir.getParentFile()) {
                File f = new File(dir, "app/shared/motorCatalog.json");
                if (f.isFile()) return f;
            }
        }
        return null;
    }

    /** The arm's params as the app sends them after Calibrate: Zero at the rest, Top 125 degrees up, Horizontal at 45. */
    static Map<String, Object> armParams(KineticSim.MechanismRig rig, double[] limitsDeg, double kG) {
        double tpd = rig.armPlant.countsPerUnit(0) * Math.PI / 180;
        Map<String, Object> limits = Json.obj("powerCap", 0.4);
        if (limitsDeg != null) {
            limits.put("min", limitsDeg[0]);
            limits.put("max", limitsDeg[1]);
        }
        Map<String, Object> p = Json.obj("type", "arm", "name", "Arm", "motors", Arrays.asList(
                Json.obj("name", KineticSim.MechanismRig.ARM, "direction", "FORWARD", "encoder", true)),
                "units", "deg", "ticksPerUnit", tpd, "gravity", "COSINE", "homing", "stall",
                "calibration", Json.obj("zeroTicks", 0.0, "topTicks", Math.floor(125 * tpd), "encoderSign", 1.0,
                        "horizontalTicks", 45 * tpd),
                "limits", limits);
        if (kG > 0) p.put("gains", Json.obj("kG", kG, "gravity", "COSINE"));
        return p;
    }

    /** One CHECKS run on the arm through the rig's runner (the app's commands), stepping the rig like the simulator. */
    static Map<String, Object> runArmChecks(KineticSim.MechanismRig rig, Map<String, Object> params) throws Exception {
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
        for (int i = 0; i < 4000 && rig.running(); i++) {
            rig.handle("testHeartbeat", Json.obj("t", "testHeartbeat", "held", true));
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, 0.5);
        }
        assertFalse("CHECKS finished", rig.running());
        for (int i = sent.size() - 1; i >= 0; i--) {
            Map<String, Object> m = Json.parseObject(sent.get(i));
            if ("testResult".equals(m.get("t"))) return m;
        }
        fail("no testResult");
        return null;
    }

    @Test
    public void theProfileArmPassesEveryCheckWithoutAWarning() throws Exception {
        File f = appCatalog();
        assumeNotNull(f); // the profile's arm motor comes from the app's catalog
        MotorModel.Catalog catalog = MotorModel.Catalog.load(f);
        double[][] limits = {null, {5, 120}, {10, 110}};
        for (double[] lim : limits) {
            for (boolean withKg : new boolean[]{false, true}) {
                KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog, KineticSim.configuredDevices());
                double kG = withKg ? rig.armPlant.gravityHoldVolts() : 0;
                Map<String, Object> r = runArmChecks(rig, armParams(rig, lim, kG));
                assertEquals("CHECKS ends ok: " + r, Boolean.TRUE, r.get("ok"));
                @SuppressWarnings("unchecked")
                Map<String, Map<String, Object>> c = MechanismChecksFaultMatrixTest.checks(
                        (Map<String, Object>) r.get("values"));
                String where = "limits "
                        + Arrays.toString(lim) + ", kG " + kG + ":" + MechanismChecksFaultMatrixTest.describe(c);
                for (String id : new String[]{"runMode", "encoderAlive", "direction", "softLimits", "stall",
                        "homing"}) {
                    assertNotNull(id + "; " + where, c.get(id));
                    assertEquals(id + "; " + where, "pass", c.get(id).get("result"));
                }
                assertEquals(where, "A slow move stopped inside both soft limits.",
                        c.get("softLimits").get("message"));
            }
        }
    }
}
