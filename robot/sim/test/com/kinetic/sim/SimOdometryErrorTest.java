// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.physics.OdometryErrorModel;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * --odometry-error in the simulator: off (the default) makes no model, so "Field/Robot" is the true pose bit for
 * bit; with a preset, "Field/Robot" is the modeled estimate (position and heading) while "Field/Truth" stays the truth,
 * the robot itself moves exactly as it does without the model, and every other generator draws the same sequence; the
 * model follows --seed. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class SimOdometryErrorTest {
    private static final int TICKS = 1500;

    static KineticSim demo(OdometryErrorModel.Preset preset, long seed) {
        KineticSim s = SimFusionTest.demo(false);
        s.applySeed(seed);
        s.odometry.useError(preset);
        return s;
    }

    private static double[] pose(String topic) {
        Topic t = KineticCore.get().topics().get(topic);
        assertNotNull(topic, t);
        return ((double[]) t.value()).clone();
    }

    @Test
    public void offIsTheDefaultAndPublishesTheTruth() throws Exception {
        SimFusionTest.setAlliance("RED");
        SimFusionTest.setDrift(0);
        KineticSim s = SimFusionTest.demo(false);
        assertNull("off by default", s.odometry.error);
        s.odometry.useError(OdometryErrorModel.OFF);
        assertNull("off makes no model", s.odometry.error);
        for (int k = 0; k < 300; k++) {
            SimFusionTest.place(s, k);
            SimFusionTest.pinClock(s, k);
            s.step(k);
            double[] robot = pose("Field/Robot"), truth = pose("Field/Truth");
            assertEquals(truth[0], robot[0], 0);
            assertEquals(truth[1], robot[1], 0);
            assertEquals(truth[2], robot[2], 0);
        }
    }

    @Test
    public void aPresetMakesFieldRobotTheModeledEstimate() throws Exception {
        SimFusionTest.setAlliance("RED");
        SimFusionTest.setDrift(0);
        long seed = SimOptions.defaultSeed(SimOptions.PROFILE_DEMO);
        KineticSim with = demo(OdometryErrorModel.ROUGH, seed), without = demo(OdometryErrorModel.OFF, seed);
        assertNotNull(with.odometry.error);
        double early = 0, late = 0, headingGap = 0;
        for (int k = 0; k < TICKS; k++) {
            SimFusionTest.place(with, k);
            SimFusionTest.place(without, k);
            SimFusionTest.pinClock(with, k);
            with.step(k);
            double[] robot = pose("Field/Robot"), truth = pose("Field/Truth");
            OdometryErrorModel m = with.odometry.error;
            assertEquals(m.x(), robot[0], 1e-9);
            assertEquals(m.y(), robot[1], 1e-9);
            double err = Math.hypot(robot[0] - truth[0], robot[1] - truth[1]);
            if (k < 100) early = Math.max(early, err);
            if (k >= TICKS - 100) late = Math.max(late, err);
            headingGap = Math.max(headingGap, Math.abs(SimMath.wrap(robot[2] - truth[2])));
            SimFusionTest.pinClock(without, k);
            without.step(k);
            double[] truthWithout = pose("Field/Truth");
            // the same robot: the model changes only what the odometry reports
            assertEquals(without.poseX, with.poseX, 0);
            assertEquals(without.poseY, with.poseY, 0);
            assertEquals(without.heading, with.heading, 0);
            assertTrue("tick " + k, java.util.Arrays.equals(truth, truthWithout));
        }
        assertTrue("the error grows with driving: early " + early + ", late " + late, late > early && late > 0.5);
        assertTrue("the heading is modeled too: " + headingGap, headingGap > 0);
        // the model has its own generator: the others drew the same sequences
        assertEquals(without.rnd.nextLong(), with.rnd.nextLong());
        assertEquals(without.visionRnd.nextLong(), with.visionRnd.nextLong());
        assertEquals(without.simCameraRnd.nextLong(), with.simCameraRnd.nextLong());
        assertEquals(without.diagRnd.nextLong(), with.diagRnd.nextLong());
    }

    @Test
    public void theModelFollowsTheSeed() {
        KineticSim a = new KineticSim(), b = new KineticSim(), c = new KineticSim();
        a.applySeed(7);
        b.applySeed(7);
        c.applySeed(8);
        a.odometry.useError(OdometryErrorModel.TYPICAL);
        b.odometry.useError(OdometryErrorModel.TYPICAL);
        c.odometry.useError(OdometryErrorModel.TYPICAL);
        assertEquals(KineticSim.odometryErrorSeed(7), a.odometryErrorSeed);
        assertEquals(a.odometry.error.summary(), b.odometry.error.summary());
        assertTrue(a.odometry.error.forwardPodScale() != c.odometry.error.forwardPodScale());
    }
}
