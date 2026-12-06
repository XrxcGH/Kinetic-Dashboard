package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.After;
import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * FieldDraw parity with the protocol's {@code FieldOp} (app/shared/protocol.ts, INTEROP-SPEC §4.4): circle and rect
 * fills, line width and dash, text size, the {@code width} builder default, and that every op carries only the keys its
 * {@code FieldOp} member defines.
 */
public class FieldDrawTest {
    /** The keys each FieldOp member allows (app/shared/protocol.ts). */
    private static final Map<String, Object> ALLOWED = Json.obj(
            "circle", keys("op", "x", "y", "r", "color", "fill", "width"),
            "line", keys("op", "pts", "color", "width", "dash"),
            "poly", keys("op", "pts", "color", "fill", "width"),
            "rect", keys("op", "x", "y", "w", "h", "color", "fill", "width"),
            "text", keys("op", "x", "y", "text", "color", "size"),
            "robot", keys("op", "x", "y", "h", "w", "l", "color"));

    private static Set<String> keys(String... k) {
        return new HashSet<String>(Arrays.asList(k));
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    @SuppressWarnings("unchecked")
    private static List<Object> ops(String name) {
        Topic t = KineticCore.get().topics().get("Field/" + name);
        assertNotNull("Field/" + name, t);
        Map<String, Object> o = Json.parseObject(String.valueOf(t.value()));
        return (List<Object>) o.get("ops");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> op(List<Object> ops, int i) {
        return (Map<String, Object>) ops.get(i);
    }

    private static double num(Map<String, Object> op, String k) {
        return ((Number) op.get(k)).doubleValue();
    }

    @Test
    public void newOverloadsMatchTheProtocolFieldOps() {
        Kinetic.field("FdA", "ftc")
                .circle(1, 2, 3, "#3f51b5", "#3f51b533")
                .rect(4, 5, 6, 7, "#4caf50", "rgba(76,175,80,0.2)")
                .line(new double[]{0, 0, 10, 10}, "#ff9800", 3, true)
                .text(8, 9, "Goal", "#ffffff", 14)
                .send();
        List<Object> ops = ops("FdA");
        assertEquals(4, ops.size());

        Map<String, Object> c = op(ops, 0);
        assertEquals("circle", c.get("op"));
        assertEquals(3, num(c, "r"), 0);
        assertEquals("#3f51b5", c.get("color"));
        assertEquals("#3f51b533", c.get("fill"));
        assertNull("no width unless set", c.get("width"));

        Map<String, Object> r = op(ops, 1);
        assertEquals("rect", r.get("op"));
        assertEquals(6, num(r, "w"), 0);
        assertEquals(7, num(r, "h"), 0);
        assertEquals("rgba(76,175,80,0.2)", r.get("fill"));

        Map<String, Object> l = op(ops, 2);
        assertEquals("line", l.get("op"));
        assertEquals(3, num(l, "width"), 0);
        assertEquals(Boolean.TRUE, l.get("dash"));

        Map<String, Object> t = op(ops, 3);
        assertEquals("text", t.get("op"));
        assertEquals("Goal", t.get("text"));
        assertEquals(14, num(t, "size"), 0);
    }

    @Test
    public void widthIsADefaultForTheShapesAfterIt() {
        Kinetic.field("FdB", "ftc")
                .circle(0, 0, 1, "red")
                .width(4)
                .circle(0, 0, 1, "red")
                .line(new double[]{0, 0, 1, 1}, "red")
                .line(new double[]{0, 0, 1, 1}, "red", 1, false)
                .poly(new double[]{0, 0, 1, 0, 1, 1}, "red", null)
                .rect(0, 0, 1, 1, "red")
                .text(0, 0, "label", "red")
                .robot(0, 0, 0, 18, 18, "red")
                .width(0)
                .rect(0, 0, 1, 1, "red", null)
                .send();
        List<Object> ops = ops("FdB");
        assertNull(op(ops, 0).get("width"));
        assertEquals(4, num(op(ops, 1), "width"), 0);
        assertEquals(4, num(op(ops, 2), "width"), 0);
        assertEquals("an explicit width wins", 1, num(op(ops, 3), "width"), 0);
        assertNull("a solid line has no dash key", op(ops, 3).get("dash"));
        assertEquals(4, num(op(ops, 4), "width"), 0);
        assertEquals(4, num(op(ops, 5), "width"), 0);
        assertNull("text has no width in FieldOp", op(ops, 6).get("width"));
        assertNull("robot has no width in FieldOp", op(ops, 7).get("width"));
        assertNull("width(0) clears the default", op(ops, 8).get("width"));
    }

    @Test
    public void badSizesAndWidthsFallBackToTheDefaults() {
        Kinetic.field("FdC", "ftc")
                .width(Double.NaN)
                .line(new double[]{0, 0, 1, 1}, "red", -2, false)
                .width(Double.POSITIVE_INFINITY)
                .circle(0, 0, 1, null, null)
                .text(0, 0, null, null, 0)
                .text(0, 0, "x", null, Double.NaN)
                .line(null, null, Double.NaN, true)
                .send();
        List<Object> ops = ops("FdC");
        assertNull(op(ops, 0).get("width"));
        assertNull(op(ops, 1).get("width"));
        assertNull("null color leaves the default", op(ops, 1).get("color"));
        assertNull(op(ops, 1).get("fill"));
        assertEquals("", op(ops, 2).get("text"));
        assertNull(op(ops, 2).get("size"));
        assertNull(op(ops, 3).get("size"));
        assertTrue(((List<?>) op(ops, 4).get("pts")).isEmpty());
    }

    @Test
    public void everyOpCarriesOnlyItsFieldOpKeys() {
        Kinetic.field("FdD", "ftc")
                .width(2.5)
                .circle(1, 1, 1, "a", "b")
                .line(new double[]{0, 0, 1, 1}, "a", 3, true)
                .poly(new double[]{0, 0, 1, 0, 1, 1}, "a", "b")
                .rect(0, 0, 1, 1, "a", "b")
                .text(0, 0, "t", "a", 10)
                .robot(0, 0, 0, 18, 18, "a")
                .send();
        for (Object o : ops("FdD")) {
            @SuppressWarnings("unchecked")
            Map<String, Object> op = (Map<String, Object>) o;
            Set<?> ok = (Set<?>) ALLOWED.get(String.valueOf(op.get("op")));
            assertNotNull("known op " + op.get("op"), ok);
            for (String k : op.keySet()) assertTrue(op.get("op") + " has no key " + k, ok.contains(k));
        }
    }

    @Test
    public void competitionModeAddsAndPublishesNothing() {
        Kinetic.field("FdE", "ftc").circle(0, 0, 1, "red").send();
        assertEquals(1, ops("FdE").size());
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        FieldDraw d = Kinetic.field("FdE", "ftc");
        d.width(3).circle(0, 0, 1, "red", "blue").rect(0, 0, 1, 1, "red", null)
                .line(new double[]{0, 0, 1, 1}, "red", 2, true).text(0, 0, "t", "red", 12).send();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        // the drawing made in competition mode holds nothing, so sending it after leaves an empty overlay
        d.send();
        assertFalse(ops("FdE").iterator().hasNext());
    }
}
