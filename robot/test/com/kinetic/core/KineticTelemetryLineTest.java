package com.kinetic.core;

import org.junit.Assume;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * Bare {@code name: number} telemetry lines (INTEROP-SPEC §4.6, item 10 S8), through the pure helper
 * {@link TelemetryLines} that {@code ftc/KineticTelemetry} uses: what matches, what does not, the 64-name cap with its
 * one notice, and no allocation for a name already seen.
 */
public class KineticTelemetryLineTest {
    private static void match(String line, String name, double value) {
        TelemetryLines.Line l = TelemetryLines.parse(line);
        assertNotNull("should match: " + line, l);
        assertEquals(name, l.name);
        assertEquals(Double.doubleToLongBits(value), Double.doubleToLongBits(l.value));
    }

    private static void noMatch(String line) {
        assertNull("should not match: " + line, TelemetryLines.parse(line));
    }

    @Test
    public void bareNameNumberLinesMatch() {
        match("x: 5", "x", 5);
        match("Lift ticks: 512", "Lift ticks", 512);
        match("arm/angle.deg_2-b: -12.5", "arm/angle.deg_2-b", -12.5);
        match("x:5", "x", 5);
        match("  x  :   0.25  ", "x", 0.25);
        match("v: +.5", "v", 0.5);
        match("v: 5.", "v", 5);
        match("v: 1e3", "v", 1000);
        match("v: 1.5E-3", "v", 0.0015);
        match("v: -0", "v", -0.0);
        match("v: 2.5f", "v", 2.5);
        match("v: 7d", "v", 7);
        match("v: NaN", "v", Double.NaN);
        match("v: -Infinity", "v", Double.NEGATIVE_INFINITY);
        match("v: 0x1.8p1", "v", 3);
        match("v: +NaN", "v", Double.NaN);
        match("v: Infinity", "v", Double.POSITIVE_INFINITY);
        match("v: 123456789012345678901234567890", "v", Double.parseDouble("123456789012345678901234567890"));
        match("v: 0.1234567890123456789", "v", 0.1234567890123456789);
        match("v: 1e300", "v", 1e300);
        match("v: 4.9e-324", "v", Double.MIN_VALUE);
        String forty = "abcdefghijabcdefghijabcdefghijabcdefghij";
        match(forty + ": 1", forty, 1);
    }

    @Test
    public void theFastPathAgreesWithTheJdk() {
        String[] numbers = {"0.1", "0.3", "3.14159", "-273.15", "123456789012345", "9007199254740993", "1e22",
                "1e23", "0.000001", "1.7976931348623157e308", "2.2250738585072014E-308", "12.375e-5", "0.30000000000000004",
                "1000000000000000000000", "8.41e21", "5e-20", "42", "00012.5000"};
        for (String n : numbers) {
            TelemetryLines.Line l = TelemetryLines.parse("n: " + n);
            assertNotNull(n, l);
            assertEquals(n, Double.doubleToLongBits(Double.parseDouble(n)), Double.doubleToLongBits(l.value));
        }
    }

    @Test
    public void everythingElseDoesNotMatch() {
        noMatch(null);
        noMatch("");
        noMatch("x 5");
        noMatch(": 5");
        noMatch("   : 5");
        noMatch("x:");
        noMatch("x:   ");
        noMatch("Mode: Auto");
        noMatch("Time: 12:30");
        noMatch("x: 5 mm");
        noMatch("x: 5,0");
        noMatch("x: 1_000");
        noMatch("x: .");
        noMatch("x: 1e");
        noMatch("x: 1e+");
        noMatch("x: -");
        noMatch("x: 0x");
        noMatch("x: Nope");
        noMatch("Mode: Idle");
        noMatch("State: Intake");
        noMatch("x: NaNa");
        noMatch("x: -Inf");
        noMatch("x: Infinityf");
        noMatch("Pos: 0xFF");
        noMatch("x!: 5");
        noMatch("x\ty: 5");
        noMatch("x=y: 5");
        noMatch("abcdefghijabcdefghijabcdefghijabcdefghijk: 1");
    }

    @Test
    public void offerGivesEachNameASlotAndKeepsItsString() {
        TelemetryLines t = new TelemetryLines();
        assertEquals(0, t.offer("a: 1"));
        assertEquals(1.0, t.value(), 0);
        assertEquals(1, t.offer("b: 2"));
        int again = t.offer("a: 3.5");
        assertEquals(0, again);
        assertEquals(3.5, t.value(), 0);
        String name = t.name(0);
        assertEquals("a", name);
        t.offer("  a :  4");
        assertSame("the same name keeps its String", name, t.name(0));
        assertEquals(TelemetryLines.NO_MATCH, t.offer("Mode: Auto"));
        assertEquals(TelemetryLines.NO_MATCH, t.offer(null));
        assertNull(t.name(5));
        assertNull(t.name(-1));
        assertEquals(2, t.size());
    }

    @Test
    public void the64NameCapRefusesNewNamesWithOneNotice() {
        TelemetryLines t = new TelemetryLines();
        for (int i = 0; i < TelemetryLines.MAX_NAMES; i++) assertEquals(i, t.offer("n" + i + ": " + i));
        assertFalse(t.takeCapNotice());
        assertEquals(TelemetryLines.CAPPED, t.offer("extra: 1"));
        assertTrue(t.takeCapNotice());
        assertFalse("the notice is given once", t.takeCapNotice());
        assertEquals(TelemetryLines.CAPPED, t.offer("more: 2"));
        assertFalse(t.takeCapNotice());
        assertEquals("a name already seen still works at the cap", 3, t.offer("n3: 9"));
        assertEquals(9.0, t.value(), 0);
        assertEquals(TelemetryLines.NO_MATCH, t.offer("Mode: Auto"));

        t.reset();
        assertEquals(0, t.size());
        assertEquals(0, t.offer("extra: 1"));
        for (int i = 1; i < TelemetryLines.MAX_NAMES; i++) t.offer("m" + i + ": 1");
        assertEquals(TelemetryLines.CAPPED, t.offer("over: 1"));
        assertTrue("a reset gives the notice again", t.takeCapNotice());
    }

    @Test
    public void aNameAlreadySeenAllocatesNothing() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        final TelemetryLines t = new TelemetryLines();
        final String[] lines = {"Lift ticks: 512", "Lift ticks: 513.25", "arm/angle: -1.5e-2", "Mode: Auto",
                "Status: ready", "Mode: Idle", "State: Init", "Pos: 0xFF", "v: NaN", "v: -Infinity"};
        for (String l : lines) t.offer(l);
        long id = Thread.currentThread().getId();
        double sink = 0;
        for (int i = 0; i < 20000; i++) sink += t.offer(lines[i % lines.length]);
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) sink += t.offer(lines[i % lines.length]) + t.value();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 offers of names already seen allocated " + used + " bytes", used < 1024);
        assertTrue(sink != 0.123);
    }
}
