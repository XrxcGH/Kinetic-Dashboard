// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.Tunables;

import org.junit.After;
import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

/**
 * The interop demo's nested-tunables part (INTEROP-SPEC §4.5, item 10 S6): {@link DemoParams#PARAMS} shows as nested
 * groups, the lift's {@code kG} comes from {@code Kinetic.tunableField}, and a tuned gain changes the published
 * feedforward.
 */
public class DemoParamsTest {
    @After
    public void tearDown() {
        DemoParams.PARAMS = new DemoParams.Params();
    }

    private static double value(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return ((Number) t.value()).doubleValue();
    }

    @Test
    public void paramsShowAsNestedGroupsAndTuningChangesTheFeedforward() {
        DemoParams.start();
        Tunables t = KineticCore.get().tunables();
        for (String id : new String[]{"DemoParams.PARAMS.trackWidth", "DemoParams.PARAMS.maxWheelVel",
                "DemoParams.PARAMS.feedforward.kS", "DemoParams.PARAMS.feedforward.kV",
                "DemoParams.PARAMS.follower.headingGain", "DemoParams.Lift.kG"}) {
            Map<String, Object> f = t.fieldJson(id);
            assertNotNull(id, f);
            assertEquals(id, "kinetic", f.get("source"));
        }
        assertEquals("DemoParams.PARAMS.feedforward", t.fieldJson("DemoParams.PARAMS.feedforward.kV").get("group"));
        DemoParams.start(); // a second start registers nothing twice
        int n = t.size();
        DemoParams.start();
        assertEquals(n, t.size());

        double tS = DemoParams.PERIOD_S / 4; // peak speed, zero acceleration
        DemoParams.loop(tS);
        assertEquals(50, value(DemoParams.SPEED), 1e-9);
        assertEquals(0.8 + 0.12 * 50, value(DemoParams.FEEDFORWARD), 1e-9);
        assertEquals(0.15, value(DemoParams.LIFT_HOLD), 1e-9);
        t.set("DemoParams.PARAMS.feedforward.kV", 0.1);
        t.set("DemoParams.PARAMS.maxWheelVel", 40.0);
        t.set("DemoParams.Lift.kG", 0.2);
        DemoParams.loop(tS);
        assertEquals(40, value(DemoParams.SPEED), 1e-9);
        assertEquals(0.8 + 0.1 * 40, value(DemoParams.FEEDFORWARD), 1e-9);
        assertEquals(0.2, value(DemoParams.LIFT_HOLD), 1e-9);
        t.set("DemoParams.Lift.kG", 0.15);
    }
}
