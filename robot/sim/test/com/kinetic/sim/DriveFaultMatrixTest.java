// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.SimFaults;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The drive simulator faults (DRIVE-TUNING-SPEC §6, §8): each flag, set through the {@code simFault} handler, shows in
 * the test that should catch it (a robot-side message, or the symptom in the result or samples the app diagnoses),
 * and the same test passes cleanly without it. Sim/Fault/brownout, from either the {@code simFault} command or the
 * simulated hubs' toggle, stops a running drive test through the power guard with the fault in testResult.
 */
public class DriveFaultMatrixTest {
    /** A run of {@code test} with {@code flag} on (null: no fault). */
    static DriveHarness.Run run(String flag, String test, Map<String, Object> params) throws Exception {
        DriveHarness h = new DriveHarness(new DrivePlant.Truth(), 1);
        if (flag != null) h.rig.simHandler().simFault(flag, true, Double.NaN);
        return h.run(test, params, 60);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    static double[] doubles(Object o) {
        List<?> l = (List<?>) o;
        double[] d = new double[l.size()];
        for (int i = 0; i < d.length; i++) d[i] = ((Number) l.get(i)).doubleValue();
        return d;
    }

    static double[] wheelsOfMotor(DriveHarness.Run r, int motor) {
        return doubles(map(list(r.values().get("motors")).get(motor)).get("wheels"));
    }

    static double patternDy(DriveHarness.Run r, String pattern) {
        return DriveHarness.num(map(map(r.values().get("patterns")).get(pattern)), "dy");
    }

    /** RMS of the second difference of a velocity column while the robot is near top speed (over 55 in/s). */
    static double jitter(double[] v) {
        double s = 0;
        int n = 0;
        for (int i = 1; i + 1 < v.length; i++) {
            if (v[i - 1] < 55 || v[i] < 55 || v[i + 1] < 55) continue;
            double d2 = v[i + 1] - 2 * v[i] + v[i - 1];
            s += d2 * d2;
            n++;
        }
        return Math.sqrt(s / n);
    }

    @Test
    public void everyDriveFlagIsDeclaredWithADescription() {
        List<SimFaults.Flag> drive = SimFaults.known(SimFaults.KIND_DRIVE);
        assertEquals(10, drive.size());
        for (SimFaults.Flag f : drive) assertTrue(f.name, f.description.endsWith("."));
        assertEquals(1, SimFaults.known(SimFaults.KIND_POWER).size());
        assertEquals(SimFaults.BROWNOUT, SimFaults.known(SimFaults.KIND_POWER).get(0).name);
    }

    @Test
    public void directionsSeesEachMotorTurnItsOwnWheelWhenWiredRight() throws Exception {
        DriveHarness.Run r = run(null, "DIRECTIONS", Json.obj());
        assertTrue(r.toString(), r.ok());
        for (int m = 0; m < 4; m++) {
            Map<String, Object> mm = map(list(r.values().get("motors")).get(m));
            assertEquals(m, ((Number) mm.get("mostMoved")).intValue());
            assertTrue(r.toString(), wheelsOfMotor(r, m)[m] > 50);
        }
        assertTrue(patternDy(r, "left") > 0.5);
    }

    @Test
    public void swappedMotorsStopTheStrafePattern() throws Exception {
        DriveHarness.Run r = run(SimFaults.DRIVE_MOTORS_SWAPPED, "DIRECTIONS", Json.obj());
        assertTrue(r.toString(), r.ok());
        // front left and back left fight: the strafe pattern becomes the one mecanum cannot drive
        assertEquals(0, patternDy(r, "left"), 0.2);
        assertTrue(DriveHarness.num(map(map(r.values().get("patterns")).get("forward")), "dx") > 0.5);
    }

    @Test
    public void aReversedSideTurnsTheRightWheelsBackward() throws Exception {
        DriveHarness.Run r = run(SimFaults.DRIVE_SIDE_REVERSED, "DIRECTIONS", Json.obj());
        assertTrue(r.toString(), r.ok());
        assertTrue(wheelsOfMotor(r, 0)[0] > 50);
        assertTrue(wheelsOfMotor(r, 1)[1] < -50);
        assertTrue(wheelsOfMotor(r, 2)[2] > 50);
        assertTrue(wheelsOfMotor(r, 3)[3] < -50);
    }

    @Test
    public void aReversedEncoderCountsBackward() throws Exception {
        DriveHarness.Run r = run(SimFaults.DRIVE_ENCODER_REVERSED, "DIRECTIONS", Json.obj());
        assertTrue(r.toString(), r.ok());
        assertTrue(wheelsOfMotor(r, 0)[0] < -50);
        for (int m = 1; m < 4; m++) assertTrue(wheelsOfMotor(r, m)[m] > 50);
    }

    @Test
    public void aReversedPodMakesTheRampSeeTheRobotGoBackward() throws Exception {
        DriveHarness.Run ok = run(null, "RAMP_FORWARD", Json.obj());
        assertTrue(ok.toString(), ok.ok());
        DriveHarness.Run r = run(SimFaults.DRIVE_POD_REVERSED, "RAMP_FORWARD", Json.obj());
        assertFalse(r.ok());
        assertTrue(r.message(), r.message().contains("moved backward"));
        DriveHarness.Run push = run(SimFaults.DRIVE_POD_REVERSED, "PUSH_FORWARD", Json.obj());
        assertTrue(doubles(push.values().get("pods"))[0] < -100);
    }

    @Test
    public void aWrongImuOrientationShowsOnTheWrongAxis() throws Exception {
        DriveHarness.Run ok = run(null, "IMU", Json.obj());
        assertTrue(ok.toString(), ok.ok());
        assertEquals("z", ok.values().get("dominantAxis"));
        assertEquals(1, DriveHarness.num(ok.values(), "sign"), 0);
        DriveHarness.Run r = run(SimFaults.DRIVE_IMU_WRONG, "IMU", Json.obj());
        assertTrue(r.toString(), r.ok());
        assertEquals("y", r.values().get("dominantAxis"));
        assertEquals(-1, DriveHarness.num(r.values(), "sign"), 0);
    }

    @Test
    public void aDeadLocalizerNeverPassesTheLane() throws Exception {
        Map<String, Object> p = Json.obj("direction", "forward");
        DriveHarness.Run ok = run(null, "VMAX", p);
        assertTrue(ok.toString(), ok.ok());
        DriveHarness.Run r = run(SimFaults.DRIVE_LOCALIZER_DEAD, "VMAX", p);
        assertFalse(r.ok());
        assertTrue(r.message(), r.message().startsWith("Did not pass 48 in within 4 s"));
    }

    @Test
    public void aShortLaneStopsTheRobotBeforeTheDistance() throws Exception {
        Map<String, Object> p = Json.obj("direction", "forward", "distanceIn", 40.0);
        assertTrue(run(null, "VMAX", p).ok());
        DriveHarness.Run r = run(SimFaults.DRIVE_SHORT_LANE, "VMAX", p);
        assertFalse(r.ok());
        assertTrue(r.message(), r.message().startsWith("Did not pass 40 in"));
    }

    @Test
    public void aSpeedCapMeansTheTriggerIsNeverReached() throws Exception {
        Map<String, Object> p = Json.obj("trials", 1.0);
        DriveHarness.Run ok = run(null, "DECEL", p);
        assertTrue(ok.toString(), ok.ok());
        DriveHarness.Run r = run(SimFaults.DRIVE_NO_TRIGGER, "DECEL", p);
        assertFalse(r.ok());
        assertTrue(r.message(), r.message().startsWith("Never reached 30 in/s"));
    }

    @Test
    public void aJammedDriveGivesARampWithNothingToFit() throws Exception {
        DriveHarness.Run r = run(SimFaults.DRIVE_DEGENERATE_FIT, "RAMP_FORWARD", Json.obj());
        assertEquals("rampDone", r.values().get("endReason"));
        for (String c : new String[]{"vel0", "vel1", "vel2", "vel3", "vx"}) {
            for (double v : r.column(c)) assertEquals(c, 0, v, 0);
        }
        // the powers did ramp: the app sees power with no motion and refuses the fit
        double[] p0 = r.column("p0");
        assertTrue(p0[p0.length - 2] > 0.8);
    }

    @Test
    public void noisyVelocityShowsInTheSamples() throws Exception {
        Map<String, Object> p = Json.obj("direction", "forward", "distanceIn", 72.0);
        DriveHarness.Run ok = run(null, "VMAX", p), r = run(SimFaults.DRIVE_VELOCITY_NOISY, "VMAX", p);
        assertTrue(r.toString(), r.ok());
        double sq = jitter(ok.column("vx")), sn = jitter(r.column("vx"));
        assertTrue(sq + " " + sn, sn > 4 && sq < 1);
    }

    @Test
    public void thePinpointResetQuirkZeroesThePoseAfterATest() throws Exception {
        DrivePlant.Truth t = new DrivePlant.Truth();
        t.pinpointResetAfterStop = true;
        DriveHarness h = new DriveHarness(t, 1);
        h.run("VMAX", Json.obj("direction", "forward"), 30);
        double[] pose = new double[3];
        h.rig.io.pose(pose);
        assertEquals(0, pose[0], 1e-9);
        assertTrue(h.plant().x() > 40); // the robot itself did not go anywhere
        DriveHarness plain = new DriveHarness(new DrivePlant.Truth(), 1);
        plain.run("VMAX", Json.obj("direction", "forward"), 30);
        plain.rig.io.pose(pose);
        assertEquals(plain.plant().x(), pose[0], 0.5);
    }

    // ------------------------------------------------------------------------------------------------ brownout

    /** A simulator with the drive rig on its simulated hubs, as {@code --profile drive} builds it. */
    static KineticSim driveSim() {
        KineticSim sim = new KineticSim();
        sim.driveRig = new KineticSim.DriveRig(new DrivePlant.Truth(), null, 1, sim.simHubs, null);
        return sim;
    }

    /** One simulator loop of the drive profile: a held heartbeat, the drive step, and the hubs' step. */
    static void simLoop(KineticSim sim) {
        sim.driveRig.runner().heartbeat(true);
        sim.driveStep(true);
        sim.simHubs.tick(sim.driveRig.plant.time(), sim.driveRig.plant.batteryVoltsExact());
    }

    static Map<String, Object> runWithBrownout(KineticSim sim, boolean fromCommand) throws Exception {
        DriveHarness.Sink sink = new DriveHarness.Sink();
        sim.driveRig.attach(sink);
        simLoop(sim); // the hubs have readings before the start
        sim.driveRig.handle("testStart", Json.obj("t", "testStart", "test", "RAMP_FORWARD", "target",
                Json.obj("kind", "drive", "group", "sim"), "params", Json.obj("distanceIn", 200.0)));
        for (int i = 0; i < 30; i++) simLoop(sim);
        assertTrue(sim.driveRig.running());
        if (fromCommand) sim.driveRig.simHandler().simFault(SimFaults.BROWNOUT, true, Double.NaN);
        else sim.simHubs.brownout = true; // the Sim/Fault/brownout toggle, as readToggles sets it
        for (int i = 0; i < 100 && sim.driveRig.running(); i++) simLoop(sim);
        assertFalse("the brownout stopped the test", sim.driveRig.running());
        for (int i = 0; i < DrivePlant.MOTORS; i++) assertEquals(0, sim.driveRig.plant.power(i), 0);
        Map<String, Object> res = sink.last("testResult");
        assertNotNull(res);
        return res;
    }

    @Test
    public void aBrownoutFromTheSimFaultCommandStopsTheDriveTest() throws Exception {
        KineticSim sim = driveSim();
        Map<String, Object> res = runWithBrownout(sim, true);
        assertEquals(Boolean.FALSE, res.get("ok"));
        Map<String, Object> f = map(res.get("fault"));
        assertEquals("brownout", f.get("kind"));
        assertTrue(sim.simHubs.brownout);
        // the fault latches: the next test is refused until it is cleared
        try {
            sim.driveRig.handle("testStart", Json.obj("t", "testStart", "test", "IMU", "target",
                    Json.obj("kind", "drive", "group", "sim"), "params", Json.obj()));
            fail("a latched fault refuses the next test");
        } catch (Exception expected) {
            assertNotNull(expected.getMessage());
        }
        assertEquals(1, sim.driveRig.io.restoreCount());
    }

    @Test
    public void theSimHubsBrownoutToggleStopsTheDriveTestToo() throws Exception {
        KineticSim sim = driveSim();
        Map<String, Object> res = runWithBrownout(sim, false);
        assertEquals("brownout", map(res.get("fault")).get("kind"));
        assertFalse(sim.driveRig.brownout()); // the toggle did not touch the drive flags
    }
}
