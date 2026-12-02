package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.Test;

import java.util.Map;
import java.util.Random;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's vision pose ("Field/Limelight": truth plus noise, not a PnP solve). Not picked up by
 * robot/test/run-tests.ps1 (it does not compile the sim); compile it with the library, robot/sim/src, and JUnit 4, then
 * run org.junit.runner.JUnitCore com.kinetic.sim.VisionPoseTest.
 */
public class VisionPoseTest {
    private static final int N = 20000;

    /** {mean x error, mean y error, std x, std y, std h (rad), dropout fraction} for the truth (50, 50, 0), bearing 0. */
    private static double[] stats(double dist, int tags) {
        Random r = new Random(7);
        double[] out = new double[3];
        double sx = 0, sy = 0, sxx = 0, syy = 0, shh = 0;
        int n = 0, dropped = 0;
        for (int i = 0; i < N; i++) {
            if (!KineticSim.visionPose(50, 50, 0, dist, 0, tags, r, out)) {
                dropped++;
                continue;
            }
            double ex = out[0] - 50, ey = out[1] - 50, eh = out[2];
            sx += ex;
            sy += ey;
            sxx += ex * ex;
            syy += ey * ey;
            shh += eh * eh;
            n++;
        }
        return new double[]{sx / n, sy / n, Math.sqrt(sxx / n), Math.sqrt(syy / n), Math.sqrt(shh / n),
                dropped / (double) N};
    }

    @Test
    public void noiseIsUnbiasedAndGrowsWithDistance() {
        double[] near = stats(60, 1);
        double[] far = stats(120, 1);
        assertEquals(0, near[0], 0.05);
        assertEquals(0, near[1], 0.05);
        // bearing 0: range error along x, bearing error along y
        assertEquals(KineticSim.VISION_RANGE_SIGMA * 60, near[2], 0.05);
        assertEquals(Math.toRadians(KineticSim.VISION_BEARING_SIGMA_DEG) * 60, near[3], 0.05);
        assertEquals(Math.toRadians(KineticSim.VISION_HEADING_SIGMA_DEG + 0.6), near[4], 0.002);
        // VISION §10: the range error grows with the square of the distance, the bearing error in proportion
        assertEquals(4 * near[2], far[2], 0.15);
        assertEquals(2 * near[3], far[3], 0.1);
        assertTrue(far[4] > near[4]);
    }

    @Test
    public void moreTagsLessNoise() {
        double[] one = stats(80, 1);
        double[] four = stats(80, 4);
        assertEquals(one[2] / 2, four[2], 0.05);
        assertEquals(one[3] / 2, four[3], 0.05);
    }

    @Test
    public void framesDropMoreAtLongRange() {
        assertEquals(KineticSim.VISION_DROPOUT, stats(40, 2)[5], 0.005);
        assertEquals(KineticSim.VISION_DROPOUT + 0.08, stats(140, 2)[5], 0.01);
    }

    @Test
    public void errorFollowsTheLineOfSight() {
        // bearing 90 deg: the range error moves along y, the bearing error along x
        Random r = new Random(3);
        double[] out = new double[3];
        double sxx = 0, syy = 0;
        int n = 0;
        for (int i = 0; i < N; i++) {
            if (!KineticSim.visionPose(0, 0, 0, 100, Math.PI / 2, 1, r, out)) continue;
            sxx += out[0] * out[0];
            syy += out[1] * out[1];
            n++;
        }
        assertEquals(KineticSim.VISION_RANGE_SIGMA * 100 / 60 * 100, Math.sqrt(syy / n), 0.06);
        assertEquals(Math.toRadians(KineticSim.VISION_BEARING_SIGMA_DEG) * 100, Math.sqrt(sxx / n), 0.06);
    }

    @Test
    public void drawsFourValuesPerCallFromItsOwnGenerator() {
        // a dropped frame draws as many values as a kept one, so the sequence never depends on what was published
        Random a = new Random(11);
        Random b = new Random(11);
        double[] out = new double[3];
        for (int i = 0; i < 500; i++) {
            KineticSim.visionPose(10, 20, 1, 30 + i % 120, 0.3, 1 + i % 4, a, out);
            b.nextDouble();
            b.nextGaussian();
            b.nextGaussian();
            b.nextGaussian();
            assertEquals(b.nextLong(), a.nextLong());
        }
    }

    @Test
    public void publishesFieldLimelightInTheFtcFrame() {
        KineticSim sim = new KineticSim();
        long rndFirst = new Random(KineticSim.SIM_SEED).nextLong();
        assertEquals("the existing generator keeps its seed", rndFirst, sim.rnd.nextLong());
        sim.setUpRoleTopics();
        sim.poseX = 100;
        sim.poseY = 40;
        sim.heading = 0;
        // average many frames: the mean converges on the truth in the FTC frame
        double sx = 0, sy = 0, sh = 0;
        int n = 0;
        for (int i = 0; i < 4000; i++) {
            sim.sendVisionPose(50, 0, 4);
            sim.limelight.send();
            Topic t = KineticCore.get().topics().get("Field/Limelight");
            if (t == null) continue; // the first frames dropped out
            double[] v = (double[]) t.value();
            assertEquals(3, v.length);
            sx += v[0];
            sy += v[1];
            sh += v[2];
            n++;
        }
        // Pedro (100, 40) -> FTC (S/2 - 40, 100 - S/2); Pedro heading 0 -> FTC 90 deg
        assertEquals(KineticSim.FIELD / 2 - 40, sx / n, 0.1);
        assertEquals(100 - KineticSim.FIELD / 2, sy / n, 0.1);
        assertEquals(Math.PI / 2, sh / n, 0.01);
        Topic t = KineticCore.get().topics().get("Field/Limelight");
        assertNotNull(t);
        assertTrue(n > 3900);
        assertEquals("pose", t.kind());
        assertFalse(t.writable());
        Map<String, Object> meta = t.meta();
        assertEquals("ftc", meta.get("frame"));
        assertEquals("visionPose", meta.get("role"));
        assertEquals("Limelight", meta.get("group"));
    }
}
