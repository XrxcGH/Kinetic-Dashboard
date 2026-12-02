package com.kinetic.core;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The gamepad snapshot layout against the fixture the app's decoder test also reads (app/tests/fixtures). */
public class GamepadSnapshotTest {
    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    private static double num(Object o) {
        return ((Number) o).doubleValue();
    }

    private static double[] values(Map<String, Object> sample) {
        List<Object> l = list(sample.get("values"));
        double[] d = new double[l.size()];
        for (int i = 0; i < d.length; i++) d[i] = num(l.get(i));
        return d;
    }

    @Test
    public void constantsMatchTheFixture() throws Exception {
        Map<String, Object> fx = GamepadTestSupport.fixtureJson("gamepad-snapshot.json");
        assertEquals(GamepadSnapshot.VERSION, num(fx.get("version")), 0);
        assertEquals(GamepadSnapshot.LENGTH, num(fx.get("length")), 0);
        assertEquals(list(fx.get("bits")), GamepadSnapshot.BITS);
        Map<String, Object> flags = map(fx.get("flags"));
        assertEquals(GamepadSnapshot.FLAG_ASSIGNED, num(flags.get("assigned")), 0);
        assertEquals(GamepadSnapshot.FLAG_INJECTED, num(flags.get("injected")), 0);
        assertEquals(GamepadSnapshot.FLAG_SYNTHETIC, num(flags.get("synthetic")), 0);
        assertEquals(GamepadSnapshot.FLAG_NO_OPMODE, num(flags.get("noOpMode")), 0);
        for (String f : flags.keySet()) assertEquals(f, (int) num(flags.get(f)), GamepadSnapshot.flagOf(f));
        // the named bit constants follow BITS
        int[] named = {GamepadSnapshot.BIT_A, GamepadSnapshot.BIT_B, GamepadSnapshot.BIT_X, GamepadSnapshot.BIT_Y,
                GamepadSnapshot.BIT_DPAD_UP, GamepadSnapshot.BIT_DPAD_DOWN, GamepadSnapshot.BIT_DPAD_LEFT,
                GamepadSnapshot.BIT_DPAD_RIGHT, GamepadSnapshot.BIT_LEFT_BUMPER, GamepadSnapshot.BIT_RIGHT_BUMPER,
                GamepadSnapshot.BIT_BACK, GamepadSnapshot.BIT_START, GamepadSnapshot.BIT_GUIDE,
                GamepadSnapshot.BIT_LEFT_STICK_BUTTON, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON,
                GamepadSnapshot.BIT_TOUCHPAD, GamepadSnapshot.BIT_TOUCHPAD_FINGER_1,
                GamepadSnapshot.BIT_TOUCHPAD_FINGER_2};
        assertEquals(GamepadSnapshot.BITS.size(), named.length);
        for (int i = 0; i < named.length; i++) {
            assertEquals(GamepadSnapshot.BITS.get(i), 1 << i, named[i]);
            assertEquals(GamepadSnapshot.BITS.get(i), named[i], GamepadSnapshot.bitOf(GamepadSnapshot.BITS.get(i)));
        }
        assertEquals(0, GamepadSnapshot.bitOf("paddle"));
    }

    @Test
    public void packMatchesEverySample() throws Exception {
        Map<String, Object> fx = GamepadTestSupport.fixtureJson("gamepad-snapshot.json");
        List<Object> samples = list(fx.get("samples"));
        assertTrue(samples.size() >= 20);
        int allBits = 0, allFlags = 0;
        for (Object o : samples) {
            Map<String, Object> s = map(o);
            String name = (String) s.get("name");
            Map<String, Object> e = map(s.get("expect"));
            assertEquals(name, "ok", e.get("status"));
            Map<String, Object> st = map(e.get("sticks"));
            Map<String, Object> tr = map(e.get("triggers"));
            int bits = 0;
            for (Object b : list(e.get("buttons"))) {
                int bit = GamepadSnapshot.bitOf((String) b);
                assertTrue(name + ": " + b, bit != 0);
                bits |= bit;
            }
            int flags = 0;
            Map<String, Object> fl = map(e.get("flags"));
            for (String k : fl.keySet()) if (Boolean.TRUE.equals(fl.get(k))) flags |= GamepadSnapshot.flagOf(k);
            Map<String, Object> touch = map(e.get("touch"));
            double[] f1 = touch.containsKey("f1") ? pair(touch.get("f1")) : new double[2];
            double[] f2 = touch.containsKey("f2") ? pair(touch.get("f2")) : new double[2];

            double[] out = GamepadSnapshot.create();
            GamepadSnapshot.pack(out, num(st.get("lx")), num(st.get("ly")), num(st.get("rx")), num(st.get("ry")),
                    num(tr.get("lt")), num(tr.get("rt")), bits, f1[0], f1[1], f2[0], f2[1], flags);
            double[] want = values(s);
            assertArrayEquals(name, want, out, 0);
            assertTrue(name, GamepadSnapshot.isValid(out));
            assertEquals(name, bits, GamepadSnapshot.buttons(want));
            assertEquals(name, flags, GamepadSnapshot.flags(want));
            allBits |= bits;
            allFlags |= flags;
        }
        assertEquals("every bit is covered", (1 << GamepadSnapshot.BITS.size()) - 1, allBits);
        assertEquals("every flag is covered", 15, allFlags);
    }

    private static double[] pair(Object o) {
        List<Object> l = list(o);
        return new double[]{num(l.get(0)), num(l.get(1))};
    }

    @Test
    public void invalidSamplesAreNotVersionOne() throws Exception {
        Map<String, Object> fx = GamepadTestSupport.fixtureJson("gamepad-snapshot.json");
        List<Object> invalid = list(fx.get("invalid"));
        assertTrue(invalid.size() >= 2);
        for (Object o : invalid) {
            Map<String, Object> s = map(o);
            assertEquals("unsupported", map(s.get("expect")).get("status"));
            assertFalse((String) s.get("name"), GamepadSnapshot.isValid(values(s)));
        }
        assertFalse(GamepadSnapshot.isValid(null));
    }

    @Test
    public void roundsAndClearsValues() {
        double[] out = GamepadSnapshot.create();
        GamepadSnapshot.pack(out, 0.12345, -0.45678, Double.NaN, -0.0, 1.00049, Double.POSITIVE_INFINITY, 0, 0, 0, 0,
                0, GamepadSnapshot.FLAG_ASSIGNED);
        assertArrayEquals(new double[]{1, 0.123, -0.457, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1}, out, 0);
        assertEquals(0L, Double.doubleToLongBits(out[GamepadSnapshot.RIGHT_STICK_Y])); // no -0
        GamepadSnapshot.setFlag(out, GamepadSnapshot.FLAG_INJECTED, true);
        assertEquals(3, GamepadSnapshot.flags(out));
        GamepadSnapshot.setFlag(out, GamepadSnapshot.FLAG_ASSIGNED, false);
        assertEquals(2, GamepadSnapshot.flags(out));
        GamepadSnapshot.clear(out);
        assertArrayEquals(GamepadSnapshot.create(), out, 0);
        assertEquals("Kinetic/Gamepad1", GamepadSnapshot.topic(1));
        assertEquals("Kinetic/Gamepad2/Type", GamepadSnapshot.typeTopic(2));
    }
}
