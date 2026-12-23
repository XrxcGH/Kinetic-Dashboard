// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.KineticRoles;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.Test;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The FTCLib demo part publishes its flywheel and lift through the real {@code KineticFtcLib}, the flywheel reaches its
 * speed and the lift its height with the starting gains, and a gain edited in the app reaches the demo's own objects on
 * the next step.
 */
public class DemoFtcLibTest {
    private static Topic topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return t;
    }

    private static double num(String name) {
        return ((Number) topic(name).value()).doubleValue();
    }

    private static Object meta(String name, String key) {
        Map<String, Object> m = topic(name).meta();
        return m == null ? null : m.get(key);
    }

    /** The app's "set" command, as the WebSocket server runs it. */
    private static void appSet(String name, double v) throws Exception {
        Field f = KineticCore.class.getDeclaredField("commands");
        f.setAccessible(true);
        Object commands = f.get(KineticCore.get());
        Method m = commands.getClass().getDeclaredMethod("handleSet", Map.class);
        m.setAccessible(true);
        try {
            m.invoke(commands, Json.obj("t", "set", "name", name, "value", v));
        } catch (InvocationTargetException e) {
            throw new AssertionError("set " + name + ": " + e.getCause());
        }
    }

    @Test
    public void flywheelAndLiftPublishAndSettleWithTheirGainsLive() throws Exception {
        DemoFtcLib.start();
        double t = 0;
        for (; t < 4.5; t += 0.02) DemoFtcLib.loop(t); // the low speed and the low height

        String fly = DemoFtcLib.FLYWHEEL, lift = DemoFtcLib.LIFT;
        double want = DemoFtcLib.LOW * DemoFtcLib.MAX_TICKS_PER_S;
        assertEquals(want, num(fly + "/Setpoint"), 1e-9);
        assertEquals("ticks/s", meta(fly + "/Setpoint", "units"));
        assertEquals(want, num(fly + "/velocity"), want * 0.05);
        assertTrue(num(fly + "/power") > 0);
        for (String g : new String[]{"kP", "kI", "kD", "kS", "kV", "kA"}) {
            assertEquals(KineticRoles.GAIN, meta(fly + "/" + g, "role"));
            assertEquals(g, meta(fly + "/" + g, KineticRoles.META_GAIN));
            assertTrue(topic(fly + "/" + g).writable());
        }
        assertEquals(0.00032, num(fly + "/kV"), 1e-12);
        assertEquals(0.01, num(fly + "/Position/kP"), 1e-12);

        assertEquals(DemoFtcLib.LIFT_LOW, num(lift + "/Setpoint"), 1e-9);
        assertEquals(DemoFtcLib.LIFT_LOW, num(lift + "/Measured"), 40); // kP alone leaves a small sag
        assertEquals(KineticRoles.MEASURED, meta(lift + "/Measured", "role"));
        for (String g : new String[]{"kP", "kI", "kD", "kF"}) {
            assertEquals(KineticRoles.GAIN, meta(lift + "/" + g, "role"));
            assertEquals(lift, meta(lift + "/" + g, "group"));
        }

        // gains edited in the app reach the demo's objects at the next step
        appSet(fly + "/kV", 0.00034);
        appSet(lift + "/kP", 0.006);
        DemoFtcLib.loop(t);
        assertEquals(0.00034, DemoFtcLib.flywheel().getFeedforwardCoefficients()[1], 1e-12);
        assertEquals(0.006, DemoFtcLib.lift().getP(), 1e-12);

        // the high speed and height after the switch
        for (t += 0.02; t < 9.5; t += 0.02) DemoFtcLib.loop(t);
        double high = DemoFtcLib.HIGH * DemoFtcLib.MAX_TICKS_PER_S;
        assertEquals(high, num(fly + "/Setpoint"), 1e-9);
        assertEquals(high, num(fly + "/velocity"), high * 0.05);
        assertEquals(DemoFtcLib.LIFT_HIGH, num(lift + "/Measured"), 30);
        assertEquals(Boolean.TRUE, topic(lift + "/AtTarget").value());
    }
}
