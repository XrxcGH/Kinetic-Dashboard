// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.fakes.Follower;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.pedro3.Constants;
import com.kinetic.sim.fakes.rr1.MecanumDrive;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.SimFaults;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The {@code --profile drive} rig: the OpMode it lists, the TestHandler it is, the hand pushes, the
 * simFault handler, and testRebuild, testApply, and testRead on the compiled fake team classes (Pedro Pathing 3 and
 * Road Runner 1.0 shaped).
 */
public class DriveRigTest {
    static KineticSim.DriveRig rig() {
        return new KineticSim.DriveRig(new DrivePlant.Truth(), null, 1, null, null);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @Test
    public void theDriveProfileListsTheDriveTuningOpMode() {
        KineticSim sim = new KineticSim();
        boolean found = false;
        for (OpModeInfo o : sim.opModeList()) found |= KineticCore.DRIVE_TUNING_OPMODE.equals(o.name);
        assertFalse("the demo robot does not list it", found);
        sim.driveRig = rig();
        found = false;
        for (OpModeInfo o : sim.opModeList()) found |= KineticCore.DRIVE_TUNING_OPMODE.equals(o.name);
        assertTrue(found);
        assertEquals(sim.opModeList().size(), KineticSim.OPMODES.length + 1);
    }

    @Test
    public void theRigIsADriveTestHandlerForTheDriveTuningOpMode() {
        KineticSim.DriveRig r = rig();
        assertEquals(TestHandler.KIND_DRIVE, r.targetKind());
        assertEquals(KineticCore.DRIVE_TUNING_OPMODE, r.opModeName());
        assertNull(r.hubReader());
        assertFalse(r.running());
        assertNotNull(r.hardwareMap());
        assertEquals(HardwareMap.class, r.hardwareMap().getClass());
    }

    @Test
    public void handTestsAndTheirScriptedPushes() {
        assertTrue(KineticSim.DriveRig.handTest("PUSH_FORWARD", null));
        assertTrue(KineticSim.DriveRig.handTest("PUSH_LATERAL", Json.obj()));
        assertFalse(KineticSim.DriveRig.handTest("SPIN_OFFSETS", Json.obj()));
        assertTrue(KineticSim.DriveRig.handTest("SPIN_OFFSETS", Json.obj("hand", true)));
        assertTrue(KineticSim.DriveRig.handTest("OTOS", Json.obj()));
        assertFalse(KineticSim.DriveRig.handTest("OTOS", Json.obj("hand", false)));
        assertTrue(KineticSim.DriveRig.handTest("OTOS", Json.obj("mode", "linear", "hand", false)));
        assertFalse(KineticSim.DriveRig.handTest("VMAX", null));
        // the scripted push integrates to its distance
        double[] out = new double[3];
        double sum = 0;
        for (double s = 0; s < 4; s += 0.001) {
            KineticSim.DriveRig.script("PUSH_FORWARD", null, s, out);
            sum += out[0] * 0.001;
            assertEquals(0, out[1], 0);
        }
        assertEquals(48, sum, 0.05); // the lane the app asks for (soloPlan.ts PUSH_LANE_IN)
        KineticSim.DriveRig.script("SPIN_OFFSETS", null, 1.8, out);
        assertTrue(out[2] > 0);
    }

    @Test
    public void simFaultSetsTheDriveFlagsAndRefusesUnknownOnes() throws Exception {
        KineticSim.DriveRig r = rig();
        Object reply = r.simHandler().simFault(SimFaults.DRIVE_SHORT_LANE, true, 20);
        assertTrue(String.valueOf(reply).contains(SimFaults.DRIVE_SHORT_LANE));
        assertEquals(20, r.faults.value(SimFaults.DRIVE_SHORT_LANE, 0), 0);
        assertFalse(r.brownout());
        r.simHandler().simFault(SimFaults.BROWNOUT, true, Double.NaN);
        assertTrue(r.brownout());
        try {
            r.simHandler().simFault("noSuchFault", true, Double.NaN);
            throw new AssertionError("an unknown flag is refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("Unknown simulator fault"));
        }
    }

    @Test
    public void aNewRunnerEachInitStopsTheOldOne() throws Exception {
        KineticSim.DriveRig r = rig();
        DriveHarness.Sink sink = new DriveHarness.Sink();
        r.attach(sink);
        r.handle("testStart", Json.obj("t", "testStart", "test", "IMU", "target", Json.obj("kind", "drive", "group", "sim"),
                "params", Json.obj()));
        assertTrue(r.running());
        r.newRunner();
        assertFalse(r.running());
        assertEquals(1, r.io.restoreCount());
    }

    @Test
    public void rebuildBuildsThePedroFollowerAndApplyChecksTheConfigVar() throws Exception {
        KineticSim.DriveRig r = rig();
        int before = Follower.built;
        Map<String, Object> res = map(r.handle("testRebuild", Json.obj("t", "testRebuild",
                "factory", Constants.class.getName() + "#createFollower")));
        assertEquals(res.toString(), Boolean.TRUE, res.get("ok"));
        assertEquals(Follower.class.getName(), res.get("className"));
        assertEquals(before + 1, Follower.built);
        assertTrue(((HardwareMap) r.hardwareMap()).requested.contains("pinpoint"));

        String path = Constants.class.getName() + ".foresight.maxAchievableForwardVelocity";
        Map<String, Object> target = Json.obj("path", path, "kind", "configVar");
        Map<String, Object> ok = map(r.handle("testApply", Json.obj("t", "testApply", "target", target, "value", 61.5)));
        assertNull(ok.toString(), ok.get("error"));
        assertEquals(61.5, ((Number) ok.get("readBack")).doubleValue(), 0);
        assertEquals(61.5, Constants.foresight.maxAchievableForwardVelocity.get(), 0);
        // the library's check runs on get(): a refused value is set back
        Map<String, Object> bad = map(r.handle("testApply", Json.obj("t", "testApply", "target", target, "value", -3.0)));
        assertTrue(String.valueOf(bad.get("error")), String.valueOf(bad.get("error")).contains("set back"));
        assertEquals(61.5, Constants.foresight.maxAchievableForwardVelocity.get(), 0);
        Constants.foresight.maxAchievableForwardVelocity.set(55.0);
        // live setters reach the rebuilt follower
        Map<String, Object> set = map(r.handle("testApply", Json.obj("t", "testApply",
                "target", Json.obj("path", "follower.setXVelocity", "kind", "setter"), "value", 40.0)));
        assertNull(set.toString(), set.get("error"));
        assertEquals(40.0, ((Number) set.get("readBack")).doubleValue(), 0);
    }

    @Test
    public void rebuildBuildsTheRoadRunnerDriveAndReadsItsParams() throws Exception {
        KineticSim.DriveRig r = rig();
        int before = MecanumDrive.built;
        Map<String, Object> res = map(r.handle("testRebuild", Json.obj("t", "testRebuild",
                "factory", "new " + MecanumDrive.class.getName())));
        assertEquals(res.toString(), Boolean.TRUE, res.get("ok"));
        assertEquals(before + 1, MecanumDrive.built);
        Map<String, Object> target = Json.obj("path", MecanumDrive.class.getName() + ".PARAMS.inPerTick", "kind", "nestedField");
        Map<String, Object> read = map(r.handle("testRead", Json.obj("t", "testRead", "target", target)));
        assertEquals(1.0, ((Number) read.get("readBack")).doubleValue(), 0);
        double inPerTick = r.plant.truth().wheelInPerTick;
        Map<String, Object> applied = map(r.handle("testApply", Json.obj("t", "testApply", "target", target, "value", inPerTick)));
        assertNull(applied.toString(), applied.get("error"));
        assertEquals(inPerTick, MecanumDrive.PARAMS.inPerTick, 0);
        MecanumDrive.PARAMS.inPerTick = 1;
        try {
            r.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "new com.kinetic.sim.fakes.rr1.NoSuchDrive"));
            throw new AssertionError("a missing class is refused");
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("was not found"));
        }
    }
}
