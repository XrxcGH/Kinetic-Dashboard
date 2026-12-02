package com.kinetic.auto;

import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** KineticAutoPlan: timeline durations, validation, and the RoutePlan JSON shape (AUTO-DESIGN.md 2.16). */
public class KineticAutoPlanTest {
    static File dir() {
        return AutoFixturesTest.fixtureDir();
    }

    static KineticProject project() throws Exception {
        return KineticProject.parse(AutoFixtureGen.read(new File(dir(), "project.json")));
    }

    static KineticPath path(String name) throws Exception {
        return KineticPath.parse(AutoFixtureGen.read(new File(dir(), name + ".kpath")), name, null);
    }

    static KineticAutoPlan plan(KineticAutoFile auto, KineticProject p, String alliance, String... names) throws Exception {
        Map<String, KineticPath> paths = new LinkedHashMap<String, KineticPath>();
        Map<String, KineticTrajectory> trajs = new LinkedHashMap<String, KineticTrajectory>();
        for (String n : names) {
            KineticPath f = path(n).forAlliance(p, alliance);
            paths.put(n, f);
            trajs.put(n, KineticTrajectoryGenerator.generate(f, p));
        }
        return new KineticAutoPlan(auto, paths, trajs, p, alliance, new String[]{"score", "intake", "spinUp"});
    }

    static KineticAutoFile auto(String commandJson) {
        return KineticAutoFile.parse("{\"version\": 1, \"name\": \"t\", \"command\": " + commandJson + "}");
    }

    @Test
    @SuppressWarnings("unchecked")
    public void demoTimelineAndRoutePlan() throws Exception {
        KineticProject p = project();
        KineticAutoFile demo = KineticAutoFile.parse(AutoFixtureGen.read(new File(dir(), "demo.kauto")), "demo", null);
        KineticAutoPlan plan = plan(demo, p, "red", "straight", "s-curve", "corner");
        assertTrue(plan.errors().toString(), plan.errors().isEmpty());
        assertTrue(plan.warnings().toString(), plan.warnings().isEmpty());

        double straight = KineticTrajectoryGenerator.generate(path("straight"), p).totalTimeS();
        double sCurve = KineticTrajectoryGenerator.generate(path("s-curve"), p).totalTimeS();
        double corner = KineticTrajectoryGenerator.generate(path("corner"), p).totalTimeS();
        assertEquals(straight + 1 + Math.max(sCurve, 1.5) + 0.5 + corner, plan.totalS(), 1e-9);

        List<String> types = new ArrayList<String>();
        for (KineticAutoPlan.Item it : plan.items()) types.add(it.type + ":" + it.label);
        assertTrue(types.toString(), types.contains("named:spinUp"));
        assertEquals("path:straight", types.get(0));

        double[] sp = plan.startPose();
        assertArrayEquals(new double[]{24, 24, 0}, sp, 1e-9);

        Map<String, Object> route = (Map<String, Object>) Json.parse(plan.routePlanJson("red", "pedro"));
        assertEquals(Arrays.asList("name", "id", "frame", "alliance", "robot", "totalSec", "steps"),
                new ArrayList<String>(route.keySet()));
        assertEquals("demo", route.get("name"));
        assertEquals("pedro", route.get("frame"));
        assertEquals("red", route.get("alliance"));
        Map<String, Object> robot = (Map<String, Object>) route.get("robot");
        assertEquals(19.5, ((Number) robot.get("w")).doubleValue(), 1e-12);
        assertEquals(19.5, ((Number) robot.get("l")).doubleValue(), 1e-12);
        List<Object> steps = (List<Object>) route.get("steps");
        List<String> kinds = new ArrayList<String>();
        for (Object s : steps) kinds.add((String) ((Map<String, Object>) s).get("kind"));
        assertEquals(Arrays.asList("start", "drive", "score", "drive", "intake", "wait", "drive", "marker", "end"), kinds);
        assertEquals(steps.size(), plan.stepCount());
        assertEquals(1, plan.stepOf(new int[]{0}));
        assertEquals(2, plan.stepOf(new int[]{1}));
        assertEquals(3, plan.stepOf(new int[]{2, 0}));
        assertEquals(7, plan.stepOf(new int[]{4, 1}));
        assertEquals(-1, plan.stepOf(new int[]{9}));
        assertEquals(8, plan.endStep());

        Map<String, Object> marker = (Map<String, Object>) steps.get(7);
        assertEquals("spinUp", marker.get("label"));
        assertEquals(0.0, ((Number) ((List<Object>) marker.get("pose")).get(2)).doubleValue(), 0);
        Map<String, Object> score = (Map<String, Object>) steps.get(2);
        List<Object> scorePose = (List<Object>) score.get("pose");
        assertEquals(96, ((Number) scorePose.get(0)).doubleValue(), 1e-6);
        assertEquals(Math.PI / 2, ((Number) scorePose.get(2)).doubleValue(), 1e-6);
        Map<String, Object> wait = (Map<String, Object>) steps.get(5);
        assertEquals("Wait 0.5 s", wait.get("label"));
        assertEquals(0.5, ((Number) wait.get("seconds")).doubleValue(), 1e-12);
        Map<String, Object> drive = (Map<String, Object>) steps.get(1);
        List<Object> pts = (List<Object>) drive.get("path");
        assertEquals(24, ((Number) pts.get(0)).doubleValue(), 1e-9);
        assertEquals(96, ((Number) pts.get(pts.size() - 2)).doubleValue(), 1e-9);
        assertEquals(0, pts.size() % 2);
        Map<String, Object> end = (Map<String, Object>) steps.get(8);
        assertEquals(plan.totalS(), ((Number) end.get("t0")).doubleValue(), 1e-12);

        // the ftc frame: points and rotations converted
        Map<String, Object> ftc = (Map<String, Object>) Json.parse(plan.routePlanJson("red", "ftc"));
        List<Object> start = (List<Object>) ((Map<String, Object>) ((List<Object>) ftc.get("steps")).get(0)).get("pose");
        double[] q = KineticFrames.convertPoint("pedro", "ftc", p.fieldSizeIn, 24, 24);
        assertEquals(q[0], ((Number) start.get(0)).doubleValue(), 1e-9);
        assertEquals(q[1], ((Number) start.get(1)).doubleValue(), 1e-9);
        assertEquals(Math.PI / 2, ((Number) start.get(2)).doubleValue(), 1e-9);
        assertEquals("ftc", ftc.get("frame"));
    }

    @Test
    public void blueStartsFromTheMirroredPose() throws Exception {
        KineticProject p = project();
        KineticAutoFile demo = KineticAutoFile.parse(AutoFixtureGen.read(new File(dir(), "demo.kauto")), "demo", null);
        KineticAutoPlan plan = plan(demo, p, "blue", "straight", "s-curve", "corner");
        assertArrayEquals(new double[]{p.fieldSizeIn - 24, 24, 180}, plan.startPose(), 1e-9);
        assertEquals("blue", plan.alliance());
    }

    @Test
    public void validation() throws Exception {
        KineticProject p = project();
        KineticAutoPlan a = plan(auto("{\"type\": \"sequential\", \"children\": [{\"type\": \"path\", \"path\": \"nope\"},"
                + " {\"type\": \"named\", \"name\": \"mystery\"}, {\"type\": \"named\", \"name\": \"\"}]}"), p, "red");
        assertTrue(a.errors().toString(), a.errors().contains("Path “nope” does not exist"));
        assertTrue(a.errors().toString(), a.errors().contains("Path “nope” does not exist or cannot be driven"));
        assertTrue(a.errors().toString(), a.errors().contains("Choose a command name"));
        assertTrue(a.warnings().toString(), a.warnings().contains("Unknown command “mystery”"));
        assertNull(a.startPose());

        KineticAutoPlan b = plan(auto("{\"type\": \"sequential\", \"children\": [{\"type\": \"parallel\", \"children\": ["
                + "{\"type\": \"path\", \"path\": \"straight\"}, {\"type\": \"path\", \"path\": \"corner\"}]}]}"), p, "red",
                "straight", "corner");
        assertTrue(b.errors().toString(), b.errors().contains("Two paths cannot run at the same time"));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void raceCutsTheSlowerChildren() throws Exception {
        KineticProject p = project();
        KineticAutoPlan r = plan(auto("{\"type\": \"sequential\", \"children\": [{\"type\": \"race\", \"children\": ["
                + "{\"type\": \"path\", \"path\": \"straight\"}, {\"type\": \"wait\", \"seconds\": 0.5},"
                + " {\"type\": \"sequential\", \"children\": [{\"type\": \"wait\", \"seconds\": 1}, {\"type\": \"named\", \"name\": \"score\"}]}]}]}"),
                p, "red", "straight");
        assertEquals(0.5, r.totalS(), 1e-12);
        boolean sawInterrupted = false;
        for (KineticAutoPlan.Item it : r.items()) {
            assertTrue(it.label, !"score".equals(it.label));
            if (it.interrupted) sawInterrupted = true;
            assertTrue(it.t1 <= 0.5 + 1e-12);
        }
        assertTrue(sawInterrupted);
        Map<String, Object> route = (Map<String, Object>) Json.parse(r.routePlanJson("red", "pedro"));
        Map<String, Object> drive = (Map<String, Object>) ((List<Object>) route.get("steps")).get(1);
        assertEquals("Interrupted", drive.get("note"));
    }
}
