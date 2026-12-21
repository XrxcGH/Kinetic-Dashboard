package com.kinetic.testkit;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** DutyClamp: off changes nothing (bit for bit), the cap, the ramp, and plain refusals of bad limits. */
public class DutyClampTest {
    @Test
    public void offReturnsEveryDutyUnchanged() {
        DutyClamp c = DutyClamp.off();
        assertTrue(c.isOff());
        assertTrue(new DutyClamp().isOff());
        double[] in = {0, 0.3, -0.7, 1, -1, 1.5, -2, 1e-300, Double.NaN};
        for (double d : in) {
            double out = c.apply(d, 0.001);
            assertEquals(Double.doubleToRawLongBits(d), Double.doubleToRawLongBits(out));
        }
    }

    @Test
    public void capsTheDutyBothWays() {
        DutyClamp c = new DutyClamp().maxDuty(0.6);
        assertFalse(c.isOff());
        assertEquals(0.6, c.apply(0.9, 0.001), 0);
        assertEquals(-0.6, c.apply(-1, 0.001), 0);
        assertEquals(0.25, c.apply(0.25, 0.001), 0);
        assertEquals(0, c.apply(Double.NaN, 0.001), 0);
    }

    @Test
    public void rampsAtTheSlewRate() {
        DutyClamp c = new DutyClamp().slewPerSecond(2); // full power in half a second
        assertEquals(0, c.apply(1, 0), 0);
        assertEquals(0.002, c.apply(1, 0.001), 1e-15);
        double d = 0;
        for (int i = 0; i < 249; i++) d = c.apply(1, 0.001);
        assertEquals(0.5, d, 1e-12);
        for (int i = 0; i < 300; i++) d = c.apply(1, 0.001);
        assertEquals(1, d, 0);
        assertEquals(1 - 0.02, c.apply(-1, 0.01), 1e-12);
        c.reset();
        assertEquals(0, c.last(), 0);
    }

    @Test
    public void refusesLimitsOutsideTheirRange() {
        try {
            new DutyClamp().maxDuty(0);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("largest duty"));
        }
        try {
            new DutyClamp().maxDuty(1.2);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().endsWith("."));
        }
        try {
            new DutyClamp().slewPerSecond(-1);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("per second"));
        }
    }
}
