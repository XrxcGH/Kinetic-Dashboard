// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.SimHandler;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** SimFaults: the MECHANISM-TOOLS-SPEC §5.1 flags are declared, validated, and reachable through a SimHandler. */
public class SimFaultsTest {
    @Test
    public void declaresEveryMechanismFlag() {
        String[] expected = {"reversedMotor", "reversedEncoder", "swappedMotors", "followerReversed",
                "followerReversedNoEncoder", "encoderDead", "binding", "backlash", "beltSlip", "batterySag",
                "leftInRunUsingEncoder", "frictionlessFloat", "velocityWrap", "feedJam"};
        List<SimFaults.Flag> known = SimFaults.known(SimFaults.KIND_MECHANISM);
        assertEquals(expected.length, known.size());
        for (int i = 0; i < expected.length; i++) {
            assertEquals(expected[i], known.get(i).name);
            assertEquals(SimFaults.KIND_MECHANISM, known.get(i).kind);
            assertTrue(known.get(i).description.endsWith("."));
        }
    }

    @Test
    public void flagsTurnOnAndOffWithDefaults() {
        SimFaults f = new SimFaults();
        assertFalse(f.isOn(SimFaults.BACKLASH));
        assertEquals(-1, f.value(SimFaults.BACKLASH, -1), 0);
        f.set(SimFaults.BACKLASH, true, Double.NaN);
        assertTrue(f.isOn(SimFaults.BACKLASH));
        assertEquals(5, f.value(SimFaults.BACKLASH, -1), 0);
        f.set(SimFaults.BACKLASH, true, 2);
        assertEquals(2, f.value(SimFaults.BACKLASH, -1), 0);
        f.set(SimFaults.ENCODER_DEAD, true, 3); // on/off flags ignore a value
        assertEquals(-1, f.value(SimFaults.ENCODER_DEAD, -1), 0);
        assertEquals(2, f.active().size());
        f.set(SimFaults.BACKLASH, false, Double.NaN);
        assertFalse(f.isOn(SimFaults.BACKLASH));
        f.clearAll();
        assertTrue(f.active().isEmpty());
    }

    @Test
    public void refusesUnknownFlagsAndBadValues() {
        SimFaults f = new SimFaults();
        try {
            f.set("gremlins", true, Double.NaN);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("Unknown simulator fault \"gremlins\""));
            assertTrue(e.getMessage().contains("beltSlip"));
        }
        try {
            f.set(SimFaults.BELT_SLIP, true, 1.5);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("fraction from 0 to 1"));
        }
        try {
            f.set(SimFaults.BATTERY_SAG, true, -0.1);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("zero or more (ohm)"));
        }
        assertTrue(f.active().isEmpty());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void handlerSetsFlagsAndRefusesDrag() throws Exception {
        SimFaults f = new SimFaults();
        SimHandler h = f.handler();
        assertTrue(h.faults());
        assertFalse(h.drag());
        Map<String, Object> reply = (Map<String, Object>) h.simFault(SimFaults.BINDING, true, 0.3);
        List<Object> active = (List<Object>) reply.get("active");
        assertEquals(1, active.size());
        Map<String, Object> first = (Map<String, Object>) active.get(0);
        assertEquals("binding", first.get("flag"));
        assertEquals(0.3, (Double) first.get("value"), 0);
        assertTrue(f.isOn(SimFaults.BINDING));
        try {
            h.simDrag("Lift", 10, false);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("not available"));
        }
    }
}
