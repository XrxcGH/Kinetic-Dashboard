package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static com.kinetic.KineticTestSupport.wire;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** KineticMechanismView: the Mechanism2d-style builder (MECHANISM-TOOLS-SPEC §3.5), its wire format, and its cost. */
public class KineticMechanismViewTest {
    private static final double NaN = Double.NaN;
    private static int seq;

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + ": " + msg);
            }
        });
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        KineticTestSupport.reset();
    }

    /** Views are cached per name for the process, so every test uses fresh names. */
    private static String fresh(String base) {
        return base + "View" + (++seq);
    }

    private static double[] state(String view) {
        return (double[]) value(view + "/State");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mech(String view) {
        return (Map<String, Object>) meta(view + "/State", "mech");
    }

    // ------------------------------------------------------------------------------------------------ structure

    @Test
    public void specExamplePublishesStructureAndState() {
        String n = fresh("Lift");
        KineticMechanismView v = Kinetic.mechanismView(n, 24, 40);
        KineticMechanismView.Ligament base = v.root("Base", 12, 2).ligament("Stage", 6, 90).weight(6);
        KineticMechanismView.Ligament wrist = base.ligament("Wrist", 8, -90);
        base.length(14.5).targetLength(18);
        wrist.angle(-45).targetAngle(-30);
        v.send();

        assertEquals(KineticRoles.MECHANISM_VIEW, meta(n + "/State", "role"));
        assertEquals(n, meta(n + "/State", "group"));
        assertEquals("mechanism2d", meta(n + "/State", "kind"));
        assertEquals("{\"w\":24,\"h\":40,\"units\":\"in\",\"nodes\":["
                        + "{\"name\":\"Base\",\"parent\":null,\"len\":0,\"ang\":0,\"type\":\"root\",\"x\":12,\"y\":2},"
                        + "{\"name\":\"Stage\",\"parent\":\"Base\",\"len\":6,\"ang\":90,\"weight\":6,\"type\":\"ligament\"},"
                        + "{\"name\":\"Wrist\",\"parent\":\"Stage\",\"len\":8,\"ang\":-90,\"type\":\"ligament\"}]}",
                Json.write(mech(n)));
        assertArrayEquals(new double[]{14.5, NaN, 18, NaN, NaN, -45, NaN, -30}, state(n), 0);
        assertEquals("[14.5,null,18,null,null,-45,null,-30]", wire(n + "/State"));
    }

    @Test
    public void wheelsTakeFourSlotsWithSpeedAndTarget() {
        String n = fresh("Intake");
        KineticMechanismView v = Kinetic.mechanismView(n, 18, 18).units("cm");
        KineticMechanismView.Root r = v.root("Pivot", 4, 4);
        KineticMechanismView.Ligament arm = r.ligament("Arm", 10, 30).color("#1f77b4");
        KineticMechanismView.Wheel roller = arm.wheel("Roller", 2).color("#FF8000").weight(3);
        assertEquals("Roller", roller.name());
        assertEquals("Arm", arm.name());
        assertEquals("Pivot", r.name());
        assertEquals(n, v.name());
        roller.speed(1200).targetSpeed(1500);
        arm.angle(45);
        v.send();

        Map<String, Object> m = mech(n);
        assertEquals("cm", m.get("units"));
        assertEquals("{\"name\":\"Arm\",\"parent\":\"Pivot\",\"len\":10,\"ang\":30,\"color\":\"#1F77B4\","
                + "\"type\":\"ligament\"}", Json.write(((List<?>) m.get("nodes")).get(1)));
        assertEquals("{\"name\":\"Roller\",\"parent\":\"Arm\",\"len\":2,\"ang\":0,\"color\":\"#FF8000\",\"weight\":3,"
                + "\"type\":\"wheel\"}", Json.write(((List<?>) m.get("nodes")).get(2)));
        assertArrayEquals(new double[]{NaN, 45, NaN, NaN, 1200, NaN, 1500, NaN}, state(n), 0);
    }

    @Test
    public void structureIsSentOnceAndRebuiltOnlyWhenItChanges() {
        String n = fresh("Once");
        KineticMechanismView v = Kinetic.mechanismView(n, 20, 20);
        KineticMechanismView.Ligament l = v.root("R", 1, 1).ligament("L", 5, 0);
        v.send();
        Map<String, Object> first = topic(n + "/State").meta();
        for (int i = 0; i < 10; i++) {
            l.length(5 + i).angle(i);
            v.root("R", 1, 1).ligament("L", 5, 0);   // the same build again changes nothing
            v.send();
        }
        assertSame("the meta map is not rebuilt per loop", first, topic(n + "/State").meta());
        assertArrayEquals(new double[]{14, 9, NaN, NaN}, state(n), 0);

        l.color("#00FF00");
        v.send();
        assertFalse(first == topic(n + "/State").meta());
        assertTrue(Json.write(mech(n)).contains("\"color\":\"#00FF00\""));
    }

    @Test
    public void nodesAddedAfterTheFirstSendExtendStructureAndState() {
        String n = fresh("Grow");
        KineticMechanismView v = Kinetic.mechanismView(n, 20, 20);
        KineticMechanismView.Ligament a = v.root("R", 0, 0).ligament("A", 3, 0);
        a.length(4);
        v.send();
        assertEquals(4, state(n).length);
        KineticMechanismView.Ligament b = a.ligament("B", 2, 10);
        KineticMechanismView.Wheel c = b.wheel("C", 1);
        KineticMechanismView.Ligament d = v.root("R2", 5, 5).ligament("D", 1, 0);
        b.angle(20);
        c.speed(-3);
        d.length(1.5);
        v.send();
        assertArrayEquals(new double[]{4, NaN, NaN, NaN, NaN, 20, NaN, NaN, -3, NaN, NaN, NaN, 1.5, NaN, NaN, NaN},
                state(n), 0);
        assertEquals(6, ((List<?>) mech(n).get("nodes")).size());
    }

    @Test
    public void liveValuesStayUntilChangedAndNaNClearsThem() {
        String n = fresh("Sticky");
        KineticMechanismView v = Kinetic.mechanismView(n, 20, 20);
        KineticMechanismView.Ligament l = v.root("R", 0, 0).ligament("L", 3, 0);
        l.length(7).targetLength(9);
        v.send();
        v.send();
        assertArrayEquals(new double[]{7, NaN, 9, NaN}, state(n), 0);
        l.targetLength(NaN);
        v.send();
        assertArrayEquals(new double[]{7, NaN, NaN, NaN}, state(n), 0);
    }

    @Test
    public void minLengthRaisesLengthsTargetsAndTheStartingLength() {
        String n = fresh("Min");
        KineticMechanismView v = Kinetic.mechanismView(n, 30, 30);
        KineticMechanismView.Ligament l = v.root("R", 0, 0).ligament("Stage", 2, 90);
        l.length(1).targetLength(0.5);
        l.minLength(4);
        v.send();
        assertArrayEquals(new double[]{4, NaN, 4, NaN}, state(n), 0);
        assertTrue(Json.write(mech(n)).contains("\"name\":\"Stage\",\"parent\":\"R\",\"len\":4,"));
        l.length(10).targetLength(NaN);
        v.send();
        assertArrayEquals(new double[]{10, NaN, NaN, NaN}, state(n), 0);
        l.minLength(NaN).length(1);
        v.send();
        assertArrayEquals(new double[]{1, NaN, NaN, NaN}, state(n), 0);
    }

    // ------------------------------------------------------------------------------------------------ re-use and errors

    @Test
    public void factoryIsCachedAndBuildingAgainReturnsTheSameNodes() {
        String n = fresh("Cache");
        KineticMechanismView v = Kinetic.mechanismView(n, 24, 40);
        KineticMechanismView.Root r = v.root("Base", 12, 2);
        KineticMechanismView.Ligament l = r.ligament("Stage", 6, 90);
        KineticMechanismView.Wheel w = l.wheel("Roller", 1);
        v.send();

        assertSame(v, Kinetic.mechanismView(n, 30, 40));
        assertSame(r, v.root("Base", 10, 2));
        assertSame(l, r.ligament("Stage", 7, 80));
        assertSame(w, l.wheel("Roller", 1.5));
        v.send();
        String json = Json.write(mech(n));
        assertTrue(json, json.startsWith("{\"w\":30,\"h\":40,"));
        assertTrue(json, json.contains("\"x\":10,\"y\":2"));
        assertTrue(json, json.contains("\"name\":\"Stage\",\"parent\":\"Base\",\"len\":7,\"ang\":80,"));
        assertTrue(json, json.contains("\"name\":\"Roller\",\"parent\":\"Stage\",\"len\":1.5,"));
        assertEquals("no duplicate slots", 8, state(n).length);
    }

    @Test
    public void refusedNodesAreDetachedAndDoNothing() {
        String n = fresh("Dup");
        KineticMechanismView v = Kinetic.mechanismView(n, 20, 20);
        KineticMechanismView.Root r = v.root("R", 0, 0);
        KineticMechanismView.Ligament a = r.ligament("A", 1, 0);
        KineticMechanismView.Ligament dup = a.ligament("A", 2, 0);      // same name, other parent
        KineticMechanismView.Ligament child = dup.ligament("Child", 1, 0); // under a refused node
        KineticMechanismView.Wheel clash = r.wheel("R", 1);               // a root's name
        KineticMechanismView.Ligament unnamed = r.ligament(null, 1, 0);
        KineticMechanismView.Root empty = v.root("", 0, 0);
        dup.length(5).angle(5).targetLength(5).targetAngle(5).minLength(1).color("#000000").weight(2);
        child.length(3);
        clash.speed(9).targetSpeed(9).color("#000000").weight(1);
        unnamed.length(1);
        assertNotNull(empty.ligament("X", 1, 0).length(1));
        v.send();
        assertEquals(2, ((List<?>) mech(n).get("nodes")).size());
        assertArrayEquals(new double[]{NaN, NaN, NaN, NaN}, state(n), 0);
        assertTrue(logs.toString(), logs.toString().contains("'A' is already used by another node"));
        assertTrue(logs.toString(), logs.toString().contains("'R' is already used by another node"));
        assertTrue(logs.toString(), logs.toString().contains("a node needs a name"));
    }

    @Test
    public void badStyleAndSizeAreLoggedAndIgnored() {
        String n = fresh("Bad");
        KineticMechanismView v = Kinetic.mechanismView(n, NaN, 10);
        KineticMechanismView.Ligament l = v.root("R", 0, 0).ligament("L", 1, 0).color("#FF8000").weight(4);
        l.color("orange").color("#12345").color("#GG0000").weight(0).weight(Double.POSITIVE_INFINITY)
                .minLength(Double.POSITIVE_INFINITY).length(2);
        KineticMechanismView.Wheel w = l.wheel("W", 1).color("red").weight(-1);
        v.size(-1, 5).size(Double.POSITIVE_INFINITY, 5);
        v.send();
        String json = Json.write(mech(n));
        assertTrue("the default canvas is kept: " + json, json.startsWith("{\"w\":18,\"h\":18,"));
        assertTrue(json, json.contains("\"color\":\"#FF8000\",\"weight\":4,\"type\":\"ligament\""));
        assertTrue(json, json.contains("\"name\":\"W\",\"parent\":\"L\",\"len\":1,\"ang\":0,\"type\":\"wheel\""));
        assertTrue(logs.toString(), logs.toString().contains("is not #RRGGBB"));
        assertTrue(logs.toString(), logs.toString().contains("must be a positive width in pixels"));
        assertTrue(logs.toString(), logs.toString().contains("the canvas size must be positive"));
        assertTrue(logs.toString(), logs.toString().contains("must be a finite length"));
        assertEquals("an infinite minLength is ignored", 2, state(n)[0], 0);

        // null restores the defaults
        l.color(null).weight(NaN);
        w.color(null).weight(NaN);
        v.units(null);
        v.send();
        json = Json.write(mech(n));
        assertFalse(json, json.contains("color"));
        assertFalse(json, json.contains("weight"));
        assertTrue(json, json.contains("\"units\":\"in\""));
    }

    @Test
    public void nonFiniteStructureNumbersAreDrawnAsZero() {
        String n = fresh("Inf");
        KineticMechanismView v = Kinetic.mechanismView(n, 10, 10);
        v.root("R", NaN, Double.POSITIVE_INFINITY).ligament("L", NaN, Double.NEGATIVE_INFINITY);
        v.send();
        assertTrue(Json.write(mech(n)).contains("\"x\":0,\"y\":0"));
        assertTrue(Json.write(mech(n)).contains("\"len\":0,\"ang\":0,\"type\":\"ligament\""));
    }

    @Test
    public void nullNameAndEmptyViewNeverThrow() {
        KineticMechanismView v = Kinetic.mechanismView(null, 10, 10);
        assertNull(v.name());
        v.root("R", 0, 0).ligament("L", 1, 0).length(2);
        v.send();
        assertNotNull(v.toString());

        String n = fresh("Empty");
        Kinetic.mechanismView(n, 10, 10).send();
        assertEquals(0, state(n).length);
        assertTrue(Json.write(mech(n)).endsWith("\"nodes\":[]}"));
    }

    // ------------------------------------------------------------------------------------------------ competition

    @Test
    public void competitionModePublishesNothing() {
        String n = fresh("Comp");
        Kinetic.competitionMode(true);
        KineticMechanismView v = Kinetic.mechanismView(n, 24, 40);
        KineticMechanismView.Ligament l = v.root("Base", 12, 2).ligament("Stage", 6, 90);
        KineticMechanismView.Wheel w = l.wheel("Roller", 1);
        l.length(10).angle(80).targetLength(12).targetAngle(90);
        w.speed(100).targetSpeed(120);
        v.send();
        assertNull(store().get(n + "/State"));

        // after competition mode the stored values and the structure go out with the next send
        Kinetic.competitionMode(false);
        v.send();
        assertArrayEquals(new double[]{10, 80, 12, 90, 100, NaN, 120, NaN}, state(n), 0);
        assertEquals(3, ((List<?>) mech(n).get("nodes")).size());
    }

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    /** Bytes allocated by the best of three runs of n loops (a JIT recompilation can allocate a little in one run). */
    private static long allocated(com.sun.management.ThreadMXBean bean, Runnable loop, int n) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) loop.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < n; i++) loop.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void perLoopCallsAllocateNothing() {
        final com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);

        // competition mode: changing values, nothing published, nothing allocated
        final KineticMechanismView comp = Kinetic.mechanismView(fresh("AllocComp"), 24, 40);
        final KineticMechanismView.Ligament stage = comp.root("Base", 12, 2).ligament("Stage", 6, 90).minLength(6);
        final KineticMechanismView.Ligament wrist = stage.ligament("Wrist", 8, -90);
        final KineticMechanismView.Wheel roller = wrist.wheel("Roller", 1);
        final int[] n = {0};
        Kinetic.competitionMode(true);
        long used;
        try {
            used = allocated(bean, new Runnable() {
                @Override
                public void run() {
                    int i = n[0]++;
                    stage.length(6 + (i % 300) * 0.1).targetLength(30);
                    wrist.angle(-90 + i % 180).targetAngle(0);
                    roller.speed(i % 1000).targetSpeed(800);
                    comp.send();
                }
            }, 100000);
        } finally {
            Kinetic.competitionMode(false);
        }
        assertTrue("100 000 competition loops allocated " + used + " bytes", used < 1024);

        // publishing: a view holding still (the same values, rebuilt the same way each loop) allocates nothing
        final KineticMechanismView hold = Kinetic.mechanismView(fresh("AllocHold"), 24, 40);
        hold.root("Base", 12, 2).ligament("Stage", 6, 90).length(12).targetLength(12);
        hold.send();
        used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                hold.root("Base", 12, 2).ligament("Stage", 6, 90).length(12).targetLength(12);
                hold.send();
            }
        }, 100000);
        assertTrue("100 000 holding loops allocated " + used + " bytes", used < 1024);
    }
}
