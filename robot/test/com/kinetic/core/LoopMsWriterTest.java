package com.kinetic.core;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.Collections;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * One writer for Robot/LoopMs: while robot code puts the topic itself (an older guide's snippet), Kinetic.loop() and the
 * telemetry timer leave it (and its role) alone and keep publishing LoopMsP95, LoopMsMax, and LoopHz; they take it back
 * once robot code has stopped for the code hold. Also {@link CodeWriterWatch} itself and {@link Topic#writeCount()}.
 */
public class LoopMsWriterTest {
    private static final long MS = 1000000L;
    private static final int CODE = LoopTimer.SOURCE_CODE, TEL = LoopTimer.SOURCE_TELEMETRY;
    private static final String LOOP_MS = "Robot/LoopMs";
    /** The meta of the older guide's snippet: Kinetic.topic("Robot/LoopMs").role(KineticRoles.LOOP_TIME). */
    private static final Map<String, Object> ROBOT_META = Collections.unmodifiableMap(Json.obj("role", "loopTime"));

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;

    @Before
    public void setUp() throws Exception {
        core = new KineticCore();
        core.setCompetitionFlagFile(new java.io.File(tmp.getRoot(), "FIRST/" + KineticCore.COMPETITION_FILE_NAME));
        core.start(0, tmp.newFolder("storage"));
        assertTrue(core.isRunning());
    }

    @After
    public void tearDown() {
        core.stop();
    }

    private TopicStore store() {
        return core.topics();
    }

    private Double value(String name) {
        Topic t = store().get(name);
        return t == null ? null : (Double) t.value();
    }

    /** Library ticks every periodMs from fromMs to toMs (inclusive); robot code also puts Robot/LoopMs when robotMs is set. */
    private void loop(int source, long fromMs, long toMs, long periodMs, Double robotMs) {
        for (long t = fromMs; t <= toMs; t += periodMs) {
            if (robotMs != null) {
                // what KineticTopic.put does: declare with the role, then write the double
                Topic topic = store().define(LOOP_MS, Topic.DOUBLE, null, false, ROBOT_META, null);
                store().setDouble(topic, robotMs, KineticCore.now());
            }
            core.loopTick(t * MS, source);
        }
    }

    @Test
    public void libraryPublishesWhenRobotCodeDoesNot() {
        core.setOpModeState("Drive", "RUNNING");
        loop(CODE, 0, 1000, 10, null);
        assertEquals(10.0, value(LOOP_MS), 1e-9);
        assertEquals("ms", store().get(LOOP_MS).meta().get("units"));
    }

    @Test
    public void robotCodeWinsAndTheOtherLoopTopicsStay() {
        core.setOpModeState("Drive", "RUNNING");
        loop(CODE, 0, 3000, 10, 42.0);
        Topic t = store().get(LOOP_MS);
        assertEquals("robot code's value", 42.0, (Double) t.value(), 1e-9);
        assertEquals("robot code's meta: role only, no units from the library", ROBOT_META, t.meta());
        assertEquals(10.0, value("Robot/LoopMsP95"), 1e-9);
        assertEquals(10.0, value("Robot/LoopMsMax"), 1e-9);
        assertEquals(100.0, value("Robot/LoopHz"), 1e-9);
    }

    @Test
    public void telemetryTimingAlsoStepsAside() {
        core.setOpModeState("Drive", "RUNNING");
        loop(TEL, 0, 2500, 20, 7.5);
        assertEquals(7.5, value(LOOP_MS), 1e-9);
        assertEquals(20.0, value("Robot/LoopMsMax"), 1e-9);
    }

    @Test
    public void anUnchangedValueStillCountsAsAWrite() {
        core.setOpModeState("Drive", "RUNNING");
        // the robot's constant 42 is written every loop; the store sends it once but counts every write
        loop(CODE, 0, 6000, 10, 42.0);
        assertEquals(42.0, value(LOOP_MS), 1e-9);
    }

    @Test
    public void libraryTakesTheTopicBackAfterRobotCodeStops() {
        core.setOpModeState("Drive", "RUNNING");
        loop(CODE, 0, 2000, 10, 42.0);
        assertEquals(42.0, value(LOOP_MS), 1e-9);
        // robot code stops putting it: still held for the code hold (3 s from the last look that saw a write) ...
        loop(CODE, 2010, 4500, 10, null);
        assertEquals(42.0, value(LOOP_MS), 1e-9);
        // ... then the library publishes again, with its own meta
        loop(CODE, 4510, 6000, 10, null);
        Topic t = store().get(LOOP_MS);
        assertEquals(10.0, (Double) t.value(), 1e-9);
        assertEquals("loopTime", t.meta().get("role"));
        assertEquals("ms", t.meta().get("units"));
        // and keeps it: its own writes never count as robot code's
        loop(CODE, 6010, 9000, 20, null);
        assertEquals(20.0, value(LOOP_MS), 1e-9);
    }

    @Test
    public void robotCodeStartingLaterTakesOver() {
        core.setOpModeState("Drive", "RUNNING");
        loop(CODE, 0, 2000, 10, null);
        assertEquals(10.0, value(LOOP_MS), 1e-9);
        loop(CODE, 2010, 4000, 10, 33.0);
        assertEquals(33.0, value(LOOP_MS), 1e-9);
    }

    @Test
    public void aDeclaredTopicWithoutAValueDoesNotHold() {
        core.setOpModeState("Drive", "RUNNING");
        store().define(LOOP_MS, Topic.DOUBLE, null, false, ROBOT_META, null);
        loop(CODE, 0, 1000, 10, null);
        assertEquals(10.0, value(LOOP_MS), 1e-9);
    }

    @Test
    public void plainPutAlsoCounts() {
        core.setOpModeState("Drive", "RUNNING");
        for (long t = 0; t <= 3000; t += 10) {
            store().putDouble(LOOP_MS, 5.0); // Kinetic.put("Robot/LoopMs", 5.0)
            core.loopTick(t * MS, CODE);
        }
        assertEquals(5.0, value(LOOP_MS), 1e-9);
        assertEquals(10.0, value("Robot/LoopMsMax"), 1e-9);
    }

    @Test
    public void aNewOpModeForgetsThePreviousOpModesWrites() {
        core.setOpModeState("Drive", "RUNNING");
        loop(CODE, 0, 2000, 10, 42.0);
        assertEquals(42.0, value(LOOP_MS), 1e-9);
        core.setOpModeState("Drive", "STOPPED");
        core.setOpModeState("Auto", "INIT");
        // the new OpMode does not put it: the library publishes on its first full second
        loop(TEL, 2100, 3100, 10, null);
        assertEquals(10.0, value(LOOP_MS), 1e-9);
    }

    // ------------------------------------------------------------------------------------------------ the watch itself

    @Test
    public void writeCountCountsEveryWrite() {
        TopicStore s = new TopicStore();
        Topic t = s.define("A", Topic.DOUBLE, null, false, null, null);
        assertEquals(0, t.writeCount());
        s.setDouble(t, 1.0, 0);
        s.setDouble(t, 1.0, 0);
        s.drainValues();
        s.setDouble(t, 1.0, 0); // unchanged and already sent: skipped by the store, still a write
        s.setValue(t, 2.0, 0);
        s.putDouble("A", 2.0);
        s.put("A", Topic.DOUBLE, 3.0);
        assertEquals(6, t.writeCount());
        Topic b = s.define("B", Topic.DOUBLE, null, false, null, 9.0);
        assertEquals("an initial value is a write", 1, b.writeCount());
    }

    @Test
    public void watchHoldsForTheHoldAfterTheLastWriteItSaw() {
        TopicStore s = new TopicStore();
        CodeWriterWatch w = new CodeWriterWatch(3000 * MS);
        assertFalse("no topic", w.codeHolds(null, 0));
        Topic t = s.define("X", Topic.DOUBLE, null, false, null, null);
        assertFalse("declared only", w.codeHolds(t, 1000 * MS));
        s.setDouble(t, 1, 0);
        assertTrue(w.codeHolds(t, 2000 * MS));
        assertTrue("no new write, within the hold", w.codeHolds(t, 4999 * MS));
        assertFalse("hold over", w.codeHolds(t, 5000 * MS));
        s.setDouble(t, 1, 0);
        assertTrue(w.codeHolds(t, 6000 * MS));
    }

    @Test
    public void ownWritesNeverHold() {
        TopicStore s = new TopicStore();
        CodeWriterWatch w = new CodeWriterWatch(3000 * MS);
        for (long i = 0; i < 10; i++) {
            assertFalse(w.codeHolds(s.get("X"), i * 1000 * MS));
            s.putDouble("X", i);
            w.ownWrite(s.get("X"));
        }
    }

    @Test
    public void aRecreatedTopicWithAValueCounts() {
        TopicStore s = new TopicStore();
        CodeWriterWatch w = new CodeWriterWatch(3000 * MS);
        s.putDouble("X", 1);
        w.ownWrite(s.get("X"));
        s.remove("X");
        s.putDouble("X", 2); // a new object with one write, not the library's
        Topic t = s.get("X");
        assertNotNull(t);
        assertTrue(w.codeHolds(t, 0));
        w.reset(t);
        assertFalse("reset forgets it", w.codeHolds(t, 1 * MS));
    }

    @Test
    public void lookingAndCountingNeverAllocate() {
        java.lang.management.ThreadMXBean b = java.lang.management.ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        TopicStore s = new TopicStore();
        Topic t = s.define("X", Topic.DOUBLE, null, false, null, 1.0);
        s.drainValues();
        CodeWriterWatch w = new CodeWriterWatch(3000 * MS);
        long id = Thread.currentThread().getId();
        // warm up (JIT), then 100 000 robot writes of an unchanged value and looks
        for (int i = 0; i < 20000; i++) {
            s.setDouble(t, 1.0, 0);
            w.codeHolds(t, i * MS);
        }
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) {
                s.setDouble(t, 1.0, 0);
                w.codeHolds(t, i * MS);
            }
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 writes and looks allocated " + used + " bytes", used < 1024);
    }
}
