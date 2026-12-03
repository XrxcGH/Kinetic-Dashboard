package com.kinetic.core;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** LoopTimer: statistics on known periods, source priority and hand-back, reset, dropped pauses, and no allocation. */
public class LoopTimerTest {
    private static final long MS = 1000000L;
    private static final int TEL = LoopTimer.SOURCE_TELEMETRY, CODE = LoopTimer.SOURCE_CODE;

    @Test
    public void meanP95MaxAndHzOnKnownPeriods() {
        LoopTimer lt = new LoopTimer();
        long t = 0;
        lt.tick(t, CODE);
        // 19 periods of 10 ms and one of 30 ms: mean 11, p95 = the 19th of 20 sorted = 10, max 30
        for (int i = 0; i < 19; i++) lt.tick(t += 10 * MS, CODE);
        lt.tick(t += 30 * MS, CODE);
        assertEquals(20, lt.count());
        assertEquals(11.0, lt.meanMs(), 1e-9);
        assertEquals(10.0, lt.p95Ms(), 1e-9);
        assertEquals(30.0, lt.maxMs(), 1e-9);
        assertEquals(1000.0 / 11.0, lt.hz(), 1e-9);
    }

    @Test
    public void p95OfOneHundredPeriods() {
        LoopTimer lt = new LoopTimer();
        long t = 0;
        lt.tick(t, TEL);
        for (int i = 1; i <= 100; i++) lt.tick(t += i * MS, TEL); // periods 1..100 ms
        assertEquals(95.0, lt.p95Ms(), 1e-9);
        assertEquals(100.0, lt.maxMs(), 1e-9);
        assertEquals(50.5, lt.meanMs(), 1e-9);
    }

    @Test
    public void emptyWindowIsNaNAndNotDue() {
        LoopTimer lt = new LoopTimer();
        assertTrue(Double.isNaN(lt.meanMs()));
        assertTrue(Double.isNaN(lt.p95Ms()));
        assertTrue(Double.isNaN(lt.maxMs()));
        assertTrue(Double.isNaN(lt.hz()));
        assertFalse(lt.due(5000 * MS));
        lt.tick(0, TEL);
        assertFalse("one tick has no period", lt.due(5000 * MS));
    }

    @Test
    public void dueAfterOneSecond() {
        LoopTimer lt = new LoopTimer();
        lt.tick(100 * MS, TEL);
        lt.tick(600 * MS, TEL);
        assertFalse(lt.due(1099 * MS));
        assertTrue(lt.due(1100 * MS));
        lt.nextWindow(1100 * MS);
        assertFalse(lt.due(1100 * MS));
        assertEquals(0, lt.count());
        lt.tick(1100 * MS, TEL);
        assertEquals("the chain continues across windows", 500.0, lt.meanMs(), 1e-9);
    }

    @Test
    public void codeTicksWinForThreeSeconds() {
        LoopTimer lt = new LoopTimer();
        assertTrue(lt.tick(0, TEL));
        assertTrue(lt.tick(10 * MS, TEL));
        assertTrue("code takes over", lt.tick(20 * MS, CODE));
        assertEquals("a source switch starts a new window", 0, lt.count());
        assertFalse(lt.tick(25 * MS, TEL));
        assertTrue(lt.tick(40 * MS, CODE));
        assertEquals(1, lt.count());
        assertEquals(20.0, lt.meanMs(), 1e-9);
        // telemetry is still ignored 2.99 s after the last code tick
        assertFalse(lt.tick(40 * MS + 2990 * MS, TEL));
        // and takes over 3 s after it, with a fresh chain (no 3 s period)
        assertTrue(lt.tick(40 * MS + 3000 * MS, TEL));
        assertEquals(0, lt.count());
        assertTrue(lt.tick(40 * MS + 3015 * MS, TEL));
        assertEquals(15.0, lt.meanMs(), 1e-9);
    }

    @Test
    public void unknownSourceIgnored() {
        LoopTimer lt = new LoopTimer();
        assertFalse(lt.tick(0, 0));
        assertFalse(lt.tick(0, 7));
        assertEquals(0, lt.count());
    }

    @Test
    public void resetForgetsTheChainAndTheCodeSource() {
        LoopTimer lt = new LoopTimer();
        lt.tick(0, CODE);
        lt.tick(10 * MS, CODE);
        lt.reset();
        assertEquals(0, lt.count());
        assertTrue("after a reset telemetry counts again", lt.tick(20 * MS, TEL));
        assertEquals("no period across the reset", 0, lt.count());
        lt.tick(45 * MS, TEL);
        assertEquals(25.0, lt.meanMs(), 1e-9);
    }

    @Test
    public void periodsOverTwoSecondsAreDropped() {
        LoopTimer lt = new LoopTimer();
        lt.tick(0, TEL);
        lt.tick(10 * MS, TEL);
        lt.tick(10 * MS + 2001 * MS, TEL); // a paused loop
        lt.tick(10 * MS + 2021 * MS, TEL);
        assertEquals(2, lt.count());
        assertEquals(15.0, lt.meanMs(), 1e-9);
        assertEquals(20.0, lt.maxMs(), 1e-9);
        lt.tick(10 * MS + 4021 * MS, TEL); // exactly 2 s is kept
        assertEquals(2000.0, lt.maxMs(), 1e-9);
    }

    @Test
    public void moreThan512PeriodsAreSampledWithoutAllocating() {
        LoopTimer lt = new LoopTimer();
        long[] buf = lt.buffer();
        long t = 0;
        lt.tick(t, CODE);
        // 2000 periods: 1900 of 1 ms then 100 of 3 ms (a fast loop that slows down at the end)
        for (int i = 0; i < 1900; i++) lt.tick(t += MS, CODE);
        for (int i = 0; i < 100; i++) lt.tick(t += 3 * MS, CODE);
        assertSame("the buffer is never reallocated", buf, lt.buffer());
        assertEquals(LoopTimer.CAPACITY, buf.length);
        assertEquals("mean uses every period", 2000, lt.count());
        assertEquals((1900 + 300) / 2000.0, lt.meanMs(), 1e-9);
        assertEquals(3.0, lt.maxMs(), 1e-9);
        // 5% of the loops took 3 ms: the 95th percentile of the even sample is 1 ms or 3 ms, never anything else
        double p95 = lt.p95Ms();
        assertTrue(String.valueOf(p95), p95 == 1.0 || p95 == 3.0);
        assertSame(buf, lt.buffer());
        // a slower tail: 10% of the loops at 3 ms puts the 95th percentile at 3 ms
        lt.reset();
        lt.tick(t, CODE);
        for (int i = 0; i < 1800; i++) lt.tick(t += MS, CODE);
        for (int i = 0; i < 200; i++) lt.tick(t += 3 * MS, CODE);
        assertEquals(3.0, lt.p95Ms(), 1e-9);
        assertSame(buf, lt.buffer());
    }
}
