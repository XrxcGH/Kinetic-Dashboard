// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

/**
 * The Road Runner demo part publishes, through the real adapter, a target that matches the oval it follows (the
 * error round-trips through Road Runner's robot-frame convention) and a pose that trails it.
 */
public class DemoRoadRunnerTest {
    private static double[] arr(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return (double[]) t.value();
    }

    @Test
    public void targetFollowsTheOvalAndPoseTrailsIt() {
        DemoRoadRunner.start();
        double[] want = new double[3];
        for (double t = 0; t < 20; t += 1.3) {
            DemoRoadRunner.loop(t);
            DemoRoadRunner.oval(t, want);
            double[] target = arr("Field/RoadRunner/Target");
            // the packet holds text with full double precision, so the composition is exact to rounding
            assertEquals(want[0], target[0], 1e-6);
            assertEquals(want[1], target[1], 1e-6);
            assertEquals(0, Math.atan2(Math.sin(want[2] - target[2]), Math.cos(want[2] - target[2])), 1e-6);
            double[] pose = arr("Field/RoadRunner/Pose");
            double gap = Math.hypot(target[0] - pose[0], target[1] - pose[1]);
            double[] err = arr("RoadRunner/Error");
            assertEquals(gap, Math.hypot(err[0], err[1]), 1e-6);
        }
    }
}
