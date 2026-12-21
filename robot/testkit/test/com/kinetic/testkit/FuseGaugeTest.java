package com.kinetic.testkit;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** FuseGauge: heat above the rating, cooling below it, the trip, the latch, and reset. Ratings here are made up. */
public class FuseGaugeTest {
    @Test
    public void underTheRatingItNeverHeats() {
        FuseGauge g = new FuseGauge(10, 50);
        for (int i = 0; i < 100000; i++) assertFalse(g.add(9.9, 0.001));
        assertEquals(0, g.heat(), 0);
        assertEquals(9.9, g.peakA(), 0);
    }

    @Test
    public void tripsWhenTheHeatAboveTheRatingAddsUp() {
        FuseGauge g = new FuseGauge(10, 50); // 20 A heats at 400 - 100 = 300 A²/s, so it trips after 1/6 s
        int steps = 0;
        while (!g.add(-20, 0.001)) steps++; // the sign is ignored
        assertEquals(166, steps);
        assertTrue(g.tripped());
        assertEquals(1, g.fraction(), 0);
        assertTrue("stays tripped at no current", g.add(0, 1));
        g.reset();
        assertFalse(g.tripped());
        assertEquals(0, g.heat(), 0);
        assertEquals(0, g.peakA(), 0);
    }

    @Test
    public void coolsBelowTheRating() {
        FuseGauge g = new FuseGauge(10, 50);
        g.add(20, 0.1); // 30 A²·s
        assertEquals(30, g.heat(), 1e-9);
        assertEquals(0.6, g.fraction(), 1e-12);
        g.add(0, 0.2); // cools by 100 A²/s
        assertEquals(10, g.heat(), 1e-9);
        g.add(0, 1);
        assertEquals(0, g.heat(), 0);
        g.add(Double.NaN, 1);
        assertFalse(g.tripped());
    }

    @Test
    public void refusesRatingsThatAreNotPositive() {
        try {
            new FuseGauge(0, 10);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("rated current"));
        }
        try {
            new FuseGauge(5, Double.NaN);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("trip heat"));
        }
    }
}
