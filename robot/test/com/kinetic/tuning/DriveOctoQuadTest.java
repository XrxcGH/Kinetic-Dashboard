package com.kinetic.tuning;

import com.kinetic.core.Json;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * OCTOQUAD (item 11 S43, D15c): each OctoQuad pod's direction and ticks per inch from a push forward and a push to the
 * left, read through {@link DriveIO#pods} only, with synthetic pod counts (no OctoQuad, no simulator). The fake IO is
 * written here because the shared fakes have no writer this wave. Not yet hub-tested with an OctoQuad.
 */
public class DriveOctoQuadTest {
    static final double DT = 0.01;
    static final double E = 1e-6;
    /** goBILDA 4-bar pod (ticks per mm × 25.4) and swing-arm pod, ticks per inch. */
    static final double FOUR_BAR = 505.316944406, SWING_ARM = 336.877962768;

    /**
     * A drive with pods whose counts follow the robot's motion: pod i counts {@code xGain[i]} ticks per inch forward
     * and {@code yGain[i]} ticks per inch to the left (a negative gain is a reversed pod). The student's hand sets the
     * robot-frame velocity; the motors never move it.
     */
    static final class PodIO implements DriveIO {
        final int motors;
        final double[] xGain, yGain, pods, pose = new double[3];
        final double[] vel = new double[2];
        int podCount;
        boolean poseAvailable = true;
        long nanos = 3_000_000_000L;
        double maxPower;
        int prepareCalls, restoreCalls, configureCalls;

        PodIO(int motors, double[] xGain, double[] yGain) {
            this.motors = motors;
            this.xGain = xGain;
            this.yGain = yGain;
            this.pods = new double[xGain.length];
            this.podCount = xGain.length;
        }

        void step(double dt) {
            pose[0] += vel[0] * dt;
            pose[1] += vel[1] * dt;
            for (int i = 0; i < pods.length; i++) pods[i] += (xGain[i] * vel[0] + yGain[i] * vel[1]) * dt;
            nanos += (long) (dt * 1e9);
        }

        @Override public int motorCount() { return motors; }

        @Override
        public void setPowers(double[] powers) {
            for (double p : powers) maxPower = Math.max(maxPower, Math.abs(p));
        }

        @Override public void zeroPowerBrake(boolean brake) { }

        @Override
        public void wheelPositions(double[] out) {
            for (int i = 0; i < out.length; i++) out[i] = 0;
        }

        @Override
        public void wheelVelocities(double[] out) {
            for (int i = 0; i < out.length; i++) out[i] = 0;
        }

        @Override
        public boolean pose(double[] out) {
            if (!poseAvailable) return false;
            System.arraycopy(pose, 0, out, 0, 3);
            return true;
        }

        @Override public boolean robotVelocity(double[] out) { return false; }

        @Override
        public int pods(double[] posOut, double[] velOut) {
            for (int i = 0; i < podCount && i < posOut.length; i++) {
                posOut[i] = pods[i];
                velOut[i] = Double.NaN;
            }
            return podCount;
        }

        @Override public boolean imuRates(double[] out) { return false; }
        @Override public double batteryVolts() { return 12.5; }
        @Override public long nanoTime() { return nanos; }
        @Override public void prepareForTest() { prepareCalls++; }

        @Override
        public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
            configureCalls++;
        }

        @Override public void restore() { restoreCalls++; }
    }

    static DriveTests.Proc start(PodIO io, Object... kv) throws Exception {
        DriveTests.Proc p = (DriveTests.Proc) new DriveTests(io).create("OCTOQUAD");
        p.start(Json.obj(kv), io.nanoTime());
        return p;
    }

    /** The student's hand: moves the robot at (vx, vy) in/s for {@code s} seconds; returns the state at the end. */
    static int hold(DriveTests.Proc p, PodIO io, double vx, double vy, double s) {
        io.vel[0] = vx;
        io.vel[1] = vy;
        int steps = (int) Math.round(s / DT);
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < steps; i++) {
            r = p.step(io.nanoTime());
            if (r != TestProcedure.RUNNING) break;
            io.step(DT);
        }
        io.vel[0] = 0;
        io.vel[1] = 0;
        return r;
    }

    /** Push forward {@code in} inches in 2 s, hold still, push left the same, hold still. */
    static int pushBoth(DriveTests.Proc p, PodIO io, double in) {
        assertEquals(TestProcedure.RUNNING, hold(p, io, in / 2, 0, 2));
        assertEquals(TestProcedure.RUNNING, hold(p, io, 0, 0, 2));
        assertEquals(TestProcedure.RUNNING, hold(p, io, 0, in / 2, 2));
        return hold(p, io, 0, 0, 3);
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

    static void assertEnded(PodIO io) {
        assertEquals("it drives no motor", 0, io.maxPower, 0);
        assertEquals(1, io.prepareCalls);
        assertEquals(1, io.restoreCalls);
        assertEquals("the OctoQuad's own configuration is left as it is", 0, io.configureCalls);
    }

    // ------------------------------------------------------------------------------------------------ both pushes

    @Test
    public void aForwardPodAndAReversedStrafePodGiveTheirDirectionsAndTicksPerInch() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, -FOUR_BAR});
        DriveTests.Proc p = start(io, "localizer", Json.obj("kind", "octoquad"));
        assertFalse("a hand test: no hold-to-run", p.powered());
        assertEquals(TestProcedure.DONE, pushBoth(p, io, 48));
        assertEnded(io);
        Map<String, Object> r = p.result();
        assertEquals(2, num(r.get("podCount")), 0);
        assertEquals(Boolean.TRUE, r.get("forwardDone"));
        assertEquals(Boolean.TRUE, r.get("leftDone"));
        assertEquals(48, num(r.get("distanceIn")), 0);
        List<Object> pods = list(r.get("pods"));
        Map<String, Object> x = map(pods.get(0)), y = map(pods.get(1));
        assertEquals("x", x.get("axis"));
        assertEquals("FORWARD", x.get("direction"));
        assertEquals(FOUR_BAR, num(x.get("ticksPerInch")), FOUR_BAR * 0.01);
        assertEquals("y", y.get("axis"));
        assertEquals("REVERSE", y.get("direction"));
        assertEquals(FOUR_BAR, num(y.get("ticksPerInch")), FOUR_BAR * 0.01);
        assertEquals("FORWARD", map(r.get("podDirection")).get("x"));
        assertEquals("REVERSE", map(r.get("podDirection")).get("y"));
        assertEquals(FOUR_BAR, num(map(r.get("ticksPerInch")).get("x")), FOUR_BAR * 0.01);
        double[] fwd = (double[]) r.get("forwardPods"), left = (double[]) r.get("leftPods");
        assertEquals(48 * FOUR_BAR, fwd[0], 48 * FOUR_BAR * 0.01);
        assertEquals(0, fwd[1], E);
        assertEquals(0, left[0], E);
        assertEquals(-48 * FOUR_BAR, left[1], 48 * FOUR_BAR * 0.01);
        assertEquals("the localizer's own distance when it gave a pose", 48, num(r.get("forwardPoseIn")), 0.5);
        assertEquals(48, num(r.get("leftPoseIn")), 0.5);
        assertFalse(r.containsKey("error"));
    }

    @Test
    public void aReversedForwardPodAndSwingArmPodsOverAShorterPush() throws Exception {
        PodIO io = new PodIO(4, new double[]{-SWING_ARM, 0}, new double[]{0, SWING_ARM});
        DriveTests.Proc p = start(io, "distanceIn", 24.0);
        assertEquals(TestProcedure.DONE, pushBoth(p, io, 24));
        Map<String, Object> r = p.result();
        assertEquals("REVERSE", map(r.get("podDirection")).get("x"));
        assertEquals("FORWARD", map(r.get("podDirection")).get("y"));
        assertEquals(SWING_ARM, num(map(r.get("ticksPerInch")).get("x")), SWING_ARM * 0.01);
        assertEquals(SWING_ARM, num(map(r.get("ticksPerInch")).get("y")), SWING_ARM * 0.01);
        assertEquals(24, num(r.get("distanceIn")), 0);
    }

    @Test
    public void thePodsAreFoundByTheirMotionNotTheirOrder() throws Exception {
        // the strafe pod on the first channel, the forward pod on the second, and a little cross-talk from a crooked push
        PodIO io = new PodIO(4, new double[]{10, FOUR_BAR}, new double[]{FOUR_BAR, -8});
        DriveTests.Proc p = start(io);
        assertEquals(TestProcedure.DONE, pushBoth(p, io, 48));
        List<Object> pods = list(p.result().get("pods"));
        assertEquals("y", map(pods.get(0)).get("axis"));
        assertEquals("x", map(pods.get(1)).get("axis"));
        assertEquals("FORWARD", map(p.result().get("podDirection")).get("x"));
        assertEquals("FORWARD", map(p.result().get("podDirection")).get("y"));
    }

    @Test
    public void itWorksWithoutAPose() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        io.poseAvailable = false;
        DriveTests.Proc p = start(io);
        assertEquals(TestProcedure.DONE, pushBoth(p, io, 48));
        Map<String, Object> r = p.result();
        assertTrue(Double.isNaN(num(r.get("forwardPoseIn"))));
        assertEquals("FORWARD", map(r.get("podDirection")).get("y"));
    }

    // ------------------------------------------------------------------------------------------------ forward only

    @Test
    public void aTankDriveOnlyPushesForward() throws Exception {
        PodIO io = new PodIO(2, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc p = start(io);
        assertEquals(TestProcedure.RUNNING, hold(p, io, 24, 0, 2));
        assertEquals(TestProcedure.DONE, hold(p, io, 0, 0, 3));
        assertEnded(io);
        Map<String, Object> r = p.result();
        assertEquals(Boolean.FALSE, r.get("lateral"));
        assertEquals(Boolean.FALSE, r.get("leftDone"));
        assertNull(r.get("leftPods"));
        assertEquals("FORWARD", map(r.get("podDirection")).get("x"));
        assertFalse("the strafe pod did not move", map(r.get("podDirection")).containsKey("y"));
        assertNull(map(list(r.get("pods")).get(1)).get("axis"));
    }

    @Test
    public void forwardOnlySkipsTheLeftPushOnMecanum() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc p = start(io, "forwardOnly", true);
        assertEquals(TestProcedure.RUNNING, hold(p, io, 24, 0, 2));
        assertEquals(TestProcedure.DONE, hold(p, io, 0, 0, 3));
        assertEquals(Boolean.FALSE, p.result().get("lateral"));
    }

    // ------------------------------------------------------------------------------------------------ no pods and refusals

    @Test
    public void noPodsEndsOnTheFirstLoopWithOnePlainMessageAndNeverThrows() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        io.podCount = 0;
        DriveTests.Proc p = start(io);
        assertEquals(TestProcedure.FAULT, p.step(io.nanoTime()));
        assertEnded(io);
        Map<String, Object> r = p.result();
        assertEquals(DriveSetupTests.OctoQuadPods.NO_PODS, r.get("error"));
        assertEquals(0, num(r.get("podCount")), 0);
        assertEquals(0, list(r.get("pods")).size());
    }

    @Test
    public void anotherLocalizerIsRefusedAtTheStart() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        try {
            start(io, "localizer", Json.obj("kind", "pinpoint"));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("OctoQuad localizer"));
        }
        assertEquals("refused before any hardware is touched", 0, io.prepareCalls);
    }

    @Test
    public void theTimeCapKeepsAFinishedForwardPushAndFaultsWithoutOne() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc p = start(io, "limits", Json.obj("timeoutS", 8.0));
        assertEquals(TestProcedure.RUNNING, hold(p, io, 24, 0, 2));
        assertEquals(TestProcedure.DONE, hold(p, io, 0, 0, 10));
        Map<String, Object> r = p.result();
        assertEquals(Boolean.TRUE, r.get("forwardDone"));
        assertEquals(Boolean.FALSE, r.get("leftDone"));
        assertTrue(String.valueOf(r.get("note")), String.valueOf(r.get("note")).contains("time cap"));

        PodIO still = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc q = start(still, "limits", Json.obj("timeoutS", 5.0));
        assertEquals(TestProcedure.FAULT, hold(q, still, 0, 0, 6));
        assertTrue(String.valueOf(q.result().get("error")).contains("No push finished"));
        assertEnded(still);
    }

    @Test
    public void aStopKeepsTheForwardPush() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc p = start(io);
        assertEquals(TestProcedure.RUNNING, hold(p, io, 24, 0, 2));
        assertEquals(TestProcedure.RUNNING, hold(p, io, 0, 0, 2));
        assertEquals(TestProcedure.RUNNING, hold(p, io, 0, 12, 1));
        p.stopOutputs();
        assertEnded(io);
        Map<String, Object> r = p.result();
        assertEquals(Boolean.TRUE, r.get("stopped"));
        assertEquals(Boolean.TRUE, r.get("forwardDone"));
        assertEquals(Boolean.FALSE, r.get("leftDone"));
        assertEquals("FORWARD", map(r.get("podDirection")).get("x"));
    }

    @Test
    public void thePhaseNamesSayWhatToDo() throws Exception {
        PodIO io = new PodIO(4, new double[]{FOUR_BAR, 0}, new double[]{0, FOUR_BAR});
        DriveTests.Proc p = start(io);
        p.step(io.nanoTime());
        assertEquals("push the robot 48 in forward", p.progress().get("message"));
        hold(p, io, 24, 0, 2);
        hold(p, io, 0, 0, 2);
        assertEquals("push the robot 48 in to its left", p.progress().get("message"));
        assertTrue(p.columns().length <= 32);
        assertTrue(java.util.Arrays.asList(p.columns()).contains("pod1"));
    }
}
