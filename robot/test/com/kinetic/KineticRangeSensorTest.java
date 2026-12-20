package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * KineticRangeSensor (PS3 R42, QB-G10): the valid, distanceIn, and reason leaves, the reason passed through exactly as
 * the team gave it, the mount geometry, a drawing made only of existing FieldDraw operations, no resend while nothing
 * changes, and competition mode. Each test uses its own sensor name, since logOnce keys live for the whole process.
 */
public class KineticRangeSensorTest {
    private static final double EPS = 1e-9;
    /** FieldDraw's operations (FieldDrawTest.ALLOWED); the sensor may use only these. */
    private static final Set<String> FIELD_OPS = new HashSet<String>(
            Arrays.asList("circle", "line", "poly", "rect", "text", "robot"));

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + " " + msg);
            }
        });
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        KineticTestSupport.reset();
    }

    private int logCount(String fragment) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) n++;
        }
        return n;
    }

    private static Map<String, Object> drawing(String name) {
        Topic t = store().get("Field/" + name);
        assertNotNull("Field/" + name, t);
        return Json.parseObject(String.valueOf(t.value()));
    }

    @SuppressWarnings("unchecked")
    private static List<Object> ops(String name) {
        List<Object> ops = (List<Object>) drawing(name).get("ops");
        for (Object o : ops) {
            assertTrue("only FieldDraw ops: " + o, FIELD_OPS.contains(((Map<String, Object>) o).get("op")));
        }
        return ops;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> op(List<Object> ops, int i) {
        return (Map<String, Object>) ops.get(i);
    }

    private static double num(Map<String, Object> op, String k) {
        return ((Number) op.get(k)).doubleValue();
    }

    @SuppressWarnings("unchecked")
    private static double[] pts(Map<String, Object> op) {
        List<Object> p = (List<Object>) op.get("pts");
        double[] out = new double[p.size()];
        for (int i = 0; i < out.length; i++) out[i] = ((Number) p.get(i)).doubleValue();
        return out;
    }

    @Test
    public void aReadingPublishesValidDistanceAndAnEmptyReason() {
        new KineticRangeSensor("RsLeaves").reading(12.5).send();
        assertEquals(Boolean.TRUE, value("RsLeaves/valid"));
        assertEquals(12.5, ((Number) value("RsLeaves/distanceIn")).doubleValue(), 0);
        assertEquals("", value("RsLeaves/reason"));
        assertEquals("in", meta("RsLeaves/distanceIn", "units"));
        assertEquals("RsLeaves", meta("RsLeaves/distanceIn", "group"));
        assertEquals("RsLeaves", meta("RsLeaves/valid", "group"));
        assertEquals("RsLeaves", meta("RsLeaves/reason", "group"));
        assertNull("no role: the sensor adds no protocol role", meta("RsLeaves/distanceIn", "role"));
    }

    @Test
    public void aRejectionPublishesTheTeamsReasonExactlyAndKeepsTheLastDistance() {
        KineticRangeSensor s = new KineticRangeSensor("RsReject");
        s.reading(20).send();
        s.reject("Sees the robot's own arm").send();
        assertEquals(Boolean.FALSE, value("RsReject/valid"));
        assertEquals("Sees the robot's own arm", value("RsReject/reason"));
        assertEquals("distanceIn is not republished", 20.0, ((Number) value("RsReject/distanceIn")).doubleValue(), 0);
        assertFalse(s.valid());
        assertTrue(Double.isNaN(s.distanceIn()));
        assertEquals("Sees the robot's own arm", s.reason());

        s.reject(null).send();
        assertEquals("null gives no reason", "", value("RsReject/reason"));
    }

    @Test
    public void mountGeometryPlacesTheSensorAndTheMeasuredPoint() {
        // robot at (10, 20) facing +y; sensor 6 in forward and 2 in left, pointing left (90 deg): it faces -x
        KineticRangeSensor s = new KineticRangeSensor("RsGeom").mount(6, 2, 90);
        s.robotPose(10, 20, Math.PI / 2).reading(10).send();
        assertEquals(-2, s.hitX(), EPS);
        assertEquals(26, s.hitY(), EPS);

        List<Object> ops = ops("RsGeom");
        assertEquals(2, ops.size());
        Map<String, Object> line = op(ops, 0);
        assertEquals("line", line.get("op"));
        assertArrayEquals(new double[]{8, 26, -2, 26}, pts(line), EPS);
        assertNull("a reading is solid", line.get("dash"));
        Map<String, Object> hit = op(ops, 1);
        assertEquals("circle", hit.get("op"));
        assertEquals(-2, num(hit, "x"), EPS);
        assertEquals(26, num(hit, "y"), EPS);
        assertEquals(KineticRangeSensor.HIT_RADIUS_IN, num(hit, "r"), 0);
        assertNull("no color by default", hit.get("color"));
    }

    @Test
    public void defaultMountIsTheRobotPointFacingForward() {
        KineticRangeSensor s = new KineticRangeSensor("RsDefault");
        s.robotPose(0, 0, 0).reading(5).send();
        assertEquals(5, s.hitX(), EPS);
        assertEquals(0, s.hitY(), EPS);
    }

    @Test
    public void aRejectionDrawsADashedMaxRangeRayWithTheReasonAtItsEnd() {
        KineticRangeSensor s = new KineticRangeSensor("RsRay").mount(0, 0, 0).maxRangeIn(48).color("#7cc69a");
        s.robotPose(0, 0, 0).reject("Out of range").send();
        List<Object> ops = ops("RsRay");
        assertEquals(2, ops.size());
        Map<String, Object> line = op(ops, 0);
        assertEquals("line", line.get("op"));
        assertEquals(Boolean.TRUE, line.get("dash"));
        assertArrayEquals(new double[]{0, 0, 48, 0}, pts(line), EPS);
        assertEquals("#7cc69a", line.get("color"));
        Map<String, Object> label = op(ops, 1);
        assertEquals("text", label.get("op"));
        assertEquals("Out of range", label.get("text"));
        assertEquals(48, num(label, "x"), EPS);
        assertEquals(0, num(label, "y"), EPS);
        assertTrue(Double.isNaN(s.hitX()));
    }

    @Test
    public void aRejectionWithoutMaxRangeDrawsOnlyTheReasonAtTheSensor() {
        KineticRangeSensor s = new KineticRangeSensor("RsNoMax").mount(3, 0, 0);
        s.robotPose(1, 1, 0).reject("Noisy").send();
        List<Object> ops = ops("RsNoMax");
        assertEquals(1, ops.size());
        Map<String, Object> label = op(ops, 0);
        assertEquals("text", label.get("op"));
        assertEquals(4, num(label, "x"), EPS);
        assertEquals(1, num(label, "y"), EPS);

        s.reject("").send();
        assertEquals("no reason and no ray: an empty drawing clears the last one", 0, ops("RsNoMax").size());
    }

    @Test
    public void nothingIsDrawnBeforeARobotPose() {
        KineticRangeSensor s = new KineticRangeSensor("RsNoPose");
        s.reading(10).send();
        assertNull(store().get("Field/RsNoPose"));
        assertTrue(Double.isNaN(s.hitX()));
        assertEquals(1, logCount("KineticRangeSensor(RsNoPose): call robotPose"));
        s.reading(11).send();
        assertEquals("logged once", 1, logCount("KineticRangeSensor(RsNoPose): call robotPose"));
    }

    @Test
    public void theDrawingIsResentOnlyWhenItChanges() {
        KineticRangeSensor s = new KineticRangeSensor("RsSame").maxRangeIn(30);
        s.robotPose(5, 5, 0).reading(10).send();
        Object first = store().get("Field/RsSame").value();
        s.robotPose(5, 5, 0).reading(10).send();
        assertSame("unchanged: not resent", first, store().get("Field/RsSame").value());
        s.send();
        assertSame("a loop with nothing staged: not resent", first, store().get("Field/RsSame").value());
        s.mount(0, 0, 0).maxRangeIn(30).color(null).send();
        assertSame("setup repeated with the same values: not resent", first, store().get("Field/RsSame").value());
        s.robotPose(6, 5, 0).send();
        Object moved = store().get("Field/RsSame").value();
        assertNotSame("the robot moved: resent", first, moved);
        s.color("#4a78b5").send();
        Object recolored = store().get("Field/RsSame").value();
        assertNotSame("the color changed: resent", moved, recolored);
        s.mount(2, 0, 0).send();
        assertNotSame("the mount changed: resent", recolored, store().get("Field/RsSame").value());
    }

    @Test
    public void badInputsAreIgnoredAndTheReadingLogsOnce() {
        KineticRangeSensor s = new KineticRangeSensor("RsBad");
        s.robotPose(0, 0, 0).reading(5).send();
        s.reading(Double.NaN).reading(-1).reading(Double.POSITIVE_INFINITY).send();
        assertEquals(1, logCount("KineticRangeSensor(RsBad).reading"));
        assertEquals(5, s.distanceIn(), 0);
        s.robotPose(Double.NaN, 1, 0).send();
        assertEquals("a non-finite pose keeps the last good one", 5, s.hitX(), EPS);
        s.mount(Double.NaN, 0, 0);
        assertEquals(5, s.hitX(), EPS);
    }

    @Test
    public void frameIsPublishedOnTheDrawing() {
        new KineticRangeSensor("RsFrame").frame("ftc").robotPose(0, 0, 0).reading(3).send();
        assertEquals("ftc", drawing("RsFrame").get("frame"));
    }

    @Test
    public void competitionModePublishesNothingButHitStillWorks() {
        Kinetic.competitionMode(true);
        KineticRangeSensor s = new KineticRangeSensor("RsComp");
        s.robotPose(0, 0, 0).reading(7).send();
        assertNull(store().get("RsComp/valid"));
        assertNull(store().get("Field/RsComp"));
        assertEquals(7, s.hitX(), EPS);
    }

    @Test
    public void aNullNamePublishesNothingAndNeverThrows() {
        KineticRangeSensor s = new KineticRangeSensor(null);
        s.robotPose(0, 0, 0).reading(1).send();
        assertNull(store().get("null/valid"));
        assertNull(store().get("Field/null"));
    }
}
