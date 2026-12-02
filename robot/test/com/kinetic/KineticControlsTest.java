package com.kinetic;

import com.kinetic.core.GamepadTestSupport;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Kinetic.controls: control names against the shared fixture, the published map, limits, and competition mode. */
public class KineticControlsTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
        Kinetic.clearControls();
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        Kinetic.clearControls();
        KineticTestSupport.reset();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    /** The published map of a name, parsed. */
    private static Map<String, Object> published(String name) {
        Object v = store().get("Kinetic/Controls/" + name).value();
        assertTrue(v instanceof Json.Raw);
        return Json.parseObject(((Json.Raw) v).json);
    }

    private static List<Object> bindings(String name) {
        return list(published(name).get("bindings"));
    }

    private static Map<String, Object> drain() {
        return GamepadTestSupport.drainValues(store());
    }

    // ------------------------------------------------------------------------------------------------ names

    @Test
    public void normalizeMatchesTheFixture() throws Exception {
        Map<String, Object> fx = GamepadTestSupport.fixtureJson("control-ids.json");
        assertEquals(list(fx.get("ids")), KineticControls.IDS);
        List<Object> cases = list(fx.get("cases"));
        assertTrue(cases.size() > 50);
        for (Object o : cases) {
            Map<String, Object> c = map(o);
            assertEquals("normalize(\"" + c.get("in") + "\")", c.get("id"), KineticControls.normalize((String) c.get("in")));
        }
        for (Object o : list(fx.get("unknown"))) {
            Map<String, Object> c = map(o);
            assertEquals("unknown kept verbatim", c.get("id"), KineticControls.normalize((String) c.get("in")));
        }
        for (Object o : list(fx.get("combos"))) {
            Map<String, Object> c = map(o);
            String in = (String) c.get("in");
            String[] parts = KineticControls.parse(in);
            assertNotNull(in, parts);
            assertEquals(in, c.get("control"), parts[parts.length - 1]);
            assertEquals(in, list(c.get("with")), Arrays.asList(Arrays.copyOf(parts, parts.length - 1)));
        }
        assertEquals("left_bumper+a", KineticControls.normalize("lb + Cross"));
    }

    @Test
    public void normalizeOfBlankIsNull() {
        assertNull(KineticControls.normalize(null));
        assertNull(KineticControls.normalize(""));
        assertNull(KineticControls.normalize("   "));
        assertNull(KineticControls.normalize("lb+"));
        assertNull(KineticControls.normalize("+a"));
    }

    // ------------------------------------------------------------------------------------------------ the map

    @Test
    public void jsonShapeIsAControlMapValue() {
        Kinetic.controls("TeleOp")
                .driver("ls", "Drive")
                .driver("Left Bumper + Cross", "Slow shot").hold().note("  Only when lined up  ")
                .operator("dpad_up", "Arm up").initOnly()
                .bind(2, "Paddle 1", "Climb").toggle();
        Map<String, Object> m = published("TeleOp");
        assertEquals(Arrays.asList("v", "name", "opMode", "bindings"), Arrays.asList(m.keySet().toArray()));
        assertEquals(1L, m.get("v"));
        assertEquals("TeleOp", m.get("name"));
        assertEquals("TeleOp", m.get("opMode"));
        List<Object> b = list(m.get("bindings"));
        assertEquals(4, b.size());

        Map<String, Object> drive = map(b.get(0));
        assertEquals(Arrays.asList("pad", "control", "action", "mode"), Arrays.asList(drive.keySet().toArray()));
        assertEquals(1L, drive.get("pad"));
        assertEquals("left_stick", drive.get("control"));
        assertEquals("Drive", drive.get("action"));
        assertEquals("axis", drive.get("mode"));

        Map<String, Object> shot = map(b.get(1));
        assertEquals("a", shot.get("control"));
        assertEquals(Collections.singletonList("left_bumper"), shot.get("with"));
        assertEquals("hold", shot.get("mode"));
        assertEquals("Only when lined up", shot.get("note"));
        assertFalse(shot.containsKey("initOnly"));

        Map<String, Object> arm = map(b.get(2));
        assertEquals(2L, arm.get("pad"));
        assertEquals("press", arm.get("mode"));
        assertEquals(Boolean.TRUE, arm.get("initOnly"));

        Map<String, Object> climb = map(b.get(3));
        assertEquals("Paddle 1", climb.get("control"));
        assertEquals("toggle", climb.get("mode"));

        assertEquals("controlMap", meta("Kinetic/Controls/TeleOp", "role"));
        assertEquals("TeleOp", meta("Kinetic/Controls/TeleOp", "label"));
    }

    @Test
    public void defaultsNamesAndOpMode() {
        assertSame(Kinetic.controls("Default"), Kinetic.controls());
        assertSame(Kinetic.controls(), Kinetic.controls(null));
        assertSame(Kinetic.controls("Auto"), Kinetic.controls(" Auto "));
        Kinetic.controls().driver("right_stick_x", "Turn").driver("rt", "Shoot").driver("touchpad", "Mode");
        List<Object> b = bindings("Default");
        assertEquals("axis", map(b.get(0)).get("mode"));
        assertEquals("press", map(b.get(1)).get("mode"));
        assertEquals("right_trigger", map(b.get(1)).get("control"));
        assertEquals("press", map(b.get(2)).get("mode"));

        Kinetic.controls().opMode("Main TeleOp");
        assertEquals("Main TeleOp", published("Default").get("opMode"));
        Kinetic.controls().opMode(null);
        assertEquals("Default", published("Default").get("opMode"));

        Kinetic.controls().driver("a", "Grab").mode("Toggle");
        assertEquals("toggle", map(bindings("Default").get(3)).get("mode"));
        Kinetic.controls().driver("b", "Odd").mode("sometimes");
        assertEquals("other", map(bindings("Default").get(4)).get("mode"));

        Kinetic.controls("Arm/Wrist").driver("a", "Grab");
        assertNotNull("a slash stays one topic level", store().get("Kinetic/Controls/Arm" + KineticCore.DIVISION_SLASH
                + "Wrist"));
        assertEquals("Arm/Wrist", meta("Kinetic/Controls/Arm" + KineticCore.DIVISION_SLASH + "Wrist", "label"));
    }

    @Test
    public void sameKeyReplacesInPlace() {
        KineticControls c = Kinetic.controls("Replace");
        c.driver("a", "Shoot").hold().driver("b", "Intake").driver("lb+a", "Slow shot").operator("a", "Grab");
        c.driver("A", "Shoot faster");
        List<Object> b = bindings("Replace");
        assertEquals(4, b.size());
        assertEquals("Shoot faster", map(b.get(0)).get("action"));
        assertEquals("the replacement starts with the default mode", "press", map(b.get(0)).get("mode"));
        assertEquals("Slow shot", map(b.get(2)).get("action"));
        assertEquals("Grab", map(b.get(3)).get("action"));
        c.driver("l1 + cross", "Same combo").driver("rb+lb+a", "Both");
        assertEquals(5, bindings("Replace").size()); // "a with lb" replaced, "a with lb and rb" added
        assertEquals("Same combo", map(bindings("Replace").get(2)).get("action"));
        c.driver("lb+rb+a", "Both, any order");
        assertEquals(5, bindings("Replace").size());
        c.driver("cross+l1", "Bumper with cross held");
        assertEquals("a different control (lb with a held) is a new binding", 6, bindings("Replace").size());
        c.clear();
        assertEquals(0, bindings("Replace").size());
    }

    @Test
    public void identicalReInitSendsNothing() {
        declareTeleOp("ReInit");
        assertTrue(drain().containsKey("Kinetic/Controls/ReInit"));
        declareTeleOp("ReInit");
        declareTeleOp("ReInit");
        assertFalse("an identical map sends nothing", drain().containsKey("Kinetic/Controls/ReInit"));

        // the same binding with other modifiers waits for the next call, lookup, or broadcaster cycle
        Kinetic.controls("ReInit").driver("a", "Shoot").toggle();
        Kinetic.flushControls();
        Map<String, Object> v = drain();
        assertTrue(v.containsKey("Kinetic/Controls/ReInit"));
        Map<String, Object> shoot = map(bindings("ReInit").get(1));
        assertEquals("toggle", shoot.get("mode"));
        assertFalse("the replacement dropped the old note", shoot.containsKey("note"));
        assertEquals(3, bindings("ReInit").size());
    }

    @Test
    public void aWaitingChangeIsPublishedByTheNextBinding() {
        Kinetic.controls("Next").driver("a", "Shoot").hold().driver("b", "Intake");
        Kinetic.controls("Next").driver("a", "Shoot").driver("y", "New");
        List<Object> b = bindings("Next");
        assertEquals(3, b.size());
        assertEquals("press", map(b.get(0)).get("mode"));
    }

    @Test
    public void theBroadcasterRunsCycleHooks() throws Exception {
        KineticCore core = new KineticCore();
        final java.util.concurrent.CountDownLatch ran = new java.util.concurrent.CountDownLatch(3);
        Runnable hook = new Runnable() {
            @Override
            public void run() {
                ran.countDown();
            }
        };
        core.addCycleHook(hook);
        core.addCycleHook(hook);
        core.addCycleHook(new Runnable() {
            @Override
            public void run() {
                throw new IllegalStateException("ignored");
            }
        });
        java.io.File dir = java.nio.file.Files.createTempDirectory("kinetic-hooks").toFile();
        try {
            core.start(0, dir);
            assertTrue("hooks run every cycle", ran.await(5, java.util.concurrent.TimeUnit.SECONDS));
        } finally {
            core.stop();
        }
    }

    private static void declareTeleOp(String name) {
        Kinetic.controls(name)
                .driver("left_stick", "Drive")
                .driver("a", "Shoot").hold().note("When up to speed")
                .operator("dpad_up", "Arm up");
    }

    @Test
    public void aWaitingReplacementIsPublishedOnTheNextLookup() {
        Kinetic.controls("Wait").driver("a", "Shoot").hold();
        Kinetic.controls("Wait").driver("a", "Shoot"); // same action, no hold this time: waits for modifiers
        assertEquals("hold", map(bindings("Wait").get(0)).get("mode"));
        Kinetic.controls("Wait");
        assertEquals("press", map(bindings("Wait").get(0)).get("mode"));
    }

    @Test
    public void modifiersWithoutABindingAreIgnored() {
        Kinetic.controls("Empty").hold().note("x").initOnly();
        assertNull(store().get("Kinetic/Controls/Empty"));
        Kinetic.controls("Empty").driver("", "Nothing").hold();
        Kinetic.controls("Empty").driver("a", "  ").hold();
        Kinetic.controls("Empty").bind(3, "a", "Third pad").hold();
        Kinetic.controls("Empty").driver(null, null);
        assertNull("nothing valid was declared", store().get("Kinetic/Controls/Empty"));
    }

    @Test
    public void modifiersOfARefusedBindingAreDroppedQuietly() {
        final List<String> logs = Collections.synchronizedList(new ArrayList<String>());
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
        try {
            Kinetic.controls("Refused").driver("", "Nothing").hold().note("x");
            int bindFailures = 0, misuse = 0;
            for (String l : logs) {
                if (l.contains("controls.bind(Refused)")) bindFailures++;
                if (l.contains("needs a driver()")) misuse++;
            }
            assertEquals(logs.toString(), 1, bindFailures);
            assertEquals("no second, misleading warning for its modifiers", 0, misuse);
            Kinetic.controls("Refused").clear().hold();
            boolean warned = false;
            for (String l : logs) warned |= l.contains("controls.mode(Refused)") && l.contains("needs a driver()");
            assertTrue("a modifier with no binding at all is still reported", warned);
        } finally {
            KineticCore.get().setLogSink(null);
        }
    }

    // ------------------------------------------------------------------------------------------------ limits

    @Test
    public void textLimitsCutLongActionsAndNotes() {
        StringBuilder longText = new StringBuilder();
        for (int i = 0; i < 300; i++) longText.append((char) ('a' + i % 26));
        Kinetic.controls("Long").driver("a", longText.toString()).note(longText.toString());
        Map<String, Object> b = map(bindings("Long").get(0));
        assertEquals(KineticControls.MAX_ACTION, ((String) b.get("action")).length());
        assertEquals(KineticControls.MAX_NOTE, ((String) b.get("note")).length());
    }

    @Test
    public void atMost64BindingsPerMap() {
        KineticControls c = Kinetic.controls("Many");
        for (int i = 0; i < 70; i++) c.bind(1 + i % 2, "Paddle " + i, "Action " + i);
        assertEquals(KineticControls.MAX_BINDINGS, bindings("Many").size());
        c.driver("Paddle 0", "Still replaceable");
        assertEquals("Still replaceable", map(bindings("Many").get(0)).get("action"));
    }

    @Test
    public void atMost32Maps() {
        for (int i = 0; i < KineticControls.MAX_MAPS; i++) Kinetic.controls("Map " + i).driver("a", "A");
        KineticControls extra = Kinetic.controls("One too many");
        assertEquals("One too many", extra.name());
        extra.driver("a", "Ignored").hold();
        assertNull(store().get("Kinetic/Controls/One too many"));
        assertNotNull(store().get("Kinetic/Controls/Map 31"));
        assertSame("existing maps still work", Kinetic.controls("Map 0"), Kinetic.controls("Map 0"));
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    @Test
    public void noOpInCompetitionModeEvenWhenCachedBefore() {
        KineticControls c = Kinetic.controls("Comp");
        c.driver("a", "Shoot");
        drain();
        Kinetic.competitionMode(true);
        c.driver("b", "Intake").hold().note("x").initOnly().opMode("Other").operator("y", "Climb").clear();
        Kinetic.controls("Comp").driver("x", "Spin");
        Kinetic.controls("New in competition").driver("a", "A");
        assertFalse("nothing published in competition mode", drain().containsKey("Kinetic/Controls/Comp"));
        assertNull(store().get("Kinetic/Controls/New in competition"));
        assertEquals(1, bindings("Comp").size());

        Kinetic.competitionMode(false);
        c.operator("dpad_down", "Arm down");
        List<Object> b = bindings("Comp");
        assertEquals("the whole map is published again", 2, b.size());
        assertEquals("Shoot", map(b.get(0)).get("action"));
        assertEquals("Arm down", map(b.get(1)).get("action"));
        assertEquals("Comp", published("Comp").get("opMode"));
    }
}
