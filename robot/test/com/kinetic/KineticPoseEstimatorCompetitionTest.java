package com.kinetic;

import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.util.Map;

import static com.kinetic.KineticTestSupport.store;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * KineticPoseEstimator in competition mode (C12): the math still runs (same decisions and fused pose as outside
 * competition mode), send() publishes nothing (tunables included), and a full loop with changing values allocates
 * nothing.
 */
public class KineticPoseEstimatorCompetitionTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticTestSupport.reset();
    }

    @Test
    public void mathRunsAndSendPublishesNothing() throws IOException {
        Map<String, Object> f = KineticPoseEstimatorTest.load("drift");
        KineticPoseEstimatorTest.Replay normal = KineticPoseEstimatorTest.replay(f, KineticPoseEstimator.APPLY, null);
        KineticTestSupport.reset();
        Kinetic.competitionMode(true);
        KineticPoseEstimatorTest.Replay comp = KineticPoseEstimatorTest.replay(f, KineticPoseEstimator.APPLY, null);
        assertArrayEquals(normal.decisions, comp.decisions);
        for (int i = 0; i < normal.fused.length; i++) assertArrayEquals(normal.fused[i], comp.fused[i], 0);
        comp.est.tunable(true);
        comp.est.send();
        assertNull(store().get("Field/Fused"));
        assertNull(store().get("Fused/decision"));
        assertNull(store().get("Fused/correction"));
        assertNull(store().get("Fused/counts"));
        assertNull(store().get("Fused/maxAgeMs"));
        for (Topic t : store().all()) {
            assertTrue("published in competition mode: " + t.name, !t.name.startsWith("Fused")
                    && !t.name.startsWith("Field/"));
        }
        // the corrections still work for the team's own setPose
        assertEquals(KineticPoseEstimator.ACCEPTED, comp.est.lastDecision());
        assertTrue(comp.est.count(KineticPoseEstimator.ACCEPTED) > 100);
    }

    @Test
    public void competitionLoopAllocatesNothing() {
        com.sun.management.ThreadMXBean bean = KineticPoseEstimatorTest.allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        Kinetic.competitionMode(true);
        final KineticPoseEstimator est = new KineticPoseEstimator("CompAlloc").frame("pedro").visionFrame("ftc")
                .mode(KineticPoseEstimator.APPLY).tunable(true).allowedTags(new int[]{1, 2, 3});
        est.reset(40, 40, 0);
        final int[] tags = {1, 3};
        final long[] t = {1000000000L};
        final int[] i = {0};
        Runnable loop = new Runnable() {
            @Override
            public void run() {
                t[0] += 20000000L;
                i[0]++;
                double wobble = (i[0] % 11) * 0.02;
                est.addOdometry(40 + wobble, 40 - wobble, 0.01 * wobble, t[0]);
                est.visionTags(tags, 2);
                est.addVision(-32, -32 - wobble, -Math.PI / 2, t[0] - 40000000L, 2, 50, 1);
                est.correctionX();
                est.correctedThisLoop();
                est.send();
            }
        };
        long used = KineticPoseEstimatorTest.allocated(bean, loop, 100000);
        assertTrue("100 000 competition loops allocated " + used + " bytes", used < 1024);
        assertTrue(est.count(KineticPoseEstimator.ACCEPTED) > 0);
    }
}
