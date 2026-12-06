package com.kinetic.tuning;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.PowerGuard;
import com.kinetic.tuning.fakes.FakeDriveIO;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The drive test state machines on an ideal fake drive (DRIVE-TUNING-SPEC §3.5, §8 Library row, §9): power patterns,
 * zero-power modes, time caps, the geofence, NaN refusals, restore, and a PowerGuard trip.
 */
public class DriveTestsTest {
    static final double DT = 0.01;
    static final double E = 1e-9;

    // ------------------------------------------------------------------------------------------------ harness

    static Map<String, Object> params(Object... kv) {
        return Json.obj(kv);
    }

    static Map<String, Object> limits(Object... kv) {
        return Json.obj(kv);
    }

    static DriveTests.Proc start(DriveTests dt, String kind, Map<String, Object> p) throws Exception {
        DriveTests.Proc proc = (DriveTests.Proc) dt.create(kind);
        proc.start(p, dt.io().nanoTime());
        return proc;
    }

    /** Steps until the procedure ends (or maxS of simulated time); returns the final state. */
    static int run(DriveTests.Proc p, FakeDriveIO io, double maxS) {
        int steps = (int) Math.ceil(maxS / DT);
        for (int i = 0; i < steps; i++) {
            int r = p.step(io.nanoTime());
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return TestProcedure.RUNNING;
    }

    static void steps(DriveTests.Proc p, FakeDriveIO io, int count) {
        for (int i = 0; i < count; i++) {
            assertEquals(String.valueOf(p.result()), TestProcedure.RUNNING, p.step(io.nanoTime()));
            io.step(DT);
        }
    }

    static String error(DriveTests.Proc p) {
        return String.valueOf(p.result().get("error"));
    }

    /** Ended cleanly: motors at zero, restored exactly once, never a non-finite power. */
    static void assertEnded(FakeDriveIO io) {
        assertEquals(0, io.maxAbsPower(), E);
        assertEquals(1, io.prepareCalls);
        assertEquals(1, io.restoreCalls);
        assertEquals(0, io.nonFiniteSent);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    static double num(Object o) {
        return ((Number) o).doubleValue();
    }

    static void assertSigns(double[] expected, double[] powers) {
        for (int i = 0; i < expected.length; i++) {
            assertEquals("motor " + i + " in " + Arrays.toString(powers), expected[i], Math.signum(powers[i]), 0);
        }
    }

    /** A gamepad1 whose sticks and buttons the test sets. */
    static final class Pad implements GamepadSource {
        double ly, lx, rx;
        int buttons;

        @Override
        public String sample(int slot, double[] out) {
            if (slot != 1) return null;
            GamepadSnapshot.clear(out);
            out[GamepadSnapshot.LEFT_STICK_X] = lx;
            out[GamepadSnapshot.LEFT_STICK_Y] = ly;
            out[GamepadSnapshot.RIGHT_STICK_X] = rx;
            out[GamepadSnapshot.BUTTONS] = buttons;
            return "";
        }
    }

    // ------------------------------------------------------------------------------------------------ dispatch

    @Test
    public void dispatchRefusesUnknownReservedAndDuplicateTests() throws Exception {
        DriveTests dt = new DriveTests(new FakeDriveIO(4));
        try {
            dt.create("SPIN_FAST");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("not a drive test"));
        }
        for (String reserved : DriveTests.RESERVED) {
            try {
                dt.create(reserved);
                fail(reserved);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains("not built into this version"));
            }
        }
        DriveTests.Proc p = start(dt, "IMU", params());
        assertTrue(dt.busy());
        try {
            dt.create("VMAX");
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("already running"));
        }
        Map<String, Object> a = dt.apply(Json.obj("path", "x.Y.Z", "kind", "staticField"), 1.0);
        assertTrue(String.valueOf(a.get("error")).contains("Stop the running test"));
        assertFalse(Boolean.TRUE.equals(dt.rebuild("a.B#c", null).get("ok")));
        dt.stopNow();
        assertFalse(dt.busy());
        assertNotNull(dt.create("VMAX"));
        for (String k : DriveTests.KINDS) assertTrue(DriveTests.isKind(k));
        assertEquals(23, DriveTests.KINDS.size());
    }

    @Test
    public void columnsStayWithinTheBudget() throws Exception {
        for (String kind : DriveTests.KINDS) {
            // PIDF_LOOP and CENTRIPETAL need the rebuilt team follower: DriveLoopTestsTest checks their columns
            if ("PIDF_LOOP".equals(kind) || "CENTRIPETAL".equals(kind)) continue;
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests dt = new DriveTests(io, new Pad());
            Map<String, Object> p = "VALIDATE".equals(kind) ? params("run", "Line")
                    : "FF_CHECK".equals(kind) ? params("feedforward", Json.obj("kV", 0.015)) : params();
            DriveTests.Proc proc = start(dt, kind, p);
            String[] cols = proc.columns();
            assertEquals(kind, "t", cols[0]);
            assertTrue(kind + " " + cols.length, cols.length <= 32);
            assertEquals(proc.step(io.nanoTime()), TestProcedure.RUNNING);
            double[] row = new double[32];
            assertEquals(cols.length, proc.row(row));
            assertEquals(0, proc.row(row));
            proc.stopOutputs();
            assertEnded(io);
        }
        // a six-motor tank: the lower groups drop out, the row stays at 32 or less
        FakeDriveIO io = new FakeDriveIO(6);
        DriveTests.Proc proc = start(new DriveTests(io), "RAMP_ANGULAR", params());
        assertTrue(proc.columns().length <= 32);
        assertTrue(Arrays.asList(proc.columns()).contains("p5"));
        proc.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ setup tests

    @Test
    public void imuSpinsCounterClockwiseAndFindsPlusZ() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "IMU", params());
        steps(p, io, 5);
        assertSigns(new double[]{-1, 1, -1, 1}, io.power);
        assertEquals(0.3, io.maxAbsPower(), 1e-9);
        assertEquals(TestProcedure.DONE, run(p, io, 10));
        assertEnded(io);
        assertEquals("z", p.result().get("dominantAxis"));
        assertEquals(1.0, num(p.result().get("sign")), 0);
        assertEquals(Boolean.FALSE, io.brakeHistory.get(0));
    }

    @Test
    public void imuRefusesWithoutAnImu() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.imuAvailable = false;
        try {
            start(new DriveTests(io), "IMU", params());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("IMU"));
        }
        assertEquals(1, io.restoreCalls);
    }

    @Test
    public void directionsRunsOneMotorAtATimeThenThePatterns() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "DIRECTIONS", params());
        int seen = 0;
        for (int i = 0; i < 5000 && p.step(io.nanoTime()) == TestProcedure.RUNNING; i++) {
            DriveTests.Proc d = p;
            if (d.phase == 0) {
                int nonZero = 0;
                for (double v : io.power) if (v != 0) nonZero++;
                assertTrue(nonZero <= 1);
                if (nonZero == 1) seen++;
            }
            io.step(DT);
        }
        assertEquals(TestProcedure.DONE, p.state);
        assertTrue(seen > 0);
        assertEnded(io);
        assertArrayEquals(new boolean[]{true, true}, io.configureCalls.get(0));
        List<Object> motors = list(p.result().get("motors"));
        assertEquals(4, motors.size());
        for (int i = 0; i < 4; i++) assertEquals(i, ((Number) map(motors.get(i)).get("mostMoved")).intValue());
        Map<String, Object> patterns = map(p.result().get("patterns"));
        assertTrue(num(map(patterns.get("forward")).get("dx")) > 1);
        assertTrue(num(map(patterns.get("left")).get("dy")) > 1);
        assertTrue(num(map(patterns.get("turn")).get("dh")) > 0.1);
    }

    @Test
    public void directionsOnBlocksSkipsThePatterns() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "DIRECTIONS", params("blocks", true));
        assertEquals(TestProcedure.DONE, run(p, io, 10));
        assertEquals(Boolean.FALSE, p.result().get("chassisPatterns"));
        assertTrue(map(p.result().get("patterns")).isEmpty());
    }

    @Test
    public void pushCoastsAndEndsWhenTheRobotIsStill() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PUSH_FORWARD", params("zeroPower", "BRAKE"));
        assertFalse(io.brake);
        io.hand = new double[]{12, 0, 0};
        steps(p, io, 200);
        io.hand = new double[]{0, 0, 0};
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        assertEnded(io);
        for (double[] h : io.history) for (double v : h) assertEquals(0, v, 0);
        assertFalse(p.powered());
        assertEquals(24, num(p.result().get("dx")), 0.5);
        assertEquals(24 * 40, ((double[]) p.result().get("wheels"))[0], 25);
        assertEquals(24 * 2000, ((double[]) p.result().get("pods"))[0], 500);
    }

    @Test
    public void pushWithNoMovementHitsTheTimeCap() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "PUSH_LATERAL", params());
        assertEquals(TestProcedure.FAULT, run(p, io, 61));
        assertTrue(error(p), error(p).contains("No movement"));
        assertEnded(io);
    }

    @Test
    public void spinOffsetsSpinsHalfATurnWithOffsetsZeroed() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "SPIN_OFFSETS", params());
        assertEquals(TestProcedure.DONE, run(p, io, 10));
        assertEnded(io);
        assertArrayEquals(new boolean[]{true, false}, io.configureCalls.get(0));
        assertEquals(Boolean.TRUE, p.result().get("accepted"));
        assertTrue(p.powered());
        assertTrue(Math.abs(num(p.result().get("dh"))) > Math.toRadians(175));
    }

    @Test
    public void otosAngularPoweredCountsTurns() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "OTOS", params("mode", "angular", "hand", false, "turns", 2.0));
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        assertTrue(num(p.result().get("accumulatedRad")) >= 4 * Math.PI);
        // the hub IMU's integrated turn is the powered run's reference
        assertEquals(num(p.result().get("accumulatedRad")), num(p.result().get("imuTurnedRad")), 0.1);
        assertEnded(io);
        try {
            start(new DriveTests(new FakeDriveIO(4)), "OTOS", params("mode", "sideways"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("OTOS mode"));
        }
    }

    @Test
    public void otosAngularByHandEndsOnlyOnStopOrTheTimeCap() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "OTOS", params("mode", "angular", "turns", 1.0));
        assertFalse(p.powered());
        io.hand = new double[]{0, 0, 2 * Math.PI}; // three turns by hand: past turns + 1, which stops a powered run
        steps(p, io, 300);
        io.hand = new double[]{0, 0, 0};
        steps(p, io, 500); // a long pause (regripping) does not end it
        p.stopOutputs();
        assertEnded(io);
        assertEquals(6 * Math.PI, num(p.result().get("accumulatedRad")), 0.1);
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
        for (double[] h : io.history) for (double v : h) assertEquals(0, v, 0);

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "OTOS", params("mode", "angular", "limits", limits("timeoutS", 3.0)));
        io.hand = new double[]{0, 0, Math.PI};
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        assertTrue(String.valueOf(p.result().get("note")).contains("time cap"));
        assertEnded(io);
    }

    @Test
    public void odometryCheckMovesForwardLeftAndTurns() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "ODOMETRY_CHECK", params());
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEnded(io);
        Map<String, Object> r = p.result();
        assertTrue(num(map(r.get("forward")).get("dx")) > 2);
        assertTrue(num(map(r.get("left")).get("dy")) > 2);
        assertTrue(num(map(r.get("turn")).get("dh")) > 0.02);
        assertEquals(0, num(map(r.get("rest")).get("dx")), 0.2);
    }

    @Test
    public void localizationDrivesFromGamepadOneAndMarks() throws Exception {
        try {
            start(new DriveTests(new FakeDriveIO(4)), "LOCALIZATION", params());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("gamepad"));
        }
        FakeDriveIO io = new FakeDriveIO(4);
        Pad pad = new Pad();
        DriveTests.Proc p = start(new DriveTests(io, pad), "LOCALIZATION", params());
        pad.ly = -1; // stick up = forward
        steps(p, io, 3);
        assertArrayEquals(new double[]{0.5, 0.5, 0.5, 0.5}, io.power, E);
        pad.buttons = GamepadSnapshot.BIT_A;
        steps(p, io, 2);
        pad.buttons = 0;
        steps(p, io, 2);
        p.stopOutputs();
        assertEnded(io);
        assertEquals(1, list(p.result().get("marks")).size());
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
    }

    // ------------------------------------------------------------------------------------------------ ramps

    @Test
    public void rampPatternsAndTheDistanceStop() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "RAMP_FORWARD", params("distanceIn", 24.0));
        assertTrue(io.brake);
        steps(p, io, 50);
        assertSigns(new double[]{1, 1, 1, 1}, io.power);
        double early = io.power[0];
        steps(p, io, 50);
        assertTrue(io.power[0] > early);
        assertEquals(0.1 * 1.0, io.power[0], 0.02);
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEquals("distance", p.result().get("endReason"));
        assertEnded(io);

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "RAMP_LATERAL", params("rampRate", 0.5));
        steps(p, io, 20);
        assertSigns(new double[]{-1, 1, 1, -1}, io.power);
        p.stopOutputs();

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "RAMP_ANGULAR", params("rampRate", 0.5, "turns", 0.25));
        steps(p, io, 20);
        assertSigns(new double[]{-1, 1, -1, 1}, io.power);
        assertEquals(TestProcedure.DONE, run(p, io, 10));
        assertEquals("heading", p.result().get("endReason"));
    }

    @Test
    public void rampCompletesAtItsMaximum() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.wheelSpeedIn = 5; // a slow robot never reaches the end of the lane
        DriveTests.Proc p = start(new DriveTests(io), "RAMP_FORWARD", params("rampRate", 0.5, "rampMax", 0.6));
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        assertEquals("rampDone", p.result().get("endReason"));
        assertEquals(0.6, num(p.result().get("peakPower")), 1e-9);
    }

    @Test
    public void rampTheWrongWayStops() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.inverted = true;
        DriveTests.Proc p = start(new DriveTests(io), "RAMP_FORWARD", params("rampRate", 0.5));
        assertEquals(TestProcedure.FAULT, run(p, io, 10));
        assertTrue(error(p), error(p).contains("moved backward"));
        assertEnded(io);
    }

    @Test
    public void tankRampsAndRefusesStrafing() throws Exception {
        FakeDriveIO io = new FakeDriveIO(2);
        DriveTests.Proc p = start(new DriveTests(io), "RAMP_ANGULAR", params("rampRate", 0.5));
        steps(p, io, 10);
        assertSigns(new double[]{-1, 1}, io.power);
        p.stopOutputs();
        String[] strafing = {"PUSH_LATERAL", "RAMP_LATERAL", "FEEDBACK"};
        for (String k : strafing) {
            try {
                start(new DriveTests(new FakeDriveIO(2)), k, params());
                fail(k);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage(), e.getMessage().contains("mecanum") || e.getMessage().contains("strafe"));
            }
        }
        // the motors map decides even with four motors
        FakeDriveIO four = new FakeDriveIO(4, true);
        p = start(new DriveTests(four), "RAMP_FORWARD", params("motors", Json.obj("left", Collections.emptyList(),
                "right", Collections.emptyList()), "rampRate", 0.5));
        steps(p, four, 10);
        assertSigns(new double[]{1, 1, 1, 1}, four.power);
        p.stopOutputs();
    }

    // ------------------------------------------------------------------------------------------------ coast tests

    @Test
    public void vmaxZeroPowerModesAndTheLastTenMean() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", params());
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEnded(io);
        // the start's default (FLOAT), then forward BRAKE (manualBrakeMode) kept for its stop, strafe FLOAT, its stop BRAKE
        assertEquals(Arrays.asList(false, true, false, true), io.brakeHistory);
        Map<String, Object> fwd = map(p.result().get("forward"));
        assertEquals(66.9, num(fwd.get("maxVelocity")), 2);
        assertTrue(((Number) fwd.get("samples")).intValue() >= 10);
        assertTrue(p.result().containsKey("left"));
    }

    @Test
    public void vmaxUsesThePoseWhenTheVelocityIsNaNAndRefusesANaNPose() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.nanVelocity = true; // the pose's finite difference stands in
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", params());
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEquals(66.9, num(map(p.result().get("forward")).get("maxVelocity")), 2);

        io = new FakeDriveIO(4);
        io.nanVelocity = true;
        p = start(new DriveTests(io), "VMAX", params());
        steps(p, io, 3);
        io.nanPose = true;
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertTrue(error(p), error(p).contains("pose"));
        assertEnded(io);
    }

    @Test
    public void decelTriggerNeverReachedIsATimeout() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.wheelSpeedIn = 10; // a robot slower than the 30 in/s trigger
        DriveTests.Proc p = start(new DriveTests(io), "DECEL", params());
        assertEquals(TestProcedure.FAULT, run(p, io, 10));
        assertTrue(error(p), error(p).contains("Never reached 30 in/s within 3 s"));
        assertTrue(num(p.result().get("durationS")) < 3.2);
        assertEnded(io);
    }

    @Test
    public void decelRunsThreeTrialsOutAndBack() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "DECEL", params());
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        List<Object> trials = list(p.result().get("trials"));
        assertEquals(3, trials.size());
        assertEquals(1.0, num(map(trials.get(0)).get("sign")), 0);
        assertEquals(-1.0, num(map(trials.get(1)).get("sign")), 0);
        assertEquals("floor", map(trials.get(0)).get("endReason"));
        assertTrue(Math.abs(num(map(trials.get(0)).get("cutoffSpeed"))) > 30);
        assertEnded(io);
        assertTrue(Arrays.asList(p.columns()).contains("trial"));
    }

    @Test
    public void headingBrakeAlternatesAndStepsThePowerDown() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "HEADING_BRAKE", params("trials", 4.0, "brakeTimeoutS", 1.0));
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        List<Object> trials = list(p.result().get("trials"));
        assertEquals(4, trials.size());
        double last = 2;
        for (int i = 0; i < 4; i++) {
            Map<String, Object> t = map(trials.get(i));
            assertEquals(i % 2 == 0 ? 1.0 : -1.0, num(t.get("sign")), 0);
            assertTrue(num(t.get("power")) < last);
            last = num(t.get("power"));
            assertTrue(num(t.get("angle")) > 0);
        }
        assertEquals(1.0, DriveCoastTests.HeadingBrake.powerOf(0, 12, 1, 0.2, 1.5), E);
        assertEquals(0.2, DriveCoastTests.HeadingBrake.powerOf(11, 12, 1, 0.2, 1.5), E);
        assertTrue(DriveCoastTests.HeadingBrake.powerOf(6, 12, 1, 0.2, 1.5) > 0.6); // biased toward high power
        assertEnded(io);
    }

    @Test
    public void headingIdAndTranslationalIdFinish() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "HEADING_ID", params());
        steps(p, io, 5);
        assertSigns(new double[]{-1, 1, -1, 1}, io.power);
        assertEquals(0.4, io.maxAbsPower(), E);
        assertEquals(TestProcedure.DONE, run(p, io, 5));
        assertTrue(num(p.result().get("meanLastOmega")) > 0);
        assertEnded(io);

        io = new FakeDriveIO(4);
        p = start(new DriveTests(io), "TRANSLATIONAL_ID", params());
        assertEquals(TestProcedure.DONE, run(p, io, 8));
        assertEquals(0.4 * 66.9, num(map(p.result().get("forward")).get("meanLastSpeed")), 1.5);
        assertTrue(p.result().containsKey("left"));
        assertEnded(io);
    }

    @Test
    public void brakeRunsOutAndBackAndMeasuresBraking() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "BRAKE", params("powers", Arrays.asList(0.7, 0.5)));
        assertEquals(TestProcedure.DONE, run(p, io, 30));
        List<Object> trials = list(p.result().get("trials"));
        assertEquals(2, trials.size());
        assertTrue(num(map(trials.get(0)).get("brakeIn")) > 0);
        assertEquals(-1.0, num(map(trials.get(1)).get("sign")), 0);
        assertEnded(io);
        try {
            start(new DriveTests(new FakeDriveIO(4)), "BRAKE", params("distanceIn", 10.0));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("at least 15 in"));
        }
    }

    // ------------------------------------------------------------------------------------------------ guards

    @Test
    public void geofenceOverrunAndDrift() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "RAMP_FORWARD", params("distanceIn", 48.0));
        steps(p, io, 10);
        io.teleport(80, 0); // past 48 + 24 in, beyond the distance stop's reach in one loop
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertTrue(error(p), error(p).contains("Went past the end of the lane"));
        assertEnded(io);

        io = new FakeDriveIO(4);
        io.driftLeft = 2;
        p = start(new DriveTests(io), "RAMP_FORWARD", params("distanceIn", 96.0, "rampRate", 0.5,
                "limits", limits("crossDriftIn", 12.0)));
        assertEquals(TestProcedure.FAULT, run(p, io, 10));
        assertTrue(error(p), error(p).contains("Drifted"));
        assertEnded(io);
    }

    @Test
    public void timeCapIsAFault() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "IMU", params("limits", limits("timeoutS", 1.0)));
        assertEquals(TestProcedure.FAULT, run(p, io, 3));
        assertTrue(error(p), error(p).contains("time cap (1 s)"));
        assertEnded(io);
    }

    @Test
    public void aPoseThatTurnsNaNStopsTheTest() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "SPIN_OFFSETS", params());
        steps(p, io, 5);
        io.nanPose = true;
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertTrue(error(p).contains("stopped giving a pose"));
        assertEnded(io);
        FakeDriveIO none = new FakeDriveIO(4);
        none.poseAvailable = false;
        try {
            start(new DriveTests(none), "VMAX", params());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("pose"));
        }
        assertEquals(1, none.restoreCalls);
    }

    @Test
    public void aNonFinitePowerIsNeverSent() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.battery = Double.NaN;
        DriveTests.Proc p = start(new DriveTests(io), "FF_CHECK", params("feedforward",
                Json.obj("kV", 0.1, "units", "volts")));
        assertEquals(TestProcedure.FAULT, run(p, io, 2));
        assertTrue(error(p), error(p).contains("battery"));
        assertEnded(io);
    }

    @Test
    public void stopOutputsZeroesAndRestoresOnce() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", params());
        steps(p, io, 10);
        assertTrue(io.maxAbsPower() > 0.5);
        p.stopOutputs();
        assertEnded(io);
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
        p.stopOutputs();
        assertEquals(1, io.restoreCalls);
        assertEquals("Stopped.", p.result().get("error"));
    }

    @Test
    public void powerCapScalesEveryOutput() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", params("limits", limits("powerCap", 0.3)));
        steps(p, io, 3);
        assertEquals(0.3, io.maxAbsPower(), E);
        p.stopOutputs();
        try {
            start(new DriveTests(new FakeDriveIO(4)), "VMAX", params("limits", limits("powerCap", 1.5)));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("powerCap"));
        }
    }

    /** A hub reader whose input voltage the test sets. */
    static final class Hubs implements HubReader {
        double volts = 12.5;

        @Override
        public List<String> hubNames() {
            return Collections.singletonList("Control Hub");
        }

        @Override
        public double inputVolts(String hub) {
            return volts;
        }

        @Override
        public boolean notResponding(String hub) {
            return false;
        }

        @Override
        public double motorAmps(String motor) {
            return Double.NaN;
        }

        @Override
        public List<String> warnings() {
            return Collections.emptyList();
        }
    }

    /**
     * The runner's power-guard hook in miniature (DIAGNOSTICS-SPEC §3.4, as KineticTestRunner wires it): every 5th loop
     * feed the guard; a trip stops the procedure through stopOutputs and reports the fault.
     */
    @Test
    public void aPowerGuardTripStopsADriveTestWithAFault() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        Hubs hubs = new Hubs();
        PowerGuard guard = new PowerGuard(new PowerGuard.Settings());
        DriveTests.Proc p = start(new DriveTests(io), "VMAX", params());
        guard.start(io.nanoTime());
        assertEquals(null, guard.preRun(hubs));
        PowerGuard.Trip trip = null;
        for (int loop = 0; loop < 400 && trip == null; loop++) {
            assertEquals(TestProcedure.RUNNING, p.step(io.nanoTime()));
            if (loop == 50) hubs.volts = 8.4; // brownout under full power
            if (loop % 5 == 0) trip = guard.hub("Control Hub", hubs.inputVolts("Control Hub"), false, io.nanoTime());
            if (trip != null) {
                p.stopOutputs();
                break;
            }
            io.step(DT);
        }
        assertNotNull(trip);
        assertEquals("brownout", trip.kind);
        assertEnded(io);
        assertEquals(Boolean.TRUE, p.result().get("stopped"));
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertEquals(1, io.restoreCalls);
    }

    // ------------------------------------------------------------------------------------------------ follow tests

    @Test
    public void ffCheckTracksTheProfileWithTheRightKv() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "FF_CHECK", params("passes", 2.0,
                "feedforward", Json.obj("kV", 1 / 66.9, "kA", 0.0, "kStatic", 0.0)));
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        List<Object> passes = list(p.result().get("passes"));
        assertEquals(2, passes.size());
        assertTrue(num(map(passes.get(0)).get("rmsVelocityError")) < 3);
        assertEquals(-1.0, num(map(passes.get(1)).get("sign")), 0);
        assertEnded(io);
        assertTrue(Arrays.asList(p.columns()).containsAll(Arrays.asList("rv", "ra", "mv")));
        try {
            start(new DriveTests(new FakeDriveIO(4)), "FF_CHECK", params());
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("RAMP_FORWARD"));
        }
    }

    @Test
    public void ffCheckVoltsPerTickMath() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.battery = 12.0;
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", params(
                "feedforward", Json.obj("kV", 0.002, "kA", 0.0004, "kStatic", 1.2, "units", "volts", "inPerTick", 0.01)));
        p.step(io.nanoTime());
        // V = 1.2 + 0.002 * (30 / 0.01) + 0.0004 * (10 / 0.01) = 1.2 + 6 + 0.4 = 7.6; power = 7.6 / 12
        assertEquals(7.6 / 12, p.ffPower(30, 10), 1e-9);
        assertEquals(-(1.2 + 6) / 12, p.ffPower(-30, 0), 1e-9);
        p.stopOutputs();
    }

    @Test
    public void ffCheckRepositionPausesAndResumes() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        Pad pad = new Pad();
        DriveTests.Proc p = start(new DriveTests(io, pad), "FF_CHECK", params("feedforward", Json.obj("kV", 0.015)));
        steps(p, io, 20);
        pad.buttons = GamepadSnapshot.BIT_Y;
        steps(p, io, 2);
        assertEquals(DriveFollowTests.FfCheck.REPOSITION, p.phase);
        pad.buttons = 0;
        pad.rx = -1; // turn counter-clockwise by hand
        steps(p, io, 2);
        assertSigns(new double[]{-1, 1, -1, 1}, io.power);
        pad.rx = 0;
        pad.buttons = GamepadSnapshot.BIT_B;
        steps(p, io, 2);
        assertEquals(DriveFollowTests.FfCheck.RUN, p.phase);
        p.stopOutputs();
        assertEnded(io);
    }

    @Test
    public void feedbackLoopsOutAndBack() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "FEEDBACK", params("passes", 2.0));
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        List<Object> passes = list(p.result().get("passes"));
        assertEquals(2, passes.size());
        assertTrue(num(map(passes.get(0)).get("rmsCrossIn")) < 0.5);
        assertTrue(num(map(passes.get(0)).get("rmsAlongIn")) < 3);
        assertEquals(0, io.pose[0], 1.5);
        assertEnded(io);
    }

    @Test
    public void validateRunsEachPhaseOneShape() throws Exception {
        String[] runs = {"Line", "Strafe", "Square", "Turn"};
        for (String run : runs) {
            FakeDriveIO io = new FakeDriveIO(4);
            DriveTests.Proc p = start(new DriveTests(io), "VALIDATE", params("run", run));
            assertEquals(run + " " + p.result(), TestProcedure.DONE, run(p, io, 60));
            Map<String, Object> r = p.result();
            int segs = "Line".equals(run) || "Strafe".equals(run) ? 2 : "Square".equals(run) ? 4 : 6;
            assertEquals(run, segs, list(r.get("segments")).size());
            Map<String, Object> last = map(list(r.get("segments")).get(segs - 1));
            assertEquals(run, 0, num(last.get("errorXIn")), 1);
            assertEquals(run, 0, num(last.get("errorYIn")), 1);
            assertEquals(run, 0, num(last.get("errorHeadingDeg")), 3);
            assertEnded(io);
        }
        try {
            start(new DriveTests(new FakeDriveIO(4)), "VALIDATE", params("run", "Circle"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("Line, Strafe, Square, or Turn"));
        }
    }

    @Test
    public void trapezoidProfiles() {
        DriveFollowTests.Trapezoid t = new DriveFollowTests.Trapezoid(64, 40, 40, 20);
        double[] o = new double[3];
        t.sample(t.dur, o);
        assertEquals(64, o[0], 1e-9);
        assertEquals(0, o[1], 1e-9);
        t.sample(t.ta + 0.01, o);
        assertEquals(40, o[1], 1e-9);
        DriveFollowTests.Trapezoid tri = new DriveFollowTests.Trapezoid(4, 40, 40, 40);
        assertTrue(tri.peak < 40);
        tri.sample(tri.dur / 2, o);
        assertEquals(2, o[0], 1e-9);
        assertEquals(tri.peak, o[1], 1e-9);
    }
}
