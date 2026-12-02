package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** RoutePlan JSON shape, the 4-element pose, and the route progress topic (no server needed). */
public class RoutePlanTest {
    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }

    private static List<Object> nums(double... v) {
        Object[] o = new Object[v.length];
        for (int i = 0; i < v.length; i++) {
            double d = v[i];
            o[i] = d == Math.rint(d) ? (Object) Long.valueOf((long) d) : (Object) Double.valueOf(d);
        }
        return Arrays.asList(o);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void routePlanJsonHasEveryStepKind() {
        Kinetic.setFieldFrame("ftc");
        try {
            Kinetic.route("TestRoute").name("Near: shoot, intake, park").id("near_shoot_park").alliance("RED")
                    .color("#ff0000").robot(18, 17.5).totalSec(30)
                    .start(56, 8, 1.5)
                    .drive(new double[]{56, 8, 60, 84}).times(0, 1.4)
                    .score(60, 84, 2.5, 16, 132, 3, "Shoot 3").times(1.4, 4).nominal()
                    .drive(new double[]{60, 84, 40, 60}, "To row 2")
                    .intake(40, 60, 3, 24, 60, 3, "Intake row 2 (+3)")
                    .waitAt(40, 60, 3, 2)
                    .marker(30, 30, "Gate")
                    .park(38, 33, 1.5)
                    .end(38, 33, 1.5).times(8, 9.5).nominal().error().note("checker: late")
                    .send();
            Topic t = topic("Field/TestRoute");
            assertNotNull(t);
            assertEquals("route", t.kind());
            assertEquals(Topic.JSON, t.type());
            assertFalse(t.writable());
            assertEquals("ftc", t.meta().get("frame"));

            Map<String, Object> plan = Json.parseObject(String.valueOf(t.value()));
            assertEquals("Near: shoot, intake, park", plan.get("name"));
            assertEquals("near_shoot_park", plan.get("id"));
            assertEquals("ftc", plan.get("frame"));
            assertEquals("red", plan.get("alliance"));
            assertEquals("#ff0000", plan.get("color"));
            Map<String, Object> robot = (Map<String, Object>) plan.get("robot");
            assertEquals(18L, robot.get("w"));
            assertEquals(17.5, robot.get("l"));
            assertEquals(30L, plan.get("totalSec"));

            List<Object> steps = (List<Object>) plan.get("steps");
            String[] kinds = {"start", "drive", "score", "drive", "intake", "wait", "marker", "park", "end"};
            assertEquals(kinds.length, steps.size());
            for (int i = 0; i < kinds.length; i++) {
                assertEquals("step " + i, kinds[i], ((Map<String, Object>) steps.get(i)).get("kind"));
            }

            Map<String, Object> start = (Map<String, Object>) steps.get(0);
            assertEquals(nums(56, 8, 1.5), start.get("pose"));
            assertEquals(2, start.size());

            Map<String, Object> drive = (Map<String, Object>) steps.get(1);
            assertEquals(nums(56, 8, 60, 84), drive.get("path"));
            assertEquals(0L, drive.get("t0"));
            assertEquals(1.4, drive.get("t1"));
            assertFalse(drive.containsKey("label"));

            Map<String, Object> score = (Map<String, Object>) steps.get(2);
            assertEquals("Shoot 3", score.get("label"));
            assertEquals(nums(60, 84, 2.5), score.get("pose"));
            assertEquals(nums(16, 132), score.get("target"));
            assertEquals(3L, score.get("count"));
            assertEquals(true, score.get("nominal"));
            assertFalse(score.containsKey("error"));

            assertEquals("To row 2", ((Map<String, Object>) steps.get(3)).get("label"));

            Map<String, Object> intake = (Map<String, Object>) steps.get(4);
            assertEquals("Intake row 2 (+3)", intake.get("label"));
            assertEquals(nums(40, 60, 3), intake.get("pose"));
            assertEquals(nums(24, 60), intake.get("target"));
            assertEquals(3L, intake.get("count"));

            Map<String, Object> wait = (Map<String, Object>) steps.get(5);
            assertEquals(nums(40, 60, 3), wait.get("pose"));
            assertEquals(2L, wait.get("seconds"));

            Map<String, Object> marker = (Map<String, Object>) steps.get(6);
            assertEquals("Gate", marker.get("label"));
            assertEquals(nums(30, 30, 0), marker.get("pose"));

            assertEquals(nums(38, 33, 1.5), ((Map<String, Object>) steps.get(7)).get("pose"));

            Map<String, Object> end = (Map<String, Object>) steps.get(8);
            assertEquals(nums(38, 33, 1.5), end.get("pose"));
            assertEquals(8L, end.get("t0"));
            assertEquals(9.5, end.get("t1"));
            assertEquals(true, end.get("nominal"));
            assertEquals(true, end.get("error"));
            assertEquals("checker: late", end.get("note"));
        } finally {
            Kinetic.setFieldFrame("pedro");
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void minimalPlanAndSafeBuilders() {
        // last-step modifiers before any step, null paths, and an unknown alliance never throw
        Kinetic.setFieldFrame("pedro"); // no frame is named by default; team 38063's DashboardSetup names Pedro
        RoutePlan p = Kinetic.route("TestMinimal").times(0, 1).nominal().error().note("x").alliance("green")
                .drive(null).note(null);
        assertEquals(1, p.size());
        p.send();
        Topic t = topic("Field/TestMinimal");
        assertEquals("route", t.kind());
        assertEquals("pedro", t.meta().get("frame"));
        Map<String, Object> plan = Json.parseObject(String.valueOf(t.value()));
        assertEquals(Arrays.asList("frame", "steps"), new java.util.ArrayList<String>(plan.keySet()));
        Map<String, Object> drive = (Map<String, Object>) ((List<Object>) plan.get("steps")).get(0);
        assertEquals(Arrays.asList("kind", "path"), new java.util.ArrayList<String>(drive.keySet()));
        assertTrue(((List<Object>) drive.get("path")).isEmpty());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void nonFiniteOptionalNumbersAreLeftOut() {
        // protocol.ts types t0/t1/seconds/totalSec/robot as numbers: a NaN must not become a JSON null
        String json = Kinetic.route("TestNaN").totalSec(Double.NaN).robot(Double.POSITIVE_INFINITY, 18)
                .waitAt(1, 2, 0, Double.NaN).times(Double.NaN, 3).toJson();
        assertFalse(json, json.contains("null"));
        Map<String, Object> plan = Json.parseObject(json);
        assertFalse(plan.containsKey("totalSec"));
        assertFalse(plan.containsKey("robot"));
        Map<String, Object> wait = (Map<String, Object>) ((List<Object>) plan.get("steps")).get(0);
        assertFalse(wait.containsKey("seconds"));
        assertFalse(wait.containsKey("t0"));
        assertEquals(3L, wait.get("t1"));
    }

    @Test
    public void poseWithTagsIsFourElements() {
        Kinetic.pose("TestPose", 10, 20, 0.5, 2);
        Topic t = topic("Field/TestPose");
        assertEquals("pose", t.kind());
        assertEquals(Topic.DOUBLE_ARR, t.type());
        assertArrayEquals(new double[]{10, 20, 0.5, 2}, (double[]) t.value(), 0);

        Kinetic.pose("TestPose", 11, 21, 0.6, 0);
        assertArrayEquals(new double[]{11, 21, 0.6, 0}, (double[]) t.value(), 0);

        // a negative count means "unknown": the plain 3-element pose, same topic
        Kinetic.pose("TestPose", 12, 22, 0.7, -1);
        assertArrayEquals(new double[]{12, 22, 0.7}, (double[]) topic("Field/TestPose").value(), 0);

        Kinetic.pose("TestPose", 13, 23, 0.8);
        assertArrayEquals(new double[]{13, 23, 0.8}, (double[]) topic("Field/TestPose").value(), 0);
    }

    @Test
    public void routeStepIsANumberTopic() {
        Kinetic.routeStep("TestProgress", 3);
        Topic t = topic("Field/TestProgressStep");
        assertNotNull(t);
        assertEquals("value", t.kind());
        assertEquals(Topic.DOUBLE, t.type());
        assertFalse(t.writable());
        assertEquals(3.0, t.value());
        Kinetic.routeStep("TestProgress", -1);
        assertEquals(-1.0, t.value());
    }
}
