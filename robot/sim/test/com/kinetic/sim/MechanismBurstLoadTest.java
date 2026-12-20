// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * BURST end to end on the mechanisms profile's launcher with {@code --physics-flywheel} (plan item 10 S20): the rig gives
 * the launcher a {@link FlywheelLoad}, {@link SimTuneIO} feeds it one ball each time BURST pulses the feeder motor, and
 * the encoder sees one speed dip per ball (without the flag the launcher has no load and BURST counts no dips). A feed jam
 * lets only the first ball in, so BURST counts fewer dips than it fed (what the Counted versus fed check reads).
 */
public class MechanismBurstLoadTest {
    static final double DT = 0.02, MAX_S = 20;

    /** A catalog with the launcher's bare 6000 RPM motor (synthetic values); the other motors fall back. */
    static MotorModel.Catalog catalog() {
        String json = "[{\"id\": \"" + KineticSim.MechanismRig.LAUNCHER_MOTOR + "\", \"vendor\": \"Synthetic\","
                + " \"model\": \"bare motor, 6000 RPM\", \"freeRpm\": 6000, \"stallTorqueNm\": 0.144,"
                + " \"stallCurrentA\": 9.2, \"freeCurrentA\": 0.25, \"encoderCountsPerRev\": 28}]";
        return MotorModel.Catalog.parse(json, "test", null);
    }

    static Map<String, Object> burstParams() {
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Launcher", "motors", Arrays.asList(
                Json.obj("name", KineticSim.MechanismRig.LAUNCHER, "direction", "FORWARD", "encoder", true)),
                "units", "rev", "ticksPerUnit", 28.0);
        p.put("limits", Json.obj("powerCap", 1.0));
        p.put("onBlocks", Boolean.TRUE);
        p.put("gains", Json.obj("kS", 0.33, "kV", 0.123, "kP", 1.0));
        // wider than the hub's 20 ticks/s velocity steps around the speed held, narrower than a ball's dip
        p.put("bandFrac", 0.08);
        p.put("setpoint", 40.0);
        p.put("balls", 3.0);
        p.put("feeder", Json.obj("kind", "motor", "name", DemoConstants.Hardware.INTAKE_MOTOR));
        return p;
    }

    /** Runs BURST on the rig's launcher until it ends; returns the result's values. */
    static Map<String, Object> burst(KineticSim.MechanismRig rig) throws Exception {
        Kinetic.competitionMode(false);
        DriveHarness.Sink sink = new DriveHarness.Sink();
        rig.teamInit();
        rig.newRunner(null);
        rig.attach(sink);
        rig.runner().start("BURST", Json.obj("kind", TestHandler.KIND_MECHANISM, "group", "Launcher"), burstParams());
        double t = 0;
        while (rig.runner().running() && t < MAX_S) {
            rig.runner().heartbeat(true);
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, KineticSim.MechanismRig.OTHER_LOAD_A);
            t += DT;
        }
        Map<String, Object> result = sink.last("testResult");
        assertNotNull("BURST ended with a result", result);
        assertEquals(String.valueOf(result), Boolean.TRUE, result.get("ok"));
        @SuppressWarnings("unchecked")
        Map<String, Object> v = (Map<String, Object>) result.get("values");
        return v;
    }

    static double num(Map<String, Object> m, String k) {
        Object o = m.get(k);
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }

    @Test
    public void withThePhysicsFlywheelEachBallDipsTheLauncher() throws Exception {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog(), KineticSim.configuredDevices(), true);
        FlywheelLoad load = rig.flywheelLoad(rig.launcher);
        assertNotNull(load);
        assertNull(rig.flywheelLoad(rig.arm));
        Map<String, Object> v = burst(rig);
        assertEquals(String.valueOf(v), 3.0, num(v, "fed"), 0);
        assertEquals(String.valueOf(v), 3.0, num(v, "counted"), 0);
        assertEquals(3, load.launched());
        double worst = num(v, "worstDipPct");
        assertTrue("worst dip " + worst + "% (the band is 8%)", worst > 8 && worst < 40);
        @SuppressWarnings("unchecked")
        List<Object> perBall = (List<Object>) v.get("perBall");
        assertEquals(3, perBall.size());
        for (Object o : perBall) {
            @SuppressWarnings("unchecked")
            Map<String, Object> b = (Map<String, Object>) o;
            assertTrue(String.valueOf(b), num(b, "recoveryS") > 0 && num(b, "recoveryS") < 1);
        }
        // the IO BURST bound fed the launcher's load
        assertSame(load, rig.devices.last().feedLoad());
    }

    @Test
    public void withoutTheFlagTheLauncherHasNoLoad() throws Exception {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog(), KineticSim.configuredDevices());
        assertNull(rig.flywheelLoad(rig.launcher));
        Map<String, Object> v = burst(rig);
        assertEquals(3.0, num(v, "fed"), 0);
        assertEquals(String.valueOf(v), 0.0, num(v, "counted"), 0);
        assertNull(rig.devices.last().feedLoad());
    }

    @Test
    public void aFeedJamLetsOnlyTheFirstBallIn() throws Exception {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog(), KineticSim.configuredDevices(), true);
        rig.faults.set(SimFaults.FEED_JAM, true, 0);
        Map<String, Object> v = burst(rig);
        assertEquals(3.0, num(v, "fed"), 0);
        assertEquals(String.valueOf(v), 1.0, num(v, "counted"), 0);
        FlywheelLoad load = rig.flywheelLoad(rig.launcher);
        assertEquals(1, load.launched());
        assertEquals(2, load.jammed());
    }
}
