package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Final array tunables (amendment W14-e, for the color tuner): a final 1-D array keeps its array object, so its field
 * meta carries {@code fixedLength} equal to its length, a write of the same length lands in place, and a write of another
 * length is refused with the existing final-array message. Non-final arrays and tables keep any length, and the OpenCV
 * rule (TunablesOpenCvTest) is unchanged.
 */
public class TunablesFinalArrayTest {
    private static final String G = "TunablesFinalArrayTest.Fx.";

    /** A color threshold written the way the simulator's Sim/Color group writes it. */
    public static final class Fx {
        public static final double[] LOWER = {0, 120, 70};
        public static final double[] ROI = {-0.5, 0.5, 0.5, -0.5};
        public static final int[] IDS = {1, 2};
        public static final double[] EMPTY = {};
        public static double[] PLAIN = {1, 2};
        public static final double[][] TABLE = {{1, 2}, {3, 4}};

        static void reset() {
            LOWER[0] = 0;
            LOWER[1] = 120;
            LOWER[2] = 70;
            ROI[0] = -0.5;
            ROI[1] = 0.5;
            ROI[2] = 0.5;
            ROI[3] = -0.5;
            IDS[0] = 1;
            IDS[1] = 2;
            PLAIN = new double[]{1, 2};
            TABLE[0][0] = 1;
            TABLE[0][1] = 2;
            TABLE[1][0] = 3;
            TABLE[1][1] = 4;
        }
    }

    private Tunables t;

    @Before
    public void setUp() {
        Fx.reset();
        t = new KineticCore().tunables();
        t.register(Fx.class);
    }

    @Test
    public void metaCarriesTheFinalArrayLength() {
        Map<String, Object> lower = t.fieldJson(G + "LOWER");
        assertEquals("double[]", lower.get("type"));
        assertEquals(3, lower.get("fixedLength"));
        assertNull(lower.get("readOnly"));
        assertEquals(4, t.fieldJson(G + "ROI").get("fixedLength"));
        assertEquals(2, t.fieldJson(G + "IDS").get("fixedLength"));
        // an empty final array, a non-final array, and a table keep any length
        assertNull(t.fieldJson(G + "EMPTY").get("fixedLength"));
        assertNull(t.fieldJson(G + "PLAIN").get("fixedLength"));
        assertNull(t.fieldJson(G + "TABLE").get("fixedLength"));
        // the type rule is still the OpenCV one: a plain array type has no fixed length of its own
        assertEquals(0, Tunables.fixedLength(double[].class));
        assertEquals(0, Tunables.fixedLength(int[].class));
        assertTrue(Json.write(t.manifestJson()).contains("\"fixedLength\":3"));
    }

    @Test
    public void aSameLengthWriteLandsInPlace() throws Exception {
        double[] before = Fx.LOWER;
        t.set(G + "LOWER", Arrays.<Object>asList(10L, 100.5, 50L));
        assertSame(before, Fx.LOWER);
        assertArrayEquals(new double[]{10, 100.5, 50}, Fx.LOWER, 0);
        assertEquals(Boolean.TRUE, t.fieldJson(G + "LOWER").get("modified"));
        assertEquals(3, t.fieldJson(G + "LOWER").get("fixedLength"));
        t.set(G + "IDS", Arrays.<Object>asList(7L, 8L));
        assertArrayEquals(new int[]{7, 8}, Fx.IDS);
        // revert writes the code values back into the same array
        t.revert(Arrays.asList(G + "LOWER"));
        assertSame(before, Fx.LOWER);
        assertArrayEquals(new double[]{0, 120, 70}, Fx.LOWER, 0);
    }

    @Test
    public void anotherLengthIsRefused() {
        try {
            t.set(G + "LOWER", Arrays.<Object>asList(1L, 2L, 3L, 4L));
            fail("a 4-value write to a final 3-value array was accepted");
        } catch (IllegalArgumentException e) {
            assertEquals(G + "LOWER is a final array of length 3; the new value has length 4 (remove 'final' to change"
                    + " its size)", e.getMessage());
        }
        try {
            t.set(G + "ROI", Arrays.<Object>asList(1L, 2L));
            fail("a 2-value write to a final 4-value array was accepted");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("is a final array of length 4"));
        }
        assertArrayEquals(new double[]{0, 120, 70}, Fx.LOWER, 0);
        assertArrayEquals(new double[]{-0.5, 0.5, 0.5, -0.5}, Fx.ROI, 0);
        // a non-final array still takes any length
        t.set(G + "PLAIN", Arrays.<Object>asList(1L, 2L, 3L));
        assertArrayEquals(new double[]{1, 2, 3}, Fx.PLAIN, 0);
    }
}
