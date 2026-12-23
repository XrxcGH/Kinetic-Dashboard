// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.KineticPoseEstimator;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Test;

import java.lang.reflect.Field;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's pose estimator ({@link SimFusion}): with odometry drift the fused pose tracks
 * the true pose ("Field/Truth") better than the drifted odometry ("Field/Robot"); without drift it stays near the
 * odometry; and in SHADOW nothing is applied (the sim robot and its odometry are exactly what they are without the
 * estimator). Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class SimFusionTest {
    /** 30 s of loops: long enough for 60 in/min of drift to grow well past the vision noise. */
    private static final int TICKS = 1500;

    /** A demo robot with the simulated camera (as KineticSim.run sets it up), optionally with the estimator. */
    static KineticSim demo(boolean fusion) {
        KineticSim s = new KineticSim();
        s.applySeed(SimOptions.defaultSeed(SimOptions.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.setUpRoleTopics();
        s.vision.setUpSimCamera();
        if (fusion) s.odometry.setUpFusion();
        return s;
    }

    /**
     * A scripted drive in front of the RED tag cell: the robot sweeps the field while the camera (which looks backward)
     * keeps the tags near the middle of its view, turning gently (well under the estimator's spin gate).
     */
    static void place(KineticSim s, int k) {
        double x = 30 + 70 * (0.5 + 0.5 * Math.sin(k * 0.011)), y = 15 + 90 * (0.5 + 0.5 * Math.sin(k * 0.007 + 1));
        s.poseX = x;
        s.poseY = y;
        s.heading = SimMath.wrap(Math.atan2(KineticSim.RED_TAG_Y - y, KineticSim.RED_TAG_X - x) + Math.PI
                + 0.3 * Math.sin(k * 0.03));
    }

    static void pinClock(KineticSim s, int tick) throws Exception {
        Field f = KineticSim.class.getDeclaredField("startMs");
        f.setAccessible(true);
        f.setLong(s, System.currentTimeMillis() - Math.round(tick * KineticSim.DT_MS));
    }

    static void setDrift(double inPerMin) {
        TopicStore store = KineticCore.get().topics();
        SimOdometry.drift(); // registers the number when missing
        store.setValue(store.get(SimOdometry.DRIFT), inPerMin, KineticCore.now());
    }

    static void setAlliance(String alliance) {
        TopicStore store = KineticCore.get().topics();
        SimRoute.alliance();
        store.setValue(store.get("Auto/Alliance"), alliance, KineticCore.now());
    }

    private static double[] pose(String topic) {
        Topic t = KineticCore.get().topics().get(topic);
        assertNotNull(topic, t);
        return (double[]) t.value();
    }

    /** {mean fused error, mean odometry error, max fused-to-odometry gap} over the second half of the drive. */
    private static double[] drive(KineticSim s) throws Exception {
        double fusedErr = 0, odoErr = 0, gap = 0;
        int n = 0;
        for (int k = 0; k < TICKS; k++) {
            place(s, k);
            pinClock(s, k);
            s.step(k);
            if (k < TICKS / 2) continue;
            double[] truth = pose("Field/Truth"), odo = pose("Field/Robot"), fused = pose("Field/Fused");
            fusedErr += Math.hypot(fused[0] - truth[0], fused[1] - truth[1]);
            odoErr += Math.hypot(odo[0] - truth[0], odo[1] - truth[1]);
            gap = Math.max(gap, Math.hypot(fused[0] - odo[0], fused[1] - odo[1]));
            n++;
        }
        return new double[]{fusedErr / n, odoErr / n, gap};
    }

    @Test
    public void withDriftTheFusedPoseTracksTheTruthBetterThanTheOdometry() throws Exception {
        setAlliance("RED");
        setDrift(60);
        KineticSim s = demo(true);
        try {
            double[] e = drive(s);
            assertTrue("odometry drifted: " + e[1], e[1] > 5);
            assertTrue("fused " + e[0] + " vs odometry " + e[1], e[0] < e[1] / 2);
            assertTrue("fused error " + e[0], e[0] < 4);
            KineticPoseEstimator est = s.odometry.fusion.estimator;
            assertTrue("accepted frames", est.count(KineticPoseEstimator.ACCEPTED) > 100);
            assertFalse("SHADOW applies nothing", s.odometry.fusion.applied());
        } finally {
            setDrift(0);
        }
        // the estimator's own topics, with their roles
        TopicStore store = KineticCore.get().topics();
        Topic fused = store.get("Field/Fused");
        assertEquals("pose", fused.kind());
        assertEquals("fusedPose", fused.meta().get("role"));
        assertEquals("pedro", fused.meta().get("frame"));
        assertEquals("visionDecision", store.get("Fused/decision").meta().get("role"));
        assertNotNull(store.get("Fused/correction"));
        double[] counts = (double[]) store.get("Fused/counts").value();
        assertEquals(14, counts.length);
        assertTrue(counts[KineticPoseEstimator.ACCEPTED] > 100);
    }

    @Test
    public void withoutDriftTheFusedPoseStaysNearTheOdometry() throws Exception {
        setAlliance("RED");
        setDrift(0);
        KineticSim s = demo(true);
        double[] e = drive(s);
        assertEquals("no drift: the odometry is the truth", 0, e[1], 0);
        assertTrue("fused error " + e[0], e[0] < 1.5);
        assertTrue("fused to odometry " + e[2], e[2] < 5);
        assertTrue(s.odometry.fusion.estimator.count(KineticPoseEstimator.ACCEPTED) > 100);
    }

    @Test
    public void shadowAppliesNothingToTheSimRobot() throws Exception {
        setAlliance("RED");
        setDrift(60);
        KineticSim with = demo(true), without = demo(false);
        boolean wouldCorrect = false;
        try {
            for (int k = 0; k < 600; k++) {
                place(with, k);
                place(without, k);
                pinClock(with, k);
                with.step(k);
                double[] robotWith = pose("Field/Robot").clone(), truthWith = pose("Field/Truth").clone();
                double[] corr = pose("Fused/correction");
                if (corr[0] != 0 || corr[1] != 0) wouldCorrect = true;
                KineticPoseEstimator est = with.odometry.fusion.estimator;
                assertFalse(est.correctedThisLoop());
                assertEquals(0, est.correctionX(), 0);
                assertEquals(0, est.correctionY(), 0);
                assertEquals(0, est.correctionHeading(), 0);
                pinClock(without, k);
                without.step(k);
                // the same robot, the same drift, the same published odometry and truth, bit for bit
                assertTrue("tick " + k, java.util.Arrays.equals(robotWith, pose("Field/Robot")));
                assertTrue("tick " + k, java.util.Arrays.equals(truthWith, pose("Field/Truth")));
                assertEquals(without.poseX, with.poseX, 0);
                assertEquals(without.odometry.driftX, with.odometry.driftX, 0);
                assertEquals(without.odometry.driftY, with.odometry.driftY, 0);
            }
        } finally {
            setDrift(0);
        }
        assertTrue("the would-be correction is published", wouldCorrect);
        assertFalse(with.odometry.fusion.applied());
        // the estimator draws nothing: the generators drew the same sequences
        assertEquals(without.rnd.nextLong(), with.rnd.nextLong());
        assertEquals(without.visionRnd.nextLong(), with.visionRnd.nextLong());
        assertEquals(without.simCameraRnd.nextLong(), with.simCameraRnd.nextLong());
    }

    @Test
    public void theEstimatorConvertsWithTheSimsFieldSize() {
        // a vision pose published in the FTC frame lands on the Pedro pose it came from (field 141.348 in, not 144)
        KineticPoseEstimator est = new KineticPoseEstimator("SimFusionFrameCheck").frame("pedro").visionFrame("ftc");
        SimFusion.fieldBounds(est, KineticSim.FIELD);
        double px = 100, py = 40, ph = 0.3;
        est.addOdometry(px + 3, py - 2, ph, 1000000000L);
        double[] ftc = new double[2];
        com.kinetic.auto.KineticFrames.fromPedroInto(com.kinetic.auto.KineticFrames.FTC, KineticSim.FIELD, px, py, ftc,
                0);
        est.visionStdDevs(0, 0, 0); // full trust: the fused pose becomes the vision pose
        int d = est.addVision(ftc[0], ftc[1], SimMath.wrap(ph + Math.PI / 2), 1000000000L, 2, 40, 1);
        assertEquals(KineticPoseEstimator.ACCEPTED, d);
        assertEquals(px, est.x(), 1e-6);
        assertEquals(py, est.y(), 1e-6);
        assertEquals(ph, est.heading(), 1e-6);
    }
}
