package com.kinetic.adapt;

import com.kinetic.adapt.fakes.dash.CanvasOp;
import com.kinetic.adapt.fakes.dash.TelemetryPacket;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * The FTC Dashboard field overlay mirror (INTEROP-SPEC §4.3) against fakes with FTC Dashboard's private member names: an
 * op-type enum whose constant names differ from the JSON names (read through an annotation named SerializedName, one
 * constant without it), the DEFAULT_FIELD prefix, the 100 ms rate, the 2,000-op cap, the frame overload, and the counter
 * seam that shows nothing is converted or allocated for an unchanged drawing within the 100 ms window. Each test uses its
 * own prefix; the clock is the adapter's test seam.
 */
public class KineticOverlayTest {
    private static final double EPS = 1e-9;
    private static final long MS = 1000000L;

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
        KineticAdapters.overlayTestNowNs = 1000 * MS;
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticAdapters.overlayTestNowNs = Long.MIN_VALUE;
        KineticCore.get().setLogSink(null);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static void advanceMs(long ms) {
        KineticAdapters.overlayTestNowNs += ms * MS;
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) {
                if (l.contains(text)) n++;
            }
        }
        return n;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> overlay(String group) {
        Topic t = store().get("Field/" + group + "/Overlay");
        assertNotNull("Field/" + group + "/Overlay", t);
        Object v = t.value();
        assertTrue("a JSON value", v instanceof Json.Raw);
        return Json.parseObject(((Json.Raw) v).json);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> canvas(String group) {
        return (List<Map<String, Object>>) overlay(group).get("canvas");
    }

    private static double num(Map<String, Object> op, String k) {
        Object v = op.get(k);
        assertTrue(k + " is a number in " + op, v instanceof Number);
        return ((Number) v).doubleValue();
    }

    @SuppressWarnings("unchecked")
    private static double[] nums(Map<String, Object> op, String k) {
        List<Object> l = (List<Object>) op.get(k);
        double[] a = new double[l.size()];
        for (int i = 0; i < a.length; i++) a[i] = ((Number) l.get(i)).doubleValue();
        return a;
    }

    private static TelemetryPacket circlePacket(double r) {
        TelemetryPacket p = new TelemetryPacket();
        p.fieldOverlay().strokeCircle(1, 2, r);
        return p;
    }

    // ------------------------------------------------------------------------------------------------ op types

    @Test
    public void everyOpTypeIsMirroredWithItsJsonName() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.fieldOverlay()
                .strokeCircle(1, 2, 3)
                .fillPolygon(new double[]{0, 10, 10}, new double[]{0, 0, 10})
                .strokePolyline(new double[]{-1, 1}, new double[]{2, -2})
                .setStroke("#3F51B5")
                .setFill("#ff000080")
                .setStrokeWidth(3)
                .setAlpha(0.5)
                .setTranslation(4, 5)
                .setRotation(0.25)
                .setScale(2, 3)
                .fillText("Hi \"there\"", 6, 7, "16px sans-serif", 0.5, true)
                .add(new CanvasOp.Image("/dash/robot.png", 0, 0, 18, 18, 0, 9, 9, false))
                .add(new CanvasOp.Grid(-72, -72, 144, 144, 4, 5, 0.1, 1, 2, true))
                .strokeSpline(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
                .add(new CanvasOp.Blink(2));
        KineticAdapters.ftcDashboardPacket(p, "OvAll");

        Topic t = store().get("Field/OvAll/Overlay");
        assertNotNull(t);
        assertEquals("field", t.kind());
        assertEquals(Topic.JSON, t.type());
        assertEquals("fieldOverlay", t.meta().get("role"));
        assertEquals("OvAll", t.meta().get("group"));
        Map<String, Object> v = overlay("OvAll");
        assertEquals("ftc", v.get("frame"));
        assertEquals(Collections.emptyList(), v.get("ops"));

        List<Map<String, Object>> c = canvas("OvAll");
        String[] types = {"circle", "polygon", "polyline", "stroke", "fill", "strokeWidth", "alpha", "translate",
                "rotation", "scale", "text", "grid", "spline"};
        assertEquals("13 ops: the image and the unknown type are skipped", types.length, c.size());
        for (int i = 0; i < types.length; i++) assertEquals(types[i], c.get(i).get("type"));

        Map<String, Object> circle = c.get(0);
        assertEquals(1, num(circle, "x"), EPS);
        assertEquals(2, num(circle, "y"), EPS);
        assertEquals(3, num(circle, "radius"), EPS);
        assertEquals(Boolean.TRUE, circle.get("stroke"));

        Map<String, Object> poly = c.get(1);
        assertEquals(Boolean.FALSE, poly.get("stroke"));
        assertEquals(10, nums(poly, "xPoints")[2], EPS);
        assertEquals(10, nums(poly, "yPoints")[2], EPS);

        assertEquals(2, nums(c.get(2), "xPoints").length);
        assertEquals(-2, nums(c.get(2), "yPoints")[1], EPS);
        assertEquals("#3F51B5", c.get(3).get("color"));
        assertEquals("#ff000080", c.get(4).get("color"));
        assertEquals(3, num(c.get(5), "width"), EPS);
        assertEquals(0.5, num(c.get(6), "alpha"), EPS);
        assertEquals(4, num(c.get(7), "x"), EPS);
        assertEquals(5, num(c.get(7), "y"), EPS);
        assertEquals(0.25, num(c.get(8), "rotation"), EPS);
        assertEquals(2, num(c.get(9), "scaleX"), EPS);
        assertEquals(3, num(c.get(9), "scaleY"), EPS);

        Map<String, Object> text = c.get(10);
        assertEquals("Hi \"there\"", text.get("text"));
        assertEquals(6, num(text, "x"), EPS);
        assertEquals(7, num(text, "y"), EPS);
        assertEquals("16px sans-serif", text.get("font"));
        assertEquals(0.5, num(text, "theta"), EPS);
        assertEquals(Boolean.FALSE, text.get("stroke"));
        assertEquals(Boolean.TRUE, text.get("usePageFrame"));

        Map<String, Object> grid = c.get(11);
        assertEquals(-72, num(grid, "x"), EPS);
        assertEquals(144, num(grid, "height"), EPS);
        assertEquals(4, num(grid, "numTicksX"), EPS);
        assertEquals(5, num(grid, "numTicksY"), EPS);
        assertEquals(0.1, num(grid, "theta"), EPS);
        assertEquals(1, num(grid, "pivotX"), EPS);
        assertEquals(2, num(grid, "pivotY"), EPS);
        assertEquals(Boolean.TRUE, grid.get("usePageFrame"));

        Map<String, Object> spline = c.get(12);
        String[] sk = {"ax", "bx", "cx", "dx", "ex", "fx", "ay", "by", "cy", "dy", "ey", "fy"};
        for (int i = 0; i < sk.length; i++) assertEquals(sk[i], i + 1, num(spline, sk[i]), EPS);

        assertEquals(1, logsContaining("of type BLINK are not supported"));
        assertEquals(1, logsContaining("field overlay images are skipped"));
        advanceMs(150);
        KineticAdapters.ftcDashboardPacket(p, "OvAll");
        assertEquals("an unknown type is logged once", 1, logsContaining("of type BLINK are not supported"));
        assertEquals(1, logsContaining("field overlay images are skipped"));
    }

    @Test
    public void typesAreMatchedBySerializedNameThenByNameWithoutUnderscores() {
        TelemetryPacket p = new TelemetryPacket(false);
        // STROKE_WIDTH carries SerializedName("strokeWidth"); POLY_LINE has no annotation; ROUND is "circle"
        p.fieldOverlay().setStrokeWidth(2).strokePolyline(new double[]{0, 1}, new double[]{0, 1}).fillCircle(0, 0, 1);
        KineticAdapters.ftcDashboardPacket(p, "OvNames");
        List<Map<String, Object>> c = canvas("OvNames");
        assertEquals("strokeWidth", c.get(0).get("type"));
        assertEquals("polyline", c.get(1).get("type"));
        assertEquals("circle", c.get(2).get("type"));
        assertEquals(Boolean.FALSE, c.get(2).get("stroke"));
    }

    // ------------------------------------------------------------------------------------------------ default field

    @Test
    public void theDefaultFieldIsDroppedAndFieldOpsComeFirst() {
        TelemetryPacket p = new TelemetryPacket();
        p.field().setStroke("#00ff00");
        p.fieldOverlay().strokeCircle(0, 0, 9);
        KineticAdapters.ftcDashboardPacket(p, "OvDefault");
        List<Map<String, Object>> c = canvas("OvDefault");
        assertEquals(2, c.size());
        assertEquals("stroke", c.get(0).get("type"));
        assertEquals("circle", c.get(1).get("type"));
        assertEquals("the default field's image is dropped silently", 0, logsContaining("images are skipped"));

        TelemetryPacket onlyDefault = new TelemetryPacket();
        KineticAdapters.ftcDashboardPacket(onlyDefault, "OvDefaultOnly");
        assertNull("only the default field: nothing to draw", store().get("Field/OvDefaultOnly/Overlay"));
    }

    @Test
    public void aDrawingThatOnlyLooksLikeTheDefaultFieldIsKept() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.fieldOverlay().setAlpha(0.4).drawImage("/dash/mine.png", 0, 0, 10, 10).setAlpha(1.0)
                .drawGrid(0, 0, 144, 144, 6, 6);
        KineticAdapters.ftcDashboardPacket(p, "OvLookalike");
        List<Map<String, Object>> c = canvas("OvLookalike");
        assertEquals("alpha, alpha, and grid stay; the image is skipped", 3, c.size());
        assertEquals(0.4, num(c.get(0), "alpha"), EPS);
        assertEquals("grid", c.get(2).get("type"));
        assertEquals(1, logsContaining("images are skipped"));
    }

    // ------------------------------------------------------------------------------------------------ rate, empty, cap

    @Test
    public void emptyOverlaysAreIgnoredSoTheLastDrawingStays() {
        KineticAdapters.ftcDashboardPacket(circlePacket(4), "OvEmpty");
        assertEquals(4, num(canvas("OvEmpty").get(0), "radius"), EPS);
        advanceMs(150);
        KineticAdapters.ftcDashboardPacket(new TelemetryPacket(), "OvEmpty");
        KineticAdapters.ftcDashboardPacket(new TelemetryPacket(false), "OvEmpty");
        assertEquals(4, num(canvas("OvEmpty").get(0), "radius"), EPS);
        // an ignored empty drawing does not start the 100 ms window
        KineticAdapters.ftcDashboardPacket(circlePacket(5), "OvEmpty");
        assertEquals(5, num(canvas("OvEmpty").get(0), "radius"), EPS);
    }

    @Test
    public void theDrawingIsConvertedAtMostEvery100Ms() {
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvRate");
        assertEquals(1, num(canvas("OvRate").get(0), "radius"), EPS);
        KineticAdapters.ftcDashboardPacket(circlePacket(2), "OvRate");
        advanceMs(99);
        KineticAdapters.ftcDashboardPacket(circlePacket(3), "OvRate");
        assertEquals("within 100 ms the first drawing stays", 1, num(canvas("OvRate").get(0), "radius"), EPS);
        advanceMs(1);
        KineticAdapters.ftcDashboardPacket(circlePacket(4), "OvRate");
        assertEquals(4, num(canvas("OvRate").get(0), "radius"), EPS);
        // the window is per prefix
        KineticAdapters.ftcDashboardPacket(circlePacket(6), "OvRateOther");
        assertEquals(6, num(canvas("OvRateOther").get(0), "radius"), EPS);
    }

    @Test
    public void anUnchangedDrawingCostsNothingWithinTheWindowAndIsNotRepublished() {
        TelemetryPacket p = circlePacket(7);
        p.fieldOverlay().setStroke("#123456").strokeText("t", 1.25, 2.5, "x", 0, false);
        KineticAdapters.ftcDashboardPacket(p, "OvCost");
        int conv = KineticAdapters.overlayConversions;
        int pub = KineticAdapters.overlayPublishes;
        Object value = store().get("Field/OvCost/Overlay").value();
        for (int i = 0; i < 1000; i++) {
            if (i % 100 == 0) advanceMs(9); // 90 ms in all
            KineticAdapters.ftcDashboardPacket(p, "OvCost");
        }
        advanceMs(9); // 99 ms: still inside the window
        KineticAdapters.ftcDashboardPacket(p, "OvCost");
        assertEquals("nothing converted within the window", conv, KineticAdapters.overlayConversions);
        assertEquals("nothing published within the window", pub, KineticAdapters.overlayPublishes);

        advanceMs(1);
        KineticAdapters.ftcDashboardPacket(p, "OvCost");
        assertEquals("converted once after the window", conv + 1, KineticAdapters.overlayConversions);
        assertEquals("an unchanged drawing is not published again", pub, KineticAdapters.overlayPublishes);
        assertSame(value, store().get("Field/OvCost/Overlay").value());

        advanceMs(100);
        p.fieldOverlay().fillCircle(0, 0, 1);
        KineticAdapters.ftcDashboardPacket(p, "OvCost");
        assertEquals(pub + 1, KineticAdapters.overlayPublishes);
        assertEquals(4, canvas("OvCost").size());
    }

    @Test
    public void atMost2000OpsAreKeptAndTheRestLoggedOnce() {
        TelemetryPacket p = new TelemetryPacket();
        for (int i = 0; i < 2100; i++) p.fieldOverlay().strokeCircle(i, 0, 1);
        KineticAdapters.ftcDashboardPacket(p, "OvCap");
        List<Map<String, Object>> c = canvas("OvCap");
        assertEquals(KineticAdapters.OVERLAY_MAX_OPS, c.size());
        assertEquals(1999, num(c.get(1999), "x"), EPS);
        assertEquals(1, logsContaining("has more than 2,000 operations"));
        advanceMs(150);
        KineticAdapters.ftcDashboardPacket(p, "OvCap");
        assertEquals(1, logsContaining("has more than 2,000 operations"));
    }

    // ------------------------------------------------------------------------------------------------ frame and names

    @Test
    public void theFrameOverloadSetsTheDrawingsFrame() {
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvPedro", "pedro");
        assertEquals("pedro", overlay("OvPedro").get("frame"));
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvFtc", "FTC");
        assertEquals("ftc", overlay("OvFtc").get("frame"));
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvTwoArgs");
        assertEquals("ftc", overlay("OvTwoArgs").get("frame"));
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvOdd", "meters");
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvOdd2", "meters");
        assertEquals("ftc", overlay("OvOdd").get("frame"));
        assertEquals(1, logsContaining("the frame must be"));
    }

    @Test
    public void theTopicIsNamedByThePrefixOrDash() {
        KineticAdapters.ftcDashboardPacket(circlePacket(1));
        Topic dash = store().get("Field/Dash/Overlay");
        assertNotNull(dash);
        assertEquals("Dash", dash.meta().get("group"));

        KineticAdapters.ftcDashboardPacket(circlePacket(1), "OvSlash/");
        assertEquals("OvSlash", store().get("Field/OvSlash/Overlay").meta().get("group"));
        KineticAdapters.ftcDashboardPacket(circlePacket(1), "Ov/Nested");
        assertEquals("Ov/Nested", store().get("Field/Ov/Nested/Overlay").meta().get("group"));
    }

    @Test
    public void valuesAndLogLinesAreStillMirroredNextToTheDrawing() {
        TelemetryPacket p = circlePacket(2);
        p.put("speed", 3.5);
        p.addLine("ready");
        KineticAdapters.ftcDashboardPacket(p, "OvMixed");
        assertEquals(3.5, (Double) store().get("OvMixed/speed").value(), EPS);
        assertEquals(1, logsContaining("ready"));
        assertEquals(1, canvas("OvMixed").size());
    }

    /** A circle op from an FTC Dashboard version without {@code radius} or {@code stroke}. */
    @SuppressWarnings("unused")
    private static final class OldCircle {
        private final com.kinetic.adapt.fakes.dash.OpType type = com.kinetic.adapt.fakes.dash.OpType.ROUND;
        private final double x = 3, y = 4;
    }

    @Test
    public void missingOpFieldsAreSentAsDefaultsAndLoggedOnce() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.fieldOverlay().add(new OldCircle()).add(new OldCircle());
        KineticAdapters.ftcDashboardPacket(p, "OvMissing");
        List<Map<String, Object>> c = canvas("OvMissing");
        assertEquals(2, c.size());
        assertEquals("circle", c.get(0).get("type"));
        assertEquals(3, num(c.get(0), "x"), EPS);
        assertEquals(0, num(c.get(0), "radius"), EPS);
        assertEquals(Boolean.FALSE, c.get(0).get("stroke"));
        assertEquals(1, logsContaining("are missing radius, stroke"));
    }

    @Test
    public void anUnreadableOpIsSkippedAndTheRestIsDrawn() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.fieldOverlay().strokeLine(0, 0, 1, 1).strokeCircle(0, 0, 2);
        KineticAdapters.ftcDashboardPacket(p, "OvUnreadable");
        List<Map<String, Object>> c = canvas("OvUnreadable");
        assertEquals(1, c.size());
        assertEquals("circle", c.get(0).get("type"));
        assertEquals(1, logsContaining("have no type field"));
    }
}
