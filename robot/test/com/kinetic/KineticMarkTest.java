package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Field;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Kinetic.mark: a log message with source "mark" that the app
 * reads as a recording mark of kind "robot"; a no-op that allocates nothing in competition mode.
 */
public class KineticMarkTest {
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + "|" + src + "|" + msg);
            }
        });
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        KineticTestSupport.reset();
    }

    /** The log lines the app gets on connect (the core's in-memory ring), newest last. */
    @SuppressWarnings("unchecked")
    private static List<String> ring() throws Exception {
        Field log = KineticCore.class.getDeclaredField("robotLog");
        log.setAccessible(true);
        Object robotLog = log.get(KineticCore.get());
        Field f = robotLog.getClass().getDeclaredField("logRing");
        f.setAccessible(true);
        ArrayDeque<String> r = (ArrayDeque<String>) f.get(robotLog);
        synchronized (r) {
            return new ArrayList<String>(r);
        }
    }

    private static String last(List<String> l) {
        return l.isEmpty() ? "" : l.get(l.size() - 1);
    }

    @Test
    public void sendsALogMessageWithSourceMark() throws Exception {
        Kinetic.mark("Piece in");
        assertEquals(Collections.singletonList("info|mark|Piece in"), logs);
        String json = last(ring());
        assertTrue(json, json.contains("\"t\":\"log\""));
        assertTrue(json, json.contains("\"src\":\"mark\""));
        assertTrue(json, json.contains("\"msg\":\"Piece in\""));
        assertTrue(json, json.contains("\"level\":\"info\""));
    }

    @Test
    public void nullLabelIsSentEmpty() throws Exception {
        Kinetic.mark(null);
        assertEquals(Collections.singletonList("info|mark|"), logs);
        assertTrue(last(ring()).contains("\"msg\":\"\""));
    }

    @Test
    public void labelTextIsEscapedInTheMessage() throws Exception {
        Kinetic.mark("Shot \"far\" → zone");
        String json = last(ring());
        assertTrue(json, json.contains("\"src\":\"mark\""));
        assertTrue(json, json.contains("\\\"far\\\""));
        assertEquals("info|mark|Shot \"far\" → zone", last(logs));
    }

    // ------------------------------------------------------------------------------------------------ competition

    @Test
    public void competitionModeIsANoOp() throws Exception {
        int before = ring().size();
        Kinetic.competitionMode(true);
        assertTrue(Kinetic.isCompetitionMode());
        logs.clear();
        Kinetic.mark("Piece in");
        Kinetic.mark(null);
        // nothing logged (not even to the robot's own log file sink) and nothing kept for the app
        assertTrue(logs.toString(), logs.isEmpty());
        assertEquals(before, ring().size());

        Kinetic.competitionMode(false);
        assertFalse(Kinetic.isCompetitionMode());
        logs.clear();
        Kinetic.mark("Back on");
        assertEquals(Collections.singletonList("info|mark|Back on"), logs);
    }

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    @Test
    public void competitionModeAllocatesNothing() {
        final com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final String label = "Piece in";
        long id = Thread.currentThread().getId();
        Kinetic.competitionMode(true);
        long used = Long.MAX_VALUE;
        try {
            for (int i = 0; i < 20000; i++) Kinetic.mark(label);
            long b0 = bean.getThreadAllocatedBytes(id);
            long overhead = bean.getThreadAllocatedBytes(id) - b0;
            // best of three runs (a JIT recompilation can allocate a little in one run)
            for (int run = 0; run < 3 && used >= 1024; run++) {
                long start = bean.getThreadAllocatedBytes(id);
                for (int i = 0; i < 100000; i++) Kinetic.mark(label);
                used = Math.min(used, bean.getThreadAllocatedBytes(id) - start - overhead);
            }
        } finally {
            Kinetic.competitionMode(false);
        }
        assertTrue("100 000 competition marks allocated " + used + " bytes", used < 1024);
    }
}
