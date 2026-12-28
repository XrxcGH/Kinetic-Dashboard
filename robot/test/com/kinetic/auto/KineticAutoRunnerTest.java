package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The KineticAuto runner with a fake drivetrain in a simple kinematic simulation: files from a temporary folder, path
 * following within tolerance, markers, named commands, alliance flip, pose reset, collision policy, route plan and
 * progress topics, hot reload, and pathfinding.
 */
public class KineticAutoRunnerTest {
    static final double DT = 0.02;

    /** Integrates field-relative velocity commands with a first-order lag (time constant 50 ms). */
    static final class FakeDrive implements KineticDrivetrain {
        double x;
        double y;
        double h;
        double vx;
        double vy;
        double w;
        double cx;
        double cy;
        double cw;
        int nonZeroCommands;
        final List<double[]> setPoses = new ArrayList<double[]>();
        final List<double[]> trace = new ArrayList<double[]>();

        @Override
        public double[] pose() {
            return new double[]{x, y, h};
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            this.x = x;
            this.y = y;
            this.h = headingRad;
            setPoses.add(new double[]{x, y, headingRad});
        }

        @Override
        public void driveFieldRelative(double vx, double vy, double omega) {
            cx = vx;
            cy = vy;
            cw = omega;
            if (vx != 0 || vy != 0 || omega != 0) nonZeroCommands++;
        }

        void step(double dt) {
            double k = Math.min(1, dt / 0.05);
            vx += (cx - vx) * k;
            vy += (cy - vy) * k;
            w += (cw - w) * k;
            x += vx * dt;
            y += vy * dt;
            h += w * dt;
            trace.add(new double[]{x, y, h});
        }
    }

    File dir;
    AutoFiles files;
    FakeDrive drive;
    final KineticCommandsTest.FakeClock clock = new KineticCommandsTest.FakeClock();
    int spinUps;
    int scores;
    final List<String> intakeLog = new ArrayList<String>();

    static String constraints() {
        return "{ \"maxVelIn\": 40, \"maxAccIn\": 40, \"maxDecIn\": null, \"maxAngVelDeg\": 270, \"maxAngAccDeg\": 540,"
                + " \"maxCentripetalIn\": null, \"unlimited\": false }";
    }

    static String path(String name, double[] a, double[] b, double r0, double r1, String markers) {
        double dx = (b[0] - a[0]) / 3;
        double dy = (b[1] - a[1]) / 3;
        return "{ \"version\": 1, \"name\": \"" + name + "\", \"frame\": \"pedro\", \"waypoints\": ["
                + "{ \"anchor\": { \"x\": " + a[0] + ", \"y\": " + a[1] + " }, \"prevControl\": null, \"nextControl\": { \"x\": "
                + (a[0] + dx) + ", \"y\": " + (a[1] + dy) + " } },"
                + "{ \"anchor\": { \"x\": " + b[0] + ", \"y\": " + b[1] + " }, \"prevControl\": { \"x\": " + (b[0] - dx)
                + ", \"y\": " + (b[1] - dy) + " }, \"nextControl\": null } ],"
                + " \"rotationTargets\": [], \"eventMarkers\": [" + (markers == null ? "" : markers) + "],"
                + " \"constraintZones\": [], \"pointTowardsZones\": [], \"globalConstraints\": " + constraints() + ","
                + " \"useDefaultConstraints\": true, \"idealStartingState\": { \"velocityIn\": 0, \"rotationDeg\": " + r0
                + " }, \"goalEndState\": { \"velocityIn\": 0, \"rotationDeg\": " + r1 + " }, \"reversed\": false }";
    }

    static String project(String keepOut, String collisionMode) {
        return "{ \"version\": 1, \"frame\": \"pedro\", \"fieldSizeIn\": 141.348, \"allianceFlip\": \"mirrorX\","
                + " \"defaultAlliance\": \"red\", \"collisionMode\": \"" + collisionMode + "\","
                + " \"namedCommands\": { \"score\": { \"previewSeconds\": 0.5 } },"
                + " \"keepOut\": [" + (keepOut == null ? "" : keepOut) + "] }";
    }

    static String box(String id, double cx, double cy, double w, double h) {
        return "{ \"id\": \"" + id + "\", \"name\": \"" + id + "\", \"shape\": { \"type\": \"rect\", \"cx\": " + cx
                + ", \"cy\": " + cy + ", \"w\": " + w + ", \"h\": " + h + ", \"rotationDeg\": 0 }, \"marginIn\": 1,"
                + " \"alliance\": \"both\", \"autoOnly\": false, \"enabled\": true }";
    }

    static String auto(String name, String children) {
        return "{ \"version\": 1, \"name\": \"" + name + "\", \"startingPose\": null, \"resetPose\": true,"
                + " \"command\": { \"type\": \"sequential\", \"children\": [" + children + "] } }";
    }

    void write(String rel, String text) throws Exception {
        files.write(rel, text.getBytes("UTF-8"));
    }

    @Before
    public void setUp() throws Exception {
        dir = Files.createTempDirectory("kinetic-auto-runner").toFile();
        files = new AutoFiles(dir, null);
        write(AutoFiles.PROJECT_FILE, project(box("box", 60, 110, 20, 12), "warn"));
        write("paths/A.kpath", path("A", new double[]{24, 30}, new double[]{80, 30}, 0, 90,
                "{ \"name\": \"spinUp\", \"t\": 0.5, \"command\": null },"
                        + " { \"name\": \"intake\", \"t\": 0.2, \"endT\": 0.8, \"command\": { \"type\": \"named\", \"name\": \"intake\" } }"));
        write("paths/B.kpath", path("B", new double[]{80, 30}, new double[]{100, 60}, 90, 180, null));
        write("paths/C.kpath", path("C", new double[]{30, 110}, new double[]{100, 110}, 0, 0, null));
        write("autos/Test.kauto", auto("Test", "{ \"type\": \"path\", \"path\": \"A\" }, { \"type\": \"named\", \"name\": \"score\" },"
                + " { \"type\": \"wait\", \"seconds\": 0.25 }, { \"type\": \"path\", \"path\": \"B\" }"));
        write("autos/Collide.kauto", auto("Collide", "{ \"type\": \"path\", \"path\": \"C\" }"));
        write("autos/Missing.kauto", auto("Missing", "{ \"type\": \"path\", \"path\": \"Nope\" }"));
        write("autos/Unknown.kauto", auto("Unknown", "{ \"type\": \"named\", \"name\": \"doesNotExist\" }"));

        KineticAuto.reset();
        // the match-wide alliance and the "Auto/Alliance" chooser last for the session: each test starts without them
        Kinetic.setAlliance(null);
        KineticCore.get().topics().remove(KineticAuto.T_ALLIANCE);
        KineticNamedCommands.clear();
        KineticCommands.setClock(clock);
        clock.t = 100;
        KineticAuto.setFiles(files);
        drive = new FakeDrive();
        KineticNamedCommands.register("spinUp", new Runnable() {
            @Override
            public void run() {
                spinUps++;
            }
        });
        KineticNamedCommands.register("score", new Runnable() {
            @Override
            public void run() {
                scores++;
            }
        });
        KineticNamedCommands.register("intake", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.startEnd(new Runnable() {
                    @Override
                    public void run() {
                        intakeLog.add("start@" + Math.round((clock.t - 100) * 100));
                    }
                }, new Runnable() {
                    @Override
                    public void run() {
                        intakeLog.add("end");
                    }
                });
            }
        });
    }

    @After
    public void tearDown() {
        KineticAuto.reset();
        Kinetic.setAlliance(null);
        KineticCore.get().topics().remove(KineticAuto.T_ALLIANCE);
        KineticNamedCommands.clear();
        KineticCommands.setClock(null);
        if (dir != null) deleteAll(dir);
    }

    static void deleteAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        f.delete();
    }

    static Object topicValue(String name) {
        Topic t = KineticCore.get().topics().get(name);
        return t == null ? null : t.value();
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> routeTopic() {
        Object v = topicValue("Field/Auto");
        assertTrue(v instanceof Json.Raw);
        return (Map<String, Object>) Json.parse(((Json.Raw) v).json);
    }

    /** Runs update() until the auto ends; returns the largest position error seen while a path ran. */
    double runToEnd(int maxLoops, Set<Integer> steps) {
        double maxErr = 0;
        for (int i = 0; i < maxLoops && KineticAuto.isRunning(); i++) {
            clock.t += DT;
            drive.step(DT);
            KineticAuto.update();
            Object d = topicValue("Kinetic/Auto/Error/Distance");
            if (d instanceof Double && !KineticAuto.currentPath().isEmpty()) maxErr = Math.max(maxErr, (Double) d);
            Object s = topicValue("Field/AutoStep");
            if (steps != null && s instanceof Double) steps.add(((Double) s).intValue());
        }
        return maxErr;
    }

    static double wrapDeg(double a) {
        return KineticAutoMath.wrapDeg(a);
    }

    @Test
    public void followsTheAutoWithinTolerance() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertArrayEquals(new String[]{"Collide", "Missing", "Test", "Unknown"}, KineticAuto.autos());
        assertTrue(KineticAuto.load("Test"));
        assertEquals("ready", KineticAuto.status());
        KineticAutoPlan plan = KineticAuto.plan();
        assertNotNull(plan);
        assertEquals(0, KineticAuto.issues().size());

        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        assertEquals(1, drive.setPoses.size());
        assertArrayEquals(new double[]{24, 30, 0}, drive.setPoses.get(0), 1e-9);
        assertEquals("running", topicValue("Kinetic/Auto/Status"));

        Set<Integer> steps = new LinkedHashSet<Integer>();
        double maxErr = runToEnd(2000, steps);
        assertFalse(KineticAuto.isRunning());
        assertTrue(KineticAuto.isFinished());
        assertEquals("finished", KineticAuto.status());
        assertEquals("finished", topicValue("Kinetic/Auto/Status"));
        assertTrue("tracking error " + maxErr, maxErr < 1.5);

        assertEquals(100, drive.x, 1.0);
        assertEquals(60, drive.y, 1.0);
        assertEquals(0, wrapDeg(drive.h * KineticAutoMath.RAD2DEG - 180), 2.0);
        double el = KineticAuto.elapsedS();
        // the plan previews "score" as 0.5 s; on the robot it is instant
        assertTrue("elapsed " + el + " vs plan " + plan.totalS(), el >= plan.totalS() - 0.55 && el <= plan.totalS() + 1.2);

        assertEquals(1, spinUps);
        assertEquals(1, scores);
        assertEquals("zoned intake marker starts once and is interrupted at its end", 2, intakeLog.size());
        assertEquals("end", intakeLog.get(1));

        // route progress: start, the drive, its markers, score, wait, the second drive, end
        assertEquals(plan.stepCount() - 1, ((Double) topicValue("Field/AutoStep")).intValue());
        assertTrue(steps.toString(), steps.contains(plan.stepOf(new int[]{0})));
        // "score" is instant: it starts and ends in the loop that starts the wait, so the wait step is what shows
        assertTrue(steps.toString(), steps.contains(plan.stepOf(new int[]{2})));
        assertTrue(steps.toString(), steps.contains(plan.markerStepOf(new int[]{0}, 0)));
        assertTrue(steps.toString(), steps.contains(plan.markerStepOf(new int[]{0}, 1)));
        assertTrue(steps.toString(), steps.contains(plan.stepOf(new int[]{3})));
        assertEquals("", topicValue("Kinetic/Auto/Path"));
        assertNotNull(topicValue("Field/Target"));
        assertNotNull(topicValue("Field/AutoPose"));
        assertNotNull(topicValue("Field/AutoTrajectory"));

        // stopping after the end publishes idle and stops the robot
        KineticAuto.stop();
        assertEquals("idle", topicValue("Kinetic/Auto/Status"));
        assertEquals(-1, ((Double) topicValue("Field/AutoStep")).intValue());
        assertEquals(0, drive.cx, 0);
    }

    @Test
    public void aDriveInADeadlineGroupKeepsItsStepCurrent() throws Exception {
        // "drive while intaking": the intake step starts with the drive, but the drive is what the robot is doing
        write("autos/Pickup.kauto", auto("Pickup", "{ \"type\": \"deadline\", \"children\": ["
                + " { \"type\": \"path\", \"path\": \"B\" }, { \"type\": \"named\", \"name\": \"intake\" } ] },"
                + " { \"type\": \"wait\", \"seconds\": 0.25 }"));
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertTrue(KineticAuto.load("Pickup"));
        assertEquals(0.0, (Double) topicValue("Kinetic/Auto/Time"), 0);
        KineticAutoPlan plan = KineticAuto.plan();
        int driveStep = plan.stepOf(new int[]{0, 0});
        int intakeStep = plan.stepOf(new int[]{0, 1});
        int waitStep = plan.stepOf(new int[]{1});
        assertTrue(driveStep >= 0 && intakeStep >= 0 && waitStep >= 0);

        KineticAuto.start();
        assertEquals(0.0, (Double) topicValue("Kinetic/Auto/Time"), 0);
        assertEquals(driveStep, ((Double) topicValue("Field/AutoStep")).intValue());
        Set<Integer> whileDriving = new LinkedHashSet<Integer>();
        for (int i = 0; i < 2000 && KineticAuto.isRunning() && !KineticAuto.currentPath().isEmpty(); i++) {
            clock.t += DT;
            drive.step(DT);
            KineticAuto.update();
            if (!KineticAuto.currentPath().isEmpty()) whileDriving.add(((Double) topicValue("Field/AutoStep")).intValue());
        }
        assertEquals(new LinkedHashSet<Integer>(Arrays.asList(driveStep)), whileDriving);
        assertEquals("the deadline interrupts the intake when the drive ends", "end", intakeLog.get(intakeLog.size() - 1));
        Set<Integer> rest = new LinkedHashSet<Integer>();
        runToEnd(2000, rest);
        assertTrue(rest.toString(), rest.contains(waitStep));
        assertTrue(KineticAuto.isFinished());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void publishesTheRoutePlanOnLoad() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertTrue(KineticAuto.load("Test"));
        Map<String, Object> route = routeTopic();
        String pf = "ftc".equals(Kinetic.fieldFrame()) ? "ftc" : "pedro";
        assertEquals("Test", route.get("name"));
        assertEquals("Test", route.get("id"));
        assertEquals(pf, route.get("frame"));
        assertEquals("red", route.get("alliance"));
        Map<String, Object> robot = (Map<String, Object>) route.get("robot");
        assertEquals(18.0, ((Number) robot.get("w")).doubleValue(), 1e-9);
        List<Object> steps = (List<Object>) route.get("steps");
        List<String> kinds = new ArrayList<String>();
        for (Object s : steps) kinds.add((String) ((Map<String, Object>) s).get("kind"));
        assertEquals(Arrays.asList("start", "drive", "marker", "marker", "score", "wait", "drive", "end"), kinds);
        Map<String, Object> start = (Map<String, Object>) steps.get(0);
        List<Object> pose = (List<Object>) start.get("pose");
        double[] q = KineticFrames.convertPoint("pedro", pf, 141.348, 24, 30);
        assertEquals(q[0], ((Number) pose.get(0)).doubleValue(), 1e-9);
        assertEquals(q[1], ((Number) pose.get(1)).doubleValue(), 1e-9);
        Map<String, Object> drive1 = (Map<String, Object>) steps.get(1);
        assertEquals("A", drive1.get("label"));
        assertTrue(((List<Object>) drive1.get("path")).size() >= 2 * 28);
        Map<String, Object> wait = (Map<String, Object>) steps.get(5);
        assertEquals("Wait 0.25 s", wait.get("label"));
        assertEquals(0.25, ((Number) wait.get("seconds")).doubleValue(), 1e-9);
        Map<String, Object> score = (Map<String, Object>) steps.get(4);
        assertEquals(0.5, ((Number) score.get("t1")).doubleValue() - ((Number) score.get("t0")).doubleValue(), 1e-9);
        Map<String, Object> end = (Map<String, Object>) steps.get(7);
        assertEquals(KineticAuto.plan().totalS(), ((Number) end.get("t0")).doubleValue(), 1e-9);
        assertEquals(KineticAuto.plan().totalS(), ((Number) route.get("totalSec")).doubleValue(), 1e-9);
        assertEquals("Test", topicValue("Kinetic/Auto/Name"));
        assertEquals(-1, ((Double) topicValue("Field/AutoStep")).intValue());
        String[] cmds = (String[]) topicValue("Kinetic/Auto/Commands");
        assertArrayEquals(new String[]{"intake", "score", "spinUp"}, cmds);
        String[] autos = (String[]) topicValue("Kinetic/Auto/Autos");
        assertArrayEquals(new String[]{"Collide", "Missing", "Test", "Unknown"}, autos);
    }

    @Test
    public void blueAllianceRunsTheMirroredPaths() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "blue";
        KineticAuto.configure(drive, o);
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        assertArrayEquals(new double[]{141.348 - 24, 30, Math.PI}, drive.setPoses.get(0), 1e-9);
        runToEnd(2000, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(141.348 - 100, drive.x, 1.0);
        assertEquals(60, drive.y, 1.0);
        assertEquals(0, wrapDeg(drive.h * KineticAutoMath.RAD2DEG - 0), 2.0);
        assertEquals("blue", routeTopic().get("alliance"));
    }

    @Test
    public void stopMidPathEndsTheMarkersAndStopsTheRobot() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        for (int i = 0; i < 40 && KineticAuto.isRunning(); i++) {
            clock.t += DT;
            drive.step(DT);
            KineticAuto.update();
        }
        assertEquals("A", KineticAuto.currentPath());
        assertEquals("the zoned intake marker runs", 1, intakeLog.size());
        assertTrue(drive.cx != 0);
        KineticAuto.stop();
        assertFalse(KineticAuto.isRunning());
        assertEquals("idle", KineticAuto.status());
        assertEquals("", KineticAuto.currentPath());
        assertEquals(Arrays.asList(intakeLog.get(0), "end"), intakeLog);
        assertEquals(0, drive.cx, 0);
        assertEquals(0, drive.cy, 0);
        assertEquals(0, drive.cw, 0);
        KineticAuto.update(); // no-op after stop
        assertEquals(0, drive.cx, 0);
    }

    @Test
    public void filesChangedMidRunAreNotReloaded() throws Exception {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        write("paths/B.kpath", path("B", new double[]{80, 30}, new double[]{40, 100}, 90, 180, null));
        KineticAuto.initLoop(); // ignored while running
        runToEnd(2000, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(100, drive.x, 1.0);
        assertEquals(60, drive.y, 1.0);
    }

    @Test
    public void aDrivetrainThatThrowsNeverThrowsIntoTheOpMode() {
        KineticDrivetrain bad = new KineticDrivetrain() {
            @Override
            public double[] pose() {
                return drive.pose();
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
                drive.setPose(x, y, headingRad);
            }

            @Override
            public void driveFieldRelative(double vx, double vy, double omega) {
                throw new IllegalStateException("motor unplugged");
            }
        };
        KineticAuto.configure(bad, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        for (int i = 0; i < 500 && KineticAuto.isRunning(); i++) {
            clock.t += DT;
            KineticAuto.update();
        }
        KineticAuto.stop();
        assertFalse(KineticAuto.isRunning());
        assertTrue(KineticAuto.warnings().length > 0);
    }

    @Test
    public void anAllianceChangeMidRunDoesNotMirrorTheNextPath() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        // someone flips the dashboard alliance chooser while path A runs: path B must still be the red one
        KineticAuto.setAlliance("blue");
        runToEnd(2000, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(100, drive.x, 1.0);
        assertEquals(60, drive.y, 1.0);
        KineticAuto.setAlliance(null);
    }

    @Test
    public void allianceChooserAndSetAllianceRebuildTheRoute() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertEquals("red", KineticAuto.alliance());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.setAlliance("blue");
        assertEquals("blue", KineticAuto.alliance());
        assertEquals("blue", routeTopic().get("alliance"));
        // setAlliance also set the match-wide alliance, which outlives it (TeleOp keeps it)
        KineticAuto.setAlliance(null);
        assertEquals("blue", Kinetic.alliance());
        assertEquals("blue", KineticAuto.alliance());
        // forgotten by robot code: the project's own again, and the chooser shows it
        Kinetic.setAlliance(null);
        assertEquals("red", KineticAuto.alliance());
        assertEquals("Red", KineticCore.get().topics().get(KineticAuto.T_ALLIANCE).value());
        com.kinetic.core.CoreTestAccess.set(KineticCore.get(), KineticAuto.T_ALLIANCE, "Blue");
        assertEquals("blue", KineticAuto.alliance());
        assertEquals("blue", Kinetic.alliance());
    }

    @Test
    public void theMatchWideAllianceWinsOverTheChooserAndTheChooserShowsIt() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertEquals("red", KineticAuto.alliance());
        Topic chooser = KineticCore.get().topics().get(KineticAuto.T_ALLIANCE);
        assertNotNull(chooser);
        Kinetic.setAlliance("blue");
        assertEquals("blue", KineticAuto.alliance());
        assertEquals("Blue", chooser.value());
    }

    @Test
    public void aPickOnTheAllianceChooserBecomesTheMatchWideAlliance() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        Kinetic.setAlliance("red");
        assertEquals("red", KineticAuto.alliance());
        com.kinetic.core.CoreTestAccess.set(KineticCore.get(), KineticAuto.T_ALLIANCE, "Blue");
        assertEquals("blue", KineticAuto.alliance());
        assertEquals("blue", Kinetic.alliance());
    }

    @Test
    public void aNewMatchWideAllianceEndsAnEarlierSetAlliance() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        KineticAuto.setAlliance("blue");
        assertEquals("blue", KineticAuto.alliance());
        Kinetic.setAlliance("red"); // the dashboard's alliance chip, through Match/Alliance
        assertEquals("red", KineticAuto.alliance());
    }

    @Test
    public void startingAnAutoFillsAnUnknownMatchWideAlliance() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Test"));
        KineticAuto.start();
        assertEquals("red", Kinetic.alliance());
        KineticAuto.stop();
    }

    @Test
    public void refuseModeDoesNotStartACollidingAuto() throws Exception {
        write(AutoFiles.PROJECT_FILE, project(box("box", 60, 110, 20, 12), "refuse"));
        KineticAuto.setFiles(files);
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertTrue(KineticAuto.load("Collide"));
        assertFalse(KineticAuto.issues().isEmpty());
        assertTrue(Arrays.toString(KineticAuto.warnings()), Arrays.toString(KineticAuto.warnings()).contains("box"));
        assertEquals("said in INIT, before START", "error", KineticAuto.status());
        assertTrue(Arrays.toString(KineticAuto.warnings()), Arrays.toString(KineticAuto.warnings()).contains("does not start"));
        KineticAuto.configure(drive, o);
        assertEquals("error", KineticAuto.status());
        KineticAuto.start();
        assertFalse(KineticAuto.isRunning());
        assertEquals("error", KineticAuto.status());
        runToEnd(50, null);
        assertEquals(0, drive.nonZeroCommands);
        assertEquals(0, drive.setPoses.size());
    }

    @Test
    public void warnModeStartsACollidingAutoWithAWarning() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertTrue(KineticAuto.load("Collide"));
        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        String[] w = (String[]) topicValue("Kinetic/Auto/Warnings");
        assertTrue(Arrays.toString(w), Arrays.toString(w).contains("enters “box”"));
        runToEnd(2000, null);
        assertTrue(KineticAuto.isFinished());
    }

    @Test
    public void missingPathsKeepTheAutoFromStarting() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertFalse(KineticAuto.load("Missing"));
        assertEquals("error", KineticAuto.status());
        assertTrue(Arrays.toString(KineticAuto.warnings()), Arrays.toString(KineticAuto.warnings()).contains("Nope"));
        KineticAuto.start();
        assertFalse(KineticAuto.isRunning());
        assertEquals(0, drive.nonZeroCommands);
        assertFalse(KineticAuto.load("NoSuchAuto"));
        assertTrue(Arrays.toString(KineticAuto.warnings()).contains("There is no auto “NoSuchAuto”"));
    }

    @Test
    public void unknownNamedCommandsWarnAndRunAsNoOps() {
        KineticAuto.configure(drive, new KineticAuto.Options());
        assertTrue(KineticAuto.load("Unknown"));
        assertTrue(Arrays.toString(KineticAuto.warnings()).contains("Unknown command “doesNotExist”"));
        KineticAuto.start();
        runToEnd(10, null);
        assertTrue(KineticAuto.isFinished());
    }

    @Test
    public void startWithoutConfigureIsAnError() {
        KineticAuto.start();
        assertEquals("error", KineticAuto.status());
        assertFalse(KineticAuto.isRunning());
        KineticAuto.update();
        KineticAuto.stop();
    }

    @Test
    public void initLoopUsesTheChooserAndHotReloadsChangedFiles() throws Exception {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        o.chooserTopic = "Auto/RunnerTestRoutine";
        KineticAuto.configure(drive, o);
        KineticAuto.initLoop();
        // the chooser defaults to the first auto
        assertEquals("Collide", KineticAuto.loadedAuto());
        // the driver picks "Test" on the dashboard
        Topic chooser = KineticCore.get().topics().get("Auto/RunnerTestRoutine");
        assertNotNull(chooser);
        KineticCore.get().topics().setValue(chooser, "Test", KineticCore.now());
        clock.t += 2;
        KineticAuto.initLoop();
        assertEquals("Test", KineticAuto.loadedAuto());
        double before = KineticAuto.plan().totalS();

        // the desktop app sends a longer path B
        write("paths/B.kpath", path("B", new double[]{80, 30}, new double[]{110, 100}, 90, 180, null));
        KineticAuto.initLoop(); // within a second of the last check: no reload yet
        assertEquals(before, KineticAuto.plan().totalS(), 0);
        clock.t += 1.5;
        KineticAuto.initLoop();
        assertTrue(KineticAuto.plan().totalS() > before + 0.5);
        assertEquals("Test", KineticAuto.loadedAuto());
    }

    @Test
    public void pathfindToDrivesAroundANoGoArea() throws Exception {
        write(AutoFiles.PROJECT_FILE, project(box("wall", 70, 70, 12, 60), "warn"));
        KineticAuto.setFiles(files);
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        drive.setPose(40, 70, 0);
        KineticAuto.start(KineticAuto.pathfindTo(100, 70, 0));
        assertTrue(KineticAuto.isRunning());
        runToEnd(3000, null);
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isFinished());
        assertEquals(100, drive.x, 1.0);
        assertEquals(70, drive.y, 1.0);
        // the robot center never entered the wall (x 64..76, y 40..100)
        for (double[] p : drive.trace) {
            assertFalse("inside the wall at " + p[0] + ", " + p[1], p[0] > 64 && p[0] < 76 && p[1] > 40 && p[1] < 100);
        }
    }

    @Test
    public void pathCommandAndAutoCommandCompose() {
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        drive.setPose(24, 30, 0);
        KineticAuto.start(KineticCommands.sequential(KineticAuto.pathCommand("A"), KineticCommands.named("score")));
        runToEnd(1000, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(80, drive.x, 1.0);
        assertEquals(1, scores);
        assertEquals(1, spinUps);

        drive.setPose(24, 30, 0);
        KineticAuto.start(KineticAuto.autoCommand("Test"));
        runToEnd(2000, null);
        assertTrue(KineticAuto.isFinished());
        assertEquals(100, drive.x, 1.0);
        assertEquals(2, scores);
    }
}
