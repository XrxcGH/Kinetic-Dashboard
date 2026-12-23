package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Topic;

import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** KineticTopic handles: caching, metadata announce rules, re-creation, and allocation per call. */
public class KineticTopicHandleTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @Test
    public void sameInstancePerName() {
        assertSame(Kinetic.topic("H/a"), Kinetic.topic("H/a"));
        assertNotSame(Kinetic.topic("H/a"), Kinetic.topic("H/b"));
        assertEquals("H/a", Kinetic.topic("H/a").name());
        // a null name gives a handle whose calls do nothing
        Kinetic.topic(null).put(1.0);
        assertEquals(0, store().size());
    }

    @Test
    public void metadataIsAnnouncedOnlyWhenItChanges() {
        KineticTopic h = Kinetic.topic("H/meta").units("in").role(KineticRoles.TARGET_RANGE).group("Limelight")
                .label("Range").description("Distance to the goal.").min(0).max(200).step(0.5);
        CoreTestAccess.drainAnnouncedNames(store());
        h.put(12.0);
        assertEquals(Collections.singletonList("H/meta"), CoreTestAccess.drainAnnouncedNames(store()));
        Map<String, Object> m = topic("H/meta").meta();
        assertEquals("targetRange", m.get("role"));
        assertEquals("Limelight", m.get("group"));
        assertEquals("in", m.get("units"));
        assertEquals("Range", m.get("label"));
        assertEquals("Distance to the goal.", m.get("description"));
        assertEquals(0.0, m.get("min"));
        assertEquals(200.0, m.get("max"));
        assertEquals(0.5, m.get("step"));
        assertEquals("value", topic("H/meta").kind());
        assertFalse(topic("H/meta").writable());
        // same metadata again: nothing announced
        for (int i = 0; i < 5; i++) {
            h.units("in").role(KineticRoles.TARGET_RANGE).group("Limelight").put(13.0 + i);
        }
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        // one change: one announce
        h.units("cm");
        h.put(1.0);
        h.put(2.0);
        assertEquals(Collections.singletonList("H/meta"), CoreTestAccess.drainAnnouncedNames(store()));
        assertEquals("cm", meta("H/meta", "units"));
        // null removes a key
        h.label(null).put(3.0);
        assertFalse(topic("H/meta").meta().containsKey("label"));
        // escape hatch keys
        h.meta("custom", "x").meta("weight", 2.5).meta("flag", true).put(4.0);
        assertEquals("x", meta("H/meta", "custom"));
        assertEquals(2.5, meta("H/meta", "weight"));
        assertEquals(true, meta("H/meta", "flag"));
        h.meta("units", "mm").put(5.0); // reserved keys go through their setters
        assertEquals("mm", meta("H/meta", "units"));
    }

    @Test
    public void putAfterRemovalRecreates() {
        KineticTopic h = Kinetic.topic("H/gone").role(KineticRoles.MEASURED);
        h.put(1.0);
        Topic first = topic("H/gone");
        store().remove("H/gone");
        h.put(1.0);
        Topic second = topic("H/gone");
        assertNotSame(first, second);
        assertEquals("measured", meta("H/gone", "role"));
        assertEquals(1.0, (Double) value("H/gone"), 0);
    }

    @Test
    public void handleKeepsOtherKeysOfTheTopic() {
        Kinetic.chooser("H/choice", new String[]{"A", "B"}, "A");
        Kinetic.topic("H/choice").description("Pick one").put("B");
        Topic t = topic("H/choice");
        assertEquals("chooser", t.kind());
        assertTrue(t.writable());
        assertArrayEquals(new String[]{"A", "B"}, (String[]) t.meta().get("options"));
        assertEquals("Pick one", t.meta().get("description"));
        assertEquals("B", Kinetic.chooser("H/choice", new String[]{"A", "B"}, "A"));
    }

    @Test
    public void everyValueOverload() {
        KineticTopic h = Kinetic.topic("H/v");
        h.put(1);
        assertEquals(Topic.DOUBLE, topic("H/v").type());
        h.put(2L);
        h.put(2.5f);
        assertEquals(2.5, (Double) value("H/v"), 0);
        h.put(true);
        assertEquals(Topic.BOOLEAN, topic("H/v").type());
        h.put("s");
        assertEquals("s", value("H/v"));
        h.put(Thread.State.NEW);
        assertEquals("NEW", value("H/v"));
        h.put(new int[]{1, 2});
        assertArrayEquals(new double[]{1, 2}, (double[]) value("H/v"), 0);
        h.put(new long[]{3});
        h.put(new float[]{0.5f});
        assertArrayEquals(new double[]{0.5}, (double[]) value("H/v"), 0);
        h.put(new boolean[]{true});
        assertEquals(Topic.BOOLEAN_ARR, topic("H/v").type());
        h.put(new String[]{"a"});
        assertEquals(Topic.STRING_ARR, topic("H/v").type());
        h.put(Arrays.asList(1, 2, 3));
        assertArrayEquals(new double[]{1, 2, 3}, (double[]) value("H/v"), 0);
        h.put(Collections.singletonMap("k", 1));
        assertEquals(Topic.JSON, topic("H/v").type());
        h.putJson("[1]");
        assertEquals("[1]", value("H/v").toString());
        h.put((Object) 4.0);
        assertEquals(4.0, (Double) value("H/v"), 0);
    }

    @Test
    public void unchangedArrayIsNotCopied() {
        KineticTopic h = Kinetic.topic("H/arr");
        double[] a = {1, 2, 3};
        h.put(a);
        Object stored = value("H/arr");
        h.put(new double[]{1, 2, 3});
        assertSame("equal array: no new value", stored, value("H/arr"));
        h.put(new double[]{1, 2, 4});
        assertArrayEquals(new double[]{1, 2, 4}, (double[]) value("H/arr"), 0);
    }

    @Test
    public void inputsCarryMetadata() {
        KineticTopic h = Kinetic.topic("H/kP").min(0).max(2).step(0.01).units("1/tps").role(KineticRoles.GAIN);
        assertEquals(0.1, h.number(0.1), 0);
        Topic t = topic("H/kP");
        assertEquals("number", t.kind());
        assertTrue(t.writable());
        assertEquals(2.0, t.meta().get("max"));
        // the default is clamped into the range
        assertEquals(2.0, Kinetic.topic("H/big").max(2).number(5), 0);
        assertTrue(Kinetic.topic("H/t").label("Enabled").toggle(true));
        assertEquals("toggle", topic("H/t").kind());
        assertEquals("abc", Kinetic.topic("H/x").text("abc"));
        assertEquals("text", topic("H/x").kind());
        assertFalse(Kinetic.topic("H/b").button());
        assertEquals("button", topic("H/b").kind());
    }

    // ------------------------------------------------------------------------------------------------ allocation

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    /** One loop of every per-loop call whose values do not change. */
    private static void loopOnce(KineticTopic h, KineticMechanism mech, KineticVision vis, KineticVision visCap,
            KineticOdometry odo, KineticDrive drive, KineticPidf pid, int[] tags) {
        h.put(1.5);
        Kinetic.put("Alloc/plain", 3.5);
        Kinetic.put("Alloc/int", 7);
        Kinetic.put("Alloc/bool", true);
        Kinetic.put("Alloc/str", "same");
        Kinetic.put("Alloc/enum", Thread.State.RUNNABLE);
        Kinetic.put("Alloc/units", 4.5, "in");
        mech.setpoint(1000).measured(990).output(0.8).send();
        vis.valid(true).target(1, 2, 3).tags(tags, 2).tag(7, 40, 5, 2).latencyMs(20).status("OK").robotPose(10, 20, 0.5)
                .robotPoseAlt(11, 21, 0.6).stdDevs(2, 2, 0.1).captureAgeMs(35).pipeline(1).cluster("Cluster", 75)
                .imageSize(640, 480).detection(3, 1, 2, 30, 5, 0, 0, 90).detectionRobotPose(10, 20, 30)
                .detection(5, -1, 2, 40, -5, 0, 0, 80).box(100, 120, 40, 30, 0).send();
        // more detections and boxes than the cap: the extra calls are dropped without allocating
        for (int i = 0; i <= KineticVision.MAX_DETECTIONS; i++) {
            visCap.detection(i, 1, 2, 3, 0, 0, 0, 50).box(i, 1, 2, 3, 0);
        }
        visCap.send();
        odo.pose(10, 20, 0.5).velocity(1, 2, 0.1).tagsInView(1).send();
        drive.wheels(0.1, 0.2, 0.3, 0.4).command(0.5, 0, 0.1).chassis(10, 0, 0.2).send();
        pid.p();
        pid.changed();
        Kinetic.number("Alloc/number", 1.0);
        Kinetic.number("Alloc/ranged", 1.0, 0, 2, 0.1);
        Kinetic.toggle("Alloc/toggle", false);
        Kinetic.chooser("Alloc/chooser", CHOICES, "Near");
        Kinetic.chooser("Alloc/enumChooser", Thread.State.NEW);
        Kinetic.status("ok", "Ready");
    }

    private static final String[] CHOICES = {"Near", "Far"};

    @Test
    public void unchangedValuesAllocateNothing() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        KineticTopic h = Kinetic.topic("Alloc/handle").units("ticks/s");
        KineticMechanism mech = Kinetic.mechanism("AllocMech").units("ticks/s").tolerance(20);
        KineticVision vis = Kinetic.vision("AllocCam");
        KineticVision visCap = Kinetic.vision("AllocCamCap");
        KineticOdometry odo = Kinetic.odometry("AllocOdo");
        KineticDrive drive = Kinetic.drive("AllocDrive").type(KineticDrive.Type.MECANUM);
        KineticPidf pid = Kinetic.pidf("AllocPid", 0.1, 0, 0, 0);
        int[] tags = {3, 5};
        long id = Thread.currentThread().getId();
        // warm up: JIT, sample buffers at their cap, every topic created
        for (int i = 0; i < 20000; i++) loopOnce(h, mech, vis, visCap, odo, drive, pid, tags);
        long b0 = bean.getThreadAllocatedBytes(id);
        long b1 = bean.getThreadAllocatedBytes(id);
        long overhead = b1 - b0;
        // best of three runs: a JIT recompilation in one run can allocate a few KB that the loop itself does not
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) loopOnce(h, mech, vis, visCap, odo, drive, pid, tags);
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 unchanged loops allocated " + used + " bytes", used < 1024);
    }
}
