// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.KineticRoles;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * The interop demo (INTEROP-SPEC §7, plan item 10 S2): parts are loaded by class name, a missing part is skipped without
 * an error, a broken part is left out with one log line, and the first part ({@link DemoPacket}) publishes its values
 * and {@code Field/Dash/Overlay} through the real {@code KineticAdapters.ftcDashboardPacket}.
 */
public class InteropDemoTest {
    private static final String TEST = InteropDemoTest.class.getName() + "$";

    private final List<String[]> logs = Collections.synchronizedList(new ArrayList<String[]>());

    // ------------------------------------------------------------------------------------------------ test parts

    /** A well-formed part that counts its calls. */
    public static final class GoodPart {
        static int starts, loops;
        static double lastT = Double.NaN;

        public static void start() {
            starts++;
        }

        public static void loop(double tS) {
            loops++;
            lastT = tS;
        }
    }

    /** A part without {@code loop(double)}. */
    public static final class NoLoopPart {
        static int starts;

        public static void start() {
            starts++;
        }
    }

    /** A part whose {@code start()} throws. */
    public static final class BadStartPart {
        public static void start() {
            throw new IllegalStateException("start failed on purpose");
        }

        public static void loop(double tS) {
        }
    }

    /** A part whose {@code loop} throws every time. */
    public static final class BadLoopPart {
        static int loops;

        public static void start() {
        }

        public static void loop(double tS) {
            loops++;
            throw new IllegalStateException("loop failed on purpose");
        }
    }

    @Before
    public void setUp() {
        GoodPart.starts = 0;
        GoodPart.loops = 0;
        GoodPart.lastT = Double.NaN;
        NoLoopPart.starts = 0;
        BadLoopPart.loops = 0;
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(new String[]{level, src, msg});
            }
        });
    }

    @After
    public void tearDown() {
        InteropDemo.stop();
        KineticCore.get().setLogSink(null);
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String[] l : logs) {
                if (l[2].contains(text)) n++;
            }
        }
        return n;
    }

    private static Topic topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    // ------------------------------------------------------------------------------------------------ loader

    @Test
    public void thePartListIsTheSevenNamesInStartOrder() {
        assertEquals(Arrays.asList("DemoPacket", "DemoRoadRunner", "DemoParams", "DemoFtcLib", "DemoScheduler",
                "DemoCommands", "DemoNextFtc"), Arrays.asList(InteropDemo.PARTS));
    }

    @Test
    public void partsAreLoadedByNameAndMissingOnesAreSkippedQuietly() {
        List<String> started = InteropDemo.start(new String[]{"NoSuchDemoPart", TEST + "GoodPart",
                "com.kinetic.sim.interop.AlsoMissing"});
        assertEquals(Collections.singletonList("GoodPart"), started);
        assertEquals(Collections.singletonList("GoodPart"), InteropDemo.running());
        assertEquals(1, GoodPart.starts);
        assertEquals("a missing class is not an error", 0, logsContaining("Interop demo part"));

        InteropDemo.loop(1.25);
        InteropDemo.loop(1.5);
        assertEquals(2, GoodPart.loops);
        assertEquals(1.5, GoodPart.lastT, 0);
    }

    @Test
    public void theRealPartListStartsEveryCompiledPartAndSkipsTheRest() {
        List<String> started = InteropDemo.start();
        assertTrue("DemoPacket is compiled in: " + started, started.contains("DemoPacket"));
        for (String name : started) {
            assertTrue(name, Arrays.asList(InteropDemo.PARTS).contains(name));
        }
        assertEquals(0, logsContaining("Interop demo part"));
    }

    @Test
    public void aPartWithoutBothMethodsIsLeftOutWithOneLogLine() {
        List<String> started = InteropDemo.start(new String[]{TEST + "NoLoopPart", TEST + "GoodPart"});
        assertEquals(Collections.singletonList("GoodPart"), started);
        assertEquals("start() is not called on a part that cannot loop", 0, NoLoopPart.starts);
        assertEquals(1, logsContaining("Interop demo part NoLoopPart needs public static void start()"));
    }

    @Test
    public void aPartThatFailsToStartIsLeftOut() {
        List<String> started = InteropDemo.start(new String[]{TEST + "BadStartPart", TEST + "GoodPart"});
        assertEquals(Collections.singletonList("GoodPart"), started);
        assertEquals(1, logsContaining("Interop demo part BadStartPart failed to start"));
        assertEquals(1, logsContaining("start failed on purpose"));
    }

    @Test
    public void aPartThatFailsInLoopIsStoppedOnceAndTheOthersKeepRunning() {
        InteropDemo.start(new String[]{TEST + "BadLoopPart", TEST + "GoodPart"});
        assertEquals(Arrays.asList("BadLoopPart", "GoodPart"), InteropDemo.running());
        InteropDemo.loop(0.02);
        InteropDemo.loop(0.04);
        InteropDemo.loop(0.06);
        assertEquals("called once, then left out", 1, BadLoopPart.loops);
        assertEquals(3, GoodPart.loops);
        assertEquals(Collections.singletonList("GoodPart"), InteropDemo.running());
        assertEquals(1, logsContaining("Interop demo part BadLoopPart failed and was stopped"));
    }

    @Test
    public void startingAgainReplacesThePartsStartedBefore() {
        InteropDemo.start(new String[]{TEST + "GoodPart"});
        InteropDemo.start(new String[]{"NoSuchDemoPart"});
        assertTrue(InteropDemo.running().isEmpty());
        InteropDemo.loop(1);
        assertEquals(0, GoodPart.loops);
    }

    // ------------------------------------------------------------------------------------------------ autoTransition

    @Test
    public void oneDemoAutonomousGetsTheAutoTransition() {
        OpModeInfo tele = new OpModeInfo(InteropDemo.THEN_TELEOP, "Competition", "TELEOP", "ANDROID_STUDIO");
        OpModeInfo auto = new OpModeInfo(InteropDemo.AUTO, "Autonomous", "AUTONOMOUS", "ANDROID_STUDIO");
        OpModeInfo other = new OpModeInfo("Other Auto", "", "AUTONOMOUS", "ANDROID_STUDIO");
        List<OpModeInfo> in = Arrays.asList(tele, auto, other);
        List<OpModeInfo> out = InteropDemo.withAutoTransition(in);
        assertEquals(3, out.size());
        assertSame(tele, out.get(0));
        assertSame(other, out.get(2));
        OpModeInfo a = out.get(1);
        assertEquals(InteropDemo.AUTO, a.name);
        assertEquals("Autonomous", a.group);
        assertEquals("AUTONOMOUS", a.flavor);
        assertEquals("ANDROID_STUDIO", a.source);
        assertEquals(InteropDemo.THEN_TELEOP, a.autoTransition);
        assertNull("the input list is not changed", in.get(1).autoTransition);
        StringBuilder sb = new StringBuilder();
        a.writeJson(sb);
        assertTrue(sb.toString(), sb.toString().contains("\"autoTransition\":\"" + InteropDemo.THEN_TELEOP + "\""));
    }

    // ------------------------------------------------------------------------------------------------ DemoPacket

    @Test
    public void thePacketShapesHoldTheFieldPrefixAndTheDrawing() {
        DemoPacket.Packet p = DemoPacket.build(3.0);
        assertEquals("the default field: alpha, image, alpha, grid", 4, p.fieldCanvasSize());
        assertTrue(p.fieldOverlay().size() > 20);
        assertEquals(4, p.dataSize());
        assertEquals(1, p.logSize());
    }

    @Test
    public void theRobotDrivesAFigureEight() {
        double q = DemoPacket.LAP_S / 4;
        assertEquals(0, DemoPacket.poseX(0), 1e-9);
        assertEquals(0, DemoPacket.poseY(0), 1e-9);
        assertEquals(DemoPacket.HALF_W, DemoPacket.poseX(q), 1e-9);
        assertEquals(0, DemoPacket.poseY(q), 1e-9);
        assertEquals(DemoPacket.HALF_H, DemoPacket.poseY(q / 2), 1e-9);
        assertEquals(DemoPacket.poseX(1.3), DemoPacket.poseX(1.3 + DemoPacket.LAP_S), 1e-9);
        // heading at t = 0: moving up and to the right (dx/dt and dy/dt both positive)
        double h = DemoPacket.headingRad(0);
        assertTrue(h > 0 && h < Math.PI / 2);
    }

    @Test
    public void thePacketIsPublishedThroughTheRealAdapter() throws Exception {
        Thread.sleep(120); // past the adapter's 100 ms drawing batch, in case another test drew under Dash just now
        InteropDemo.start(new String[]{"DemoPacket"});
        // lap 7 (a lap no other test uses, so its log line is new), a quarter in: x = HALF_W, y = 0
        double t = 6 * DemoPacket.LAP_S + DemoPacket.LAP_S / 4;
        InteropDemo.loop(t);
        assertEquals(DemoPacket.HALF_W, (Double) topic("Dash/x").value(), 1e-9);
        assertEquals(0.0, (Double) topic("Dash/y").value(), 1e-9);
        assertEquals(7.0, (Double) topic("Dash/lap").value(), 0);
        assertTrue(topic("Dash/heading (deg)").value() instanceof Double);
        assertEquals(1, logsContaining("Interop demo: lap 7 of the figure eight"));

        Topic overlay = topic("Field/Dash/Overlay");
        assertEquals(Topic.JSON, overlay.type());
        assertEquals("field", overlay.kind());
        Map<String, Object> meta = overlay.meta();
        assertEquals(KineticRoles.FIELD_OVERLAY, meta.get("role"));
        assertEquals(DemoPacket.PREFIX, meta.get("group"));
        String json = ((Json.Raw) overlay.value()).json;
        assertTrue(json, json.startsWith("{\"frame\":\"ftc\",\"ops\":[],\"canvas\":["));
        for (String type : new String[]{"circle", "polygon", "polyline", "stroke", "fill", "strokeWidth", "alpha",
                "translate", "rotation", "scale", "text", "grid", "spline"}) {
            assertTrue("operation " + type + " in " + json, json.contains("{\"type\":\"" + type + "\""));
        }
        assertFalse("the default field and its image are dropped", json.contains("\"type\":\"image\""));
        assertFalse("the default field's grid is dropped", json.contains("\"width\":144"));
        assertTrue(json.contains("\"text\":\"Demo robot\""));
        InteropDemo.loop(t + 0.02);
        assertEquals("the same lap logs nothing new", 1, logsContaining("Interop demo: lap"));
    }
}
