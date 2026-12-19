package com.kinetic.auto;

import com.kinetic.core.AutoFiles;
import com.kinetic.core.Json;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The Auto Builder's Pathfind to step (KCommandNode type "pathfind"): parsing, the plan's preview (a nominal drive to the
 * linked waypoint, flipped for the alliance), validation, the runner driving it, and the Kinetic/Auto/Pathfind/* topics
 * the dashboard draws the live leg from (pathfindTo publishes them too).
 */
public class KineticPathfindStepTest {
    static final double DT = 0.02;

    File dir;
    AutoFiles files;
    KineticAutoRunnerTest.FakeDrive drive;
    final KineticCommandsTest.FakeClock clock = new KineticCommandsTest.FakeClock();

    /** A pedro project flipped by mirrorX, a wall between x 64 and 76 (y 40..100), and the linked waypoint "Goal". */
    static String project(String keepOut) {
        return "{ \"version\": 1, \"frame\": \"pedro\", \"fieldSizeIn\": 141.348, \"allianceFlip\": \"mirrorX\","
                + " \"defaultAlliance\": \"red\", \"collisionMode\": \"warn\","
                + " \"linkedWaypoints\": { \"Goal\": { \"x\": 100, \"y\": 70 } },"
                + " \"keepOut\": [" + (keepOut == null ? "" : keepOut) + "] }";
    }

    static String wall() {
        return KineticAutoRunnerTest.box("wall", 70, 70, 12, 60);
    }

    static String auto(String name, String start, String children) {
        return "{ \"version\": 1, \"name\": \"" + name + "\", \"startingPose\": " + start + ", \"resetPose\": true,"
                + " \"command\": { \"type\": \"sequential\", \"children\": [" + children + "] } }";
    }

    static final String START = "{ \"x\": 40, \"y\": 70, \"rotationDeg\": 0 }";

    static String step(String waypoint, double rot) {
        return "{ \"type\": \"pathfind\", \"waypoint\": \"" + waypoint + "\", \"rotationDeg\": " + rot + " }";
    }

    static KineticAutoPlan plan(String autoJson, String projectJson, String alliance) {
        KineticProject p = KineticProject.parse(projectJson);
        KineticAutoFile a = KineticAutoFile.parse(autoJson);
        return new KineticAutoPlan(a, Collections.<String, KineticPath>emptyMap(),
                Collections.<String, KineticTrajectory>emptyMap(), p, alliance, new String[0]);
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> steps(KineticAutoPlan plan) {
        Map<String, Object> route = (Map<String, Object>) Json.parse(plan.routePlanJson(plan.alliance(), "pedro"));
        return (List<Map<String, Object>>) (List<?>) route.get("steps");
    }

    @Before
    public void setUp() throws Exception {
        dir = Files.createTempDirectory("kinetic-pathfind-step").toFile();
        files = new AutoFiles(dir, null);
        files.write(AutoFiles.PROJECT_FILE, project(wall()).getBytes("UTF-8"));
        files.write("autos/Go.kauto", auto("Go", START, step("Goal", 90)).getBytes("UTF-8"));
        files.write("autos/Nowhere.kauto", auto("Nowhere", START, step("Nope", 0)).getBytes("UTF-8"));
        KineticAuto.reset();
        KineticNamedCommands.clear();
        KineticCommands.setClock(clock);
        clock.t = 100;
        KineticAuto.setFiles(files);
        drive = new KineticAutoRunnerTest.FakeDrive();
    }

    @After
    public void tearDown() {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        KineticCommands.setClock(null);
        if (dir != null) KineticAutoRunnerTest.deleteAll(dir);
    }

    void runToEnd(int maxLoops, Set<Integer> steps, Set<Object> statuses) {
        for (int i = 0; i < maxLoops && KineticAuto.isRunning(); i++) {
            clock.t += DT;
            drive.step(DT);
            KineticAuto.update();
            Object s = KineticAutoRunnerTest.topicValue("Field/AutoStep");
            if (steps != null && s instanceof Double) steps.add(((Double) s).intValue());
            if (statuses != null) statuses.add(KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_STATUS));
        }
    }

    // ------------------------------------------------------------------------------------------------ the node

    @Test
    public void parsesAndWritesThePathfindNode() {
        KineticCommandNode n = KineticCommandNode.fromJson(Json.parse(step("Goal", 90)), "command");
        assertEquals(KineticCommandNode.PATHFIND, n.type);
        assertEquals("Goal", n.waypoint);
        assertEquals(90, n.rotationDeg, 0);
        assertFalse(n.isGroup());
        assertEquals(Arrays.asList("type", "waypoint", "rotationDeg"), new ArrayList<String>(n.toJson().keySet()));
        KineticCommandNode back = KineticCommandNode.fromJson(n.toJson(), "command");
        assertEquals("Goal", back.waypoint);
        // missing fields read as "" and 0, like model.ts
        KineticCommandNode bare = KineticCommandNode.fromJson(Json.parse("{ \"type\": \"pathfind\" }"), "command");
        assertEquals("", bare.waypoint);
        assertEquals(0, bare.rotationDeg, 0);
        // a pathfind step drives: it counts as a path for "two paths at once" and in markers
        assertTrue(KineticAutoPlan.containsPath(n));
        assertTrue(KineticAutoFile.parse(auto("A", "null", step("Goal", 0))).pathNames().isEmpty());
    }

    // ------------------------------------------------------------------------------------------------ the plan

    @Test
    public void previewsANominalDriveAroundTheWall() {
        KineticAutoPlan plan = plan(auto("Go", START, step("Goal", 90)), project(wall()), "red");
        assertTrue(plan.errors().toString(), plan.errors().isEmpty());
        assertTrue(plan.warnings().toString(), plan.warnings().isEmpty());
        assertEquals(1, plan.items().size());
        KineticAutoPlan.Item it = plan.items().get(0);
        assertEquals("pathfind", it.type);
        assertEquals("Pathfind to Goal", it.label);
        assertNull(it.path);
        assertTrue(it.t1 > it.t0 + 1);
        assertEquals(it.t1, plan.totalS(), 1e-9);
        // ends at the waypoint facing 90
        double[] end = plan.poseAtTime(plan.totalS());
        assertEquals(100, end[0], 1e-6);
        assertEquals(70, end[1], 1e-6);
        assertEquals(90, KineticAutoMath.wrapDeg(end[2]), 1e-6);
        // the route: start, one nominal drive (a polyline that goes around the wall), end
        List<Map<String, Object>> steps = steps(plan);
        List<String> kinds = new ArrayList<String>();
        for (Map<String, Object> s : steps) kinds.add((String) s.get("kind"));
        assertEquals(Arrays.asList("start", "drive", "end"), kinds);
        Map<String, Object> drive = steps.get(1);
        assertEquals("Pathfind to Goal", drive.get("label"));
        assertEquals(Boolean.TRUE, drive.get("nominal"));
        assertNull(drive.get("pose"));
        @SuppressWarnings("unchecked")
        List<Object> pts = (List<Object>) drive.get("path");
        assertTrue(pts.size() >= 8);
        boolean around = false;
        for (int i = 0; i + 1 < pts.size(); i += 2) {
            double x = ((Number) pts.get(i)).doubleValue();
            double y = ((Number) pts.get(i + 1)).doubleValue();
            assertFalse("inside the wall at " + x + ", " + y, x > 64 && x < 76 && y > 40 && y < 100);
            if (Math.abs(y - 70) > 20) around = true;
        }
        assertTrue(around);
        assertEquals(1, plan.stepOf(new int[]{0}));
    }

    @Test
    public void theGoalIsFlippedForTheOtherAlliance() {
        KineticAutoPlan plan = plan(auto("Go", START, step("Goal", 90)), project(null), "blue");
        assertTrue(plan.warnings().toString(), plan.warnings().isEmpty());
        KineticProject p = KineticProject.parse(project(null));
        double[] want = KineticFrames.flipPose(p.allianceFlip, p.frame, p.fieldSizeIn, new double[]{100, 70, 90});
        double[] end = plan.poseAtTime(plan.totalS());
        assertEquals(want[0], end[0], 1e-6);
        assertEquals(want[1], end[1], 1e-6);
        assertEquals(KineticAutoMath.wrapDeg(want[2]), KineticAutoMath.wrapDeg(end[2]), 1e-6);
        assertArrayEquals(want, KineticAutoPlan.linkedGoal(p, "Goal", 90, "blue"), 1e-9);
        assertArrayEquals(new double[]{100, 70, 90}, KineticAutoPlan.linkedGoal(p, "Goal", 90, "red"), 1e-9);
        assertNull(KineticAutoPlan.linkedGoal(p, "Nope", 90, "red"));
    }

    @Test
    public void aMissingOrEmptyWaypointIsAnError() {
        KineticAutoPlan missing = plan(auto("A", START, step("Nope", 0)), project(null), "red");
        assertEquals(Collections.singletonList("Waypoint “Nope” does not exist"), missing.errors());
        assertEquals(0, missing.totalS(), 0);
        KineticAutoPlan empty = plan(auto("A", START, step("", 0)), project(null), "red");
        assertEquals(Collections.singletonList("Choose a waypoint for this step"), empty.errors());
        // a pathfind step and a path at the same time
        KineticAutoPlan both = plan(auto("A", START, "{ \"type\": \"parallel\", \"children\": [" + step("Goal", 0)
                + ", { \"type\": \"path\", \"path\": \"X\" } ] }"), project(null), "red");
        assertTrue(both.errors().toString(), both.errors().contains("Two paths cannot run at the same time"));
    }

    @Test
    public void withNoStartThereIsNoPreview() {
        KineticAutoPlan plan = plan(auto("A", "null", step("Goal", 45)), project(null), "red");
        assertTrue(plan.errors().toString(), plan.errors().isEmpty());
        assertEquals(Collections.singletonList("Pathfind to Goal has no preview: set a starting pose or drive a path before it"),
                plan.warnings());
        assertEquals(0, plan.totalS(), 0);
        // the step still has its route step: the goal as its pose
        List<Map<String, Object>> steps = steps(plan);
        assertEquals(1, steps.size());
        assertEquals("drive", steps.get(0).get("kind"));
        assertEquals(Boolean.TRUE, steps.get(0).get("nominal"));
        @SuppressWarnings("unchecked")
        List<Object> pose = (List<Object>) steps.get(0).get("pose");
        assertEquals(100, ((Number) pose.get(0)).doubleValue(), 1e-9);
        assertEquals(70, ((Number) pose.get(1)).doubleValue(), 1e-9);
        assertEquals(Math.toRadians(45), ((Number) pose.get(2)).doubleValue(), 1e-9);
    }

    @Test
    public void anUnreachableGoalIsAWarningAndAGoalAlreadyReachedIsSilent() {
        // the goal sits inside a no-go area: the preview cannot reach it, the robot may (it plans again)
        String trap = KineticAutoRunnerTest.box("trap", 100, 70, 40, 40);
        KineticAutoPlan plan = plan(auto("A", START, step("Goal", 0)), project(trap), "red");
        assertTrue(plan.errors().toString(), plan.errors().isEmpty());
        assertEquals(Collections.singletonList("Pathfind to Goal: " + KineticPathfinder.ERR_GOAL), plan.warnings());
        KineticAutoPlan there = plan(auto("A", "{ \"x\": 100, \"y\": 70, \"rotationDeg\": 0 }", step("Goal", 0)),
                project(null), "red");
        assertTrue(there.warnings().toString(), there.warnings().isEmpty());
        assertEquals(0, there.totalS(), 0);
    }

    // ------------------------------------------------------------------------------------------------ the runner

    @Test
    public void theRunnerDrivesTheStepAndPublishesTheLeg() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.load("Go"));
        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        assertEquals("running", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_STATUS));
        assertEquals("Goal", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_NAME));
        assertEquals("", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_ERROR));
        assertEquals(KineticPathfinder.DEFAULT_NAME, KineticAuto.currentPath());
        Object goal = KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_GOAL);
        assertTrue(goal instanceof double[]);
        assertArrayEquals(new double[]{100, 70, Math.toRadians(90)}, (double[]) goal, 1e-9);
        Object run = KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_RUN);
        assertNotNull(run);
        Object traj = KineticAutoRunnerTest.topicValue("Field/AutoTrajectory");
        assertTrue(traj instanceof double[] && ((double[]) traj).length >= 8);

        Set<Integer> steps = new LinkedHashSet<Integer>();
        Set<Object> statuses = new LinkedHashSet<Object>();
        runToEnd(4000, steps, statuses);
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isFinished());
        assertEquals(100, drive.x, 1.0);
        assertEquals(70, drive.y, 1.0);
        assertEquals(90, Math.toDegrees(drive.h), 3);
        for (double[] p : drive.trace) {
            assertFalse("inside the wall at " + p[0] + ", " + p[1], p[0] > 64 && p[0] < 76 && p[1] > 40 && p[1] < 100);
        }
        assertTrue(steps.toString(), steps.contains(1));
        assertEquals("finished", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_STATUS));
        assertTrue(statuses.toString(), statuses.contains("running"));

        // a new OpMode: the leg leaves the dashboard
        KineticAuto.reset();
        assertEquals("idle", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_STATUS));
    }

    @Test
    public void theRunnerFlipsTheGoalForBlue() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "blue";
        KineticAuto.configure(drive, o);
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.load("Go"));
        KineticAuto.start();
        runToEnd(4000, null, null);
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isFinished());
        KineticProject p = KineticAuto.project();
        double[] want = KineticFrames.flipPose(p.allianceFlip, p.frame, p.fieldSizeIn, new double[]{100, 70, 90});
        assertEquals(want[0], drive.x, 1.0);
        assertEquals(want[1], drive.y, 1.0);
    }

    @Test
    public void aMissingWaypointKeepsTheAutoFromStarting() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertFalse(KineticAuto.load("Nowhere"));
        assertTrue(Arrays.toString(KineticAuto.warnings()), Arrays.asList(KineticAuto.warnings()).contains("Waypoint “Nope” does not exist"));
        KineticAuto.start();
        assertFalse(KineticAuto.isRunning());
        assertEquals(0, drive.nonZeroCommands);
    }

    @Test
    public void aFailedLegIsPublishedAndSkipped() throws Exception {
        // pathfindTo into a no-go area: reported, published as failed, and the command ends without moving
        files.write(AutoFiles.PROJECT_FILE, project(KineticAutoRunnerTest.box("trap", 100, 70, 40, 40)).getBytes("UTF-8"));
        KineticAuto.setFiles(files);
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        drive.setPose(40, 70, 0);
        Object before = KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_RUN);
        KineticAuto.start(KineticAuto.pathfindTo(100, 70, 0));
        runToEnd(50, null, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(0, drive.nonZeroCommands);
        assertEquals("failed", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_STATUS));
        assertEquals(KineticPathfinder.ERR_GOAL, KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_ERROR));
        assertEquals("", KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_NAME));
        assertArrayEquals(new double[]{100, 70, 0}, (double[]) KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_GOAL), 1e-9);
        assertFalse(String.valueOf(before).equals(String.valueOf(KineticAutoRunnerTest.topicValue(KineticAuto.T_PF_RUN))));
        assertTrue(Arrays.toString(KineticAuto.warnings()),
                Arrays.asList(KineticAuto.warnings()).contains("Pathfinding failed: " + KineticPathfinder.ERR_GOAL));
    }

    // ------------------------------------------------------------------------------------------------ the simulator demo

    @Test
    public void theSimulatorsPathfindDemoPlans() throws Exception {
        File sim = new File(AutoFixturesTest.fixtureDir(), "../../../sim/assets/kinetic");
        KineticProject p = KineticProject.parse(AutoFixtureGen.read(new File(sim, "kinetic.project.json")));
        KineticAutoFile a = KineticAutoFile.parse(AutoFixtureGen.read(new File(sim, "autos/Pathfind cycle.kauto")),
                "Pathfind cycle", null);
        for (String alliance : new String[]{"red", "blue"}) {
            Map<String, KineticPath> paths = new LinkedHashMap<String, KineticPath>();
            Map<String, KineticTrajectory> trajs = new LinkedHashMap<String, KineticTrajectory>();
            for (String n : a.pathNames()) {
                KineticPath f = KineticPath.parse(AutoFixtureGen.read(new File(sim, "paths/" + n + ".kpath")), n, null)
                        .forAlliance(p, alliance);
                paths.put(n, f);
                trajs.put(n, KineticTrajectoryGenerator.generate(f, p));
            }
            KineticAutoPlan plan = new KineticAutoPlan(a, paths, trajs, p, alliance, null);
            assertTrue(alliance + " " + plan.errors(), plan.errors().isEmpty());
            assertTrue(alliance + " " + plan.warnings(), plan.warnings().isEmpty());
            boolean previewed = false;
            for (KineticAutoPlan.Item it : plan.items()) {
                if ("pathfind".equals(it.type)) previewed = it.t1 > it.t0 + 0.5;
            }
            assertTrue(alliance, previewed);
            assertTrue(alliance + " " + plan.totalS(), plan.totalS() < 30);
        }
    }
}
