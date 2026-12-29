// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticClock;
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.GamepadState;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.Topic;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;

import org.junit.AfterClass;
import org.junit.Assume;
import org.junit.BeforeClass;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * {@code --profile template}: the starter template's robot on the drive plant. Runs what
 * {@code KineticSim.main} and {@code run()} do for the profile (the drive rig, the template robot, its devices, and its
 * registrations), without the server, then checks the step's acceptance lines:
 * <ul>
 *   <li>every topic the template's {@code layout.json} names is published within 2 s of TeleOp (the monitor's
 *   {@code HW/*} readings when the hardware monitor samples, and the camera card's built-in Limelight defaults through
 *   the roles the app looks up on the robot's camera, "Vision"), and every role the layout binds that a robot with no
 *   game mechanisms has;</li>
 *   <li>the tunables hold the groups of the compiled fixture {@code RobotConstants}, and its
 *   placeholders (Team and Hardware) are left out;</li>
 *   <li>both template autos finish on the plant, inside the field;</li>
 *   <li>the template's OpModes publish the resolved selection as {@code Setup/<target id>}
 * with the template's names and value types, pinned against the fixture and the app's motor catalog;</li>
 *   <li>the level camera of a default run sees a low tag from the start pose, and "Kinetic Device Tester" drives the
 *   drive motors on the plant.</li>
 * </ul>
 * Needs {@code app/tests/fixtures/template/RobotConstants.java}, which the run-sim-tests scripts compile against
 * {@code robot/sdkstubs}.
 */
public class TemplateProfileTest {
    /** The template's example autos (robot/sim/assets/template/kinetic/autos). */
    static final String[] AUTOS = {"Drive forward and park", "Square test"};
    /** The camera card's built-in target topics (CAMERA_DEFAULTS in CameraWidget.tsx) and the roles they fall back to. */
    static final String[][] CAMERA_DEFAULTS = {{"Limelight/tx", "tx"}, {"Limelight/ty", "ty"},
            {"Limelight/valid", "visionValid"}};
    /**
     * Binds this server-less test leaves out: a robot with no game mechanisms leaves gamePiece and mechanism unbound
     * (as a template robot with every mechanism off), and the core publishes the loop time ("Robot/LoopMs", role
     * loopTime) from the robot's Kinetic.loop() calls only while its server runs (the SIM gate checks it).
     */
    static final Set<String> SKIPPED_BINDS = new LinkedHashSet<String>(Arrays.asList("gamePiece", "mechanism",
            "loopTime"));
    /** The roles each bind of the layout looks for (BIND_CATALOG in roleBind.ts), when the entry names none. */
    static final Map<String, String> BIND_ROLES = new LinkedHashMap<String, String>();

    static {
        BIND_ROLES.put("battery", "batteryVolts");
        BIND_ROLES.put("heading", "heading");
        BIND_ROLES.put("speed", "chassisSpeeds");
        BIND_ROLES.put("vision", "visionValid");
        BIND_ROLES.put("tagCount", "tagCount");
    }

    static File examples;
    static KineticSim sim;
    static TemplateRobot robot;
    static KineticSim.SimOpModeControl ops;
    static Object savedBackend, savedPitch;

    @BeforeClass
    public static void setUp() {
        examples = TemplateRobot.findExamples();
        assertNotNull("robot/sim/assets/template/kinetic not found", examples);
        sim = new KineticSim();
        sim.applySeed(SimOptions.defaultSeed(SimOptions.PROFILE_TEMPLATE));
        sim.simClock = true; // as --headless: every timer reads simulated time
        sim.simHubs = new SimHubs(sim, SimOptions.defaultHubs(SimOptions.PROFILE_TEMPLATE));
        sim.driveRig = new DriveRig(new DrivePlant.Truth(), null, 1, sim.simHubs, sim.simGamepads);
        File cat = MechanismProfileArmChecksTest.appCatalog();
        robot = new TemplateRobot(sim, 1, cat != null ? MotorModel.Catalog.load(cat) : null);
        sim.templateRobot = robot;
        for (String m : TemplateRobot.MOTORS) sim.motors.put(m, new double[3]);
        robot.setUp();
        sim.simHubs.readToggles();
        KineticSim.loopDelayMs();
        KineticCommands.setClock(new KineticClock() {
            @Override
            public double nowS() {
                return sim.simTime;
            }
        });
        robot.autoFiles = new AutoFiles(examples, null);
        ops = sim.new SimOpModeControl();
        // a camera pitched up 40 degrees on a Limelight sees the simulator's tags from the start pose
        savedBackend = robot.value("Vision.BACKEND");
        savedPitch = robot.value("Vision.CAMERA_PITCH_DEG");
        assertTrue(robot.set("Vision.BACKEND", "limelight"));
        assertTrue(robot.set("Vision.CAMERA_PITCH_DEG", -50.0));
    }

    @AfterClass
    public static void tearDown() {
        if (ops != null) {
            ops.stop();
            sim.step(0);
        }
        if (robot != null) {
            robot.set("Vision.BACKEND", savedBackend);
            robot.set("Vision.CAMERA_PITCH_DEG", savedPitch);
        }
        KineticAuto.reset();
        KineticNamedCommands.clear();
        KineticCommands.setClock(null);
        Kinetic.odometry(TemplateRobot.ODOMETRY).publishHeading(false); // as the demo robot (same JVM) left it
    }

    private static Map<String, Topic> published() {
        Map<String, Topic> m = new LinkedHashMap<String, Topic>();
        for (Topic t : KineticCore.get().topics().all()) m.put(t.name, t);
        return m;
    }

    private static boolean hasRole(Map<String, Topic> topics, String role, String group) {
        for (Topic t : topics.values()) {
            Map<String, Object> meta = t.meta();
            if (meta == null || !role.equals(meta.get("role"))) continue;
            if (group == null || group.equals(meta.get("group"))) return true;
        }
        return false;
    }

    private static int tick;

    private static void steps(int n) {
        for (int i = 0; i < n; i++) sim.step(tick++);
    }

    /** Every non-empty topic name in a widget config: "topic", "...Topic", and the mecanum card's fl, fr, bl, br. */
    @SuppressWarnings("unchecked")
    private static void topicNames(Object v, String key, Set<String> out) {
        if (v instanceof Map) {
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) {
                if ("roles".equals(e.getKey())) continue;
                topicNames(e.getValue(), e.getKey(), out);
            }
        } else if (v instanceof List) {
            for (Object o : (List<Object>) v) topicNames(o, key, out);
        } else if (v instanceof String && key != null && !((String) v).isEmpty()) {
            if ("topic".equals(key) || key.endsWith("Topic") || Arrays.asList("fl", "fr", "bl", "br").contains(key)) {
                out.add((String) v);
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> widgets() throws Exception {
        String text = new String(Files.readAllBytes(new File(examples, "layout.json").toPath()), "UTF-8");
        Map<String, Object> layout = (Map<String, Object>) Json.parse(text);
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        for (Object tab : (List<Object>) layout.get("tabs")) {
            for (Object w : (List<Object>) ((Map<String, Object>) tab).get("widgets")) out.add((Map<String, Object>) w);
        }
        assertFalse(out.isEmpty());
        return out;
    }

    @Test
    public void theProfileIsTheTemplatesRobot() {
        assertTrue(SimOptions.isProfile(SimOptions.PROFILE_TEMPLATE));
        assertEquals(1L, SimOptions.defaultSeed(SimOptions.PROFILE_TEMPLATE));
        List<String> names = new ArrayList<String>();
        for (OpModeInfo o : sim.opModeList()) names.add(o.name);
        assertEquals(Arrays.asList("TeleOp", "Vision check", "Auto", KineticCore.DRIVE_TUNING_OPMODE,
                KineticCore.DEVICE_TESTER_OPMODE), names);
        // no game mechanisms: the drive motors, the localizer, the IMU, and the camera only
        Set<String> devices = new TreeSet<String>();
        for (DeviceInfo d : sim.devices.profile()) devices.add(d.name);
        assertEquals(new TreeSet<String>(Arrays.asList("backLeft", "backRight", "frontLeft", "frontRight", "imu",
                "limelight", "pinpoint")), devices);
        assertEquals(new TreeSet<String>(Arrays.asList(TemplateRobot.MOTORS)), new TreeSet<String>(sim.motors.keySet()));
        assertTrue(sim.crServos.isEmpty());
        assertTrue(robot.summary().contains("no game mechanisms"));
    }

    @Test
    public void everyTopicTheLayoutNamesIsPublishedWithinTwoSeconds() throws Exception {
        ops.init(TemplateRobot.TELEOP);
        steps(1);
        sim.driveRig.plant.place(TemplateRobot.START_X, TemplateRobot.START_Y, TemplateRobot.START_H);
        ops.start(TemplateRobot.TELEOP);
        steps(100); // 2 s
        // the app's hardware monitor samples the devices (HW/<motor>/power and the rest)
        sim.devices.sample(KineticCore.get(), false);
        Map<String, Topic> topics = published();
        List<String> missing = new ArrayList<String>();
        for (Map<String, Object> w : widgets()) {
            Set<String> names = new LinkedHashSet<String>();
            topicNames(w.get("config"), null, names);
            for (String name : names) {
                String role = null;
                if ("camera".equals(w.get("type"))) {
                    for (String[] d : CAMERA_DEFAULTS) if (d[0].equals(name)) role = d[1];
                }
                boolean ok = role != null ? hasRole(topics, role, TemplateRobot.VISION) : topics.containsKey(name);
                if (!ok) missing.add(w.get("id") + ": " + name);
            }
        }
        assertTrue("named in layout.json but not published: " + missing, missing.isEmpty());
        // the template's own names
        for (String name : new String[]{"Field/Robot", "Robot/Velocity", "Robot/HeadingDeg", "Drive/frontLeft/power",
                "Drive/backRight/velocity", "Drive/Chassis", "Drive/Command", "Field/Vision", "Vision/valid",
                "Vision/tx", "Vision/tagCount"}) {
            assertTrue(name, topics.containsKey(name));
        }
        assertEquals(Boolean.TRUE, topics.get("Vision/valid").value());
        assertEquals("ftc", topics.get("Field/Vision").meta().get("frame"));
        assertEquals("mecanum", topics.get("Drive/frontLeft/power").meta().get("driveType"));
        assertEquals("heading", topics.get("Robot/HeadingDeg").meta().get("role"));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void everyBindOfTheLayoutFindsItsRole() throws Exception {
        ops.init(TemplateRobot.TELEOP);
        steps(1);
        ops.start(TemplateRobot.TELEOP);
        steps(100);
        Map<String, Topic> topics = published();
        Set<String> missing = new TreeSet<String>();
        for (Map<String, Object> w : widgets()) {
            Map<String, Object> config = (Map<String, Object>) w.get("config");
            Object roles = config == null ? null : config.get("roles");
            if (!(roles instanceof List)) continue;
            for (Object o : (List<Object>) roles) {
                Map<String, Object> r = (Map<String, Object>) o;
                String bind = (String) r.get("bind");
                if (SKIPPED_BINDS.contains(bind)) continue;
                boolean ok;
                if ("position".equals(bind)) ok = topics.containsKey("Field/Robot");
                else if (r.get("role") instanceof String) ok = hasRole(topics, (String) r.get("role"), null);
                else ok = BIND_ROLES.containsKey(bind) && hasRole(topics, BIND_ROLES.get(bind), null);
                if (!ok) missing.add(w.get("id") + ": " + bind);
            }
        }
        assertTrue("binds with no topic: " + missing, missing.isEmpty());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void theTunablesHoldTheRobotConstantsGroups() {
        assertNotNull("RobotConstants was not compiled in", robot.constants);
        List<Object> groups = KineticCore.get().tunables().groupsJson();
        Set<String> names = new TreeSet<String>();
        for (Object g : groups) {
            Map<String, Object> m = (Map<String, Object>) g;
            if (String.valueOf(m.get("className")).startsWith(TemplateRobot.CONSTANTS_CLASS)) {
                names.add((String) m.get("name"));
            }
        }
        for (String g : new String[]{"Drive", "Localizer", "Lift", "Arm", "Flywheel", "Turret", "Intake", "Claw",
                "Vision", "Field", "Controls", "Auto"}) {
            boolean found = false;
            for (String n : names) found |= n.equals(g) || n.endsWith("." + g);
            assertTrue("group " + g + " in " + names, found);
        }
        for (String n : names) {
            assertFalse("placeholders are not tunable: " + n, n.endsWith("Team") || n.endsWith("Hardware"));
        }
        // labels and units come from @KineticTunable; the simulated robot has a camera
        Map<String, Object> speed = null;
        for (Object g : groups) {
            for (Object f : (List<Object>) ((Map<String, Object>) g).get("fields")) {
                Map<String, Object> fm = (Map<String, Object>) f;
                if ("TeleOp drive speed".equals(fm.get("label"))) speed = fm;
            }
        }
        assertNotNull("the TeleOp drive speed tunable", speed);
        assertEquals("power", speed.get("units"));
        assertEquals(Boolean.TRUE, robot.value("Vision.ENABLED"));
    }

    @Test
    public void bothAutosFinishOnThePlantInsideTheField() {
        double margin = 9; // half the template robot's 18 in footprint
        for (String auto : AUTOS) {
            ops.init(TemplateRobot.AUTO);
            steps(1);
            Topic chooser = KineticCore.get().topics().get("Auto/Routine");
            assertNotNull("the auto chooser", chooser);
            KineticCore.get().topics().setValue(chooser, auto, KineticCore.now());
            steps(5); // init_loop loads the auto and puts the robot on its start pose
            assertEquals(auto, KineticAuto.loadedAuto());
            ops.start(TemplateRobot.AUTO);
            int wallStops = robot.wallStops;
            DrivePlant p = sim.driveRig.plant;
            double minX = p.x(), maxX = p.x(), minY = p.y(), maxY = p.y();
            int n = 0;
            for (; n < 1500 && !KineticAuto.isFinished(); n++) {
                steps(1);
                minX = Math.min(minX, p.x());
                maxX = Math.max(maxX, p.x());
                minY = Math.min(minY, p.y());
                maxY = Math.max(maxY, p.y());
            }
            assertTrue(auto + " finished (status " + KineticAuto.status() + ")", KineticAuto.isFinished());
            assertEquals(KineticAuto.STATUS_FINISHED, KineticAuto.status());
            String where = auto + ": x " + minX + " to " + maxX + ", y " + minY + " to " + maxY;
            assertTrue(where, minX >= margin && maxX <= KineticSim.FIELD - margin);
            assertTrue(where, minY >= margin && maxY <= KineticSim.FIELD - margin);
            assertEquals(auto + " reached a field wall", wallStops, robot.wallStops);
            // it ended near where its last path ends, (60, 36) for the drive forward and back at (60, 12) for the
            // square: the template's starting gains are untuned, so within a few inches
            double[] end = "Square test".equals(auto) ? new double[]{60, 12} : new double[]{60, 36};
            assertEquals(where, end[0], p.x(), 6);
            assertEquals(where, end[1], p.y(), 6);
            for (String c : TemplateRobot.NAMED_COMMANDS) assertTrue(c, KineticNamedCommands.has(c));
            ops.stop();
            steps(1);
        }
    }

    @Test
    public void teleOpStopsAtTheFieldWall() {
        ops.init(TemplateRobot.TELEOP);
        steps(1);
        DrivePlant p = sim.driveRig.plant;
        p.place(TemplateRobot.START_X, KineticSim.FIELD - 30, TemplateRobot.START_H); // facing the far wall
        ops.start(TemplateRobot.TELEOP);
        int wallStops = robot.wallStops;
        GamepadState g = new GamepadState();
        g.left_stick_y = -1; // full forward
        sim.gamepad1 = g;
        try {
            steps(150); // 3 s: far enough to leave the field without a wall
        } finally {
            sim.gamepad1 = null;
            ops.stop();
            steps(1);
        }
        assertTrue("stopped at the wall", robot.wallStops > wallStops);
        assertTrue("y " + p.y(), p.y() <= KineticSim.FIELD - TemplateRobot.HALF_SIZE_IN + 1e-9);
        assertTrue("y " + p.y(), p.y() > KineticSim.FIELD - 20);
    }

    // ------------------------------------------------------------------------------------------------ Setup topics

    private static Object topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        return t == null ? null : t.value();
    }

    /** Sets fields for one block and puts every one back afterward. */
    private static final class Fields {
        final Map<String, Object> saved = new LinkedHashMap<String, Object>();

        void set(String path, Object v) {
            if (!saved.containsKey(path)) saved.put(path, robot.value(path));
            assertTrue(path, robot.set(path, v));
        }

        void restore() {
            for (Map.Entry<String, Object> e : saved.entrySet()) robot.set(e.getKey(), e.getValue());
        }
    }

    /** The SDK's goBILDA 4-bar pod resolution, as the template's Catalog.Pod holds it (a float). */
    static final double POD_4BAR = 19.89436789f;

    @Test
    public void initPublishesTheResolvedSelectionUnderTheTemplatesNames() {
        Assume.assumeNotNull(robot.constants);
        ops.init(TemplateRobot.TELEOP);
        steps(1);
        // pinned against the fixture RobotConstants (selectors and typed mechanism ticks) and the app's catalog row
        Map<String, Object> want = new LinkedHashMap<String, Object>();
        want.put("Setup/Setup.DRIVE_MOTOR", "gobilda-5203-312");
        want.put("Setup/Setup.ODOMETRY_POD", "gobilda-4bar");
        want.put("Setup/Localizer.TYPE", "pinpoint");
        want.put("Setup/Vision.BACKEND", "limelight"); // this class runs the Limelight (setUp)
        want.put("Setup/Drive.TICKS_PER_REV", 537.7); // 0 in the fixture: gobilda-5203-312's encoderCountsPerRev
        want.put("Setup/Localizer.PINPOINT_POD_TICKS_PER_MM", POD_4BAR); // 0: the SDK pod's float
        want.put("Setup/Localizer.DEAD_WHEEL_TICKS_PER_IN", POD_4BAR * 25.4); // 0: the pod x 25.4
        want.put("Setup/Mechanisms.Lift.TICKS_PER_IN", 114.4); // typed
        want.put("Setup/Mechanisms.Arm.TICKS_PER_DEG", 3.96);
        want.put("Setup/Mechanisms.Turret.TICKS_PER_DEG", 3.0);
        want.put("Setup/Mechanisms.Flywheel.TICKS_PER_REV", 28.0);
        Map<String, Object> got = robot.setupTopics();
        assertEquals(new ArrayList<String>(want.keySet()), new ArrayList<String>(got.keySet()));
        for (Map.Entry<String, Object> e : want.entrySet()) {
            Object v = topic(e.getKey());
            assertNotNull(e.getKey() + " published", v);
            if (e.getValue() instanceof String) {
                assertEquals(e.getKey(), e.getValue(), v);
            } else {
                assertTrue(e.getKey() + " is a number: " + v, v instanceof Number);
                assertEquals(e.getKey(), (Double) e.getValue(), ((Number) v).doubleValue(), 1e-9);
                assertEquals(e.getKey(), (Double) e.getValue(), (Double) got.get(e.getKey()), 1e-9);
            }
        }
        ops.stop();
        steps(1);
    }

    @Test
    public void autoResolvesOnTheConfiguredDevicesAndZeroDerives() {
        Assume.assumeNotNull(robot.constants);
        Fields f = new Fields();
        try {
            f.set("Localizer.TYPE", "auto");
            f.set("Vision.BACKEND", "auto");
            Map<String, Object> t = robot.setupTopics();
            assertEquals("pinpoint", t.get("Setup/Localizer.TYPE")); // the configured Pinpoint
            assertEquals("limelight", t.get("Setup/Vision.BACKEND")); // the configured Limelight 3A
            assertFalse(t.containsValue("auto"));
            // another catalog motor, and the swingarm pod
            f.set("Setup.DRIVE_MOTOR", "gobilda-5203-435");
            f.set("Setup.ODOMETRY_POD", "gobilda-swingarm");
            t = robot.setupTopics();
            assertEquals(384.5, (Double) t.get("Setup/Drive.TICKS_PER_REV"), 1e-9);
            assertEquals((double) 13.26291192f, (Double) t.get("Setup/Localizer.PINPOINT_POD_TICKS_PER_MM"), 0);
            assertEquals(13.26291192f * 25.4, (Double) t.get("Setup/Localizer.DEAD_WHEEL_TICKS_PER_IN"), 1e-9);
            // a typed non-zero value wins over the derived one
            f.set("Drive.TICKS_PER_REV", 500.0);
            assertEquals(500.0, (Double) robot.setupTopics().get("Setup/Drive.TICKS_PER_REV"), 0);
            // custom (and sdk, with no SDK motor type here) derive nothing: the field's 0 is sent
            f.set("Drive.TICKS_PER_REV", 0.0);
            f.set("Setup.DRIVE_MOTOR", "custom");
            f.set("Setup.ODOMETRY_POD", "custom");
            t = robot.setupTopics();
            assertEquals("custom", t.get("Setup/Setup.DRIVE_MOTOR"));
            assertEquals(0.0, (Double) t.get("Setup/Drive.TICKS_PER_REV"), 0);
            assertEquals(0.0, (Double) t.get("Setup/Localizer.PINPOINT_POD_TICKS_PER_MM"), 0);
            f.set("Setup.DRIVE_MOTOR", "sdk");
            assertEquals(0.0, (Double) robot.setupTopics().get("Setup/Drive.TICKS_PER_REV"), 0);
            // an id the template does not know publishes nothing for that selector (validation reports it)
            f.set("Setup.DRIVE_MOTOR", "no-such-motor");
            f.set("Localizer.TYPE", "Pinpoint");
            t = robot.setupTopics();
            assertFalse(t.containsKey("Setup/Setup.DRIVE_MOTOR"));
            assertFalse(t.containsKey("Setup/Localizer.TYPE"));
            assertTrue(t.containsKey("Setup/Drive.TICKS_PER_REV"));
            // a mechanism field at 0 with no MOTOR constant derives from the template's default id, as its
            // HardwareSelection.Inputs does (arm gobilda-5203-117: 1425.1 x 1 / 360; flywheel gobilda-5203-6000: 28);
            // the lift has no spool diameter yet, so it derives nothing and sends 0
            f.set("Mechanisms.Arm.TICKS_PER_DEG", 0.0);
            f.set("Mechanisms.Flywheel.TICKS_PER_REV", 0.0);
            f.set("Mechanisms.Lift.TICKS_PER_IN", 0.0);
            t = robot.setupTopics();
            assertEquals(1425.1 / 360, (Double) t.get("Setup/Mechanisms.Arm.TICKS_PER_DEG"), 1e-9);
            assertEquals(28.0, (Double) t.get("Setup/Mechanisms.Flywheel.TICKS_PER_REV"), 1e-9);
            assertEquals(0.0, (Double) t.get("Setup/Mechanisms.Lift.TICKS_PER_IN"), 0);
        } finally {
            f.restore();
        }
    }

    @Test
    public void aTicksFieldTunedLiveIsSentAgain() {
        Assume.assumeNotNull(robot.constants);
        Fields f = new Fields();
        try {
            ops.init(TemplateRobot.TELEOP);
            steps(1);
            ops.start(TemplateRobot.TELEOP);
            steps(1);
            assertEquals(537.7, ((Number) topic("Setup/Drive.TICKS_PER_REV")).doubleValue(), 1e-9);
            f.set("Drive.TICKS_PER_REV", 600.0);
            steps(1);
            assertEquals(600.0, ((Number) topic("Setup/Drive.TICKS_PER_REV")).doubleValue(), 0);
            f.set("Drive.TICKS_PER_REV", 0.0);
            steps(1);
            assertEquals(537.7, ((Number) topic("Setup/Drive.TICKS_PER_REV")).doubleValue(), 1e-9);
        } finally {
            f.restore();
            ops.stop();
            steps(1);
        }
    }

    /** The app's reader (app/src/lib/templateSetup.ts), found above the test classes or the working folder; or null. */
    static File appFile(String rel) {
        File cat = MechanismProfileArmChecksTest.appCatalog(); // app/shared/motorCatalog.json
        if (cat == null) return null;
        File f = new File(cat.getParentFile().getParentFile(), rel);
        return f.isFile() ? f : null;
    }

    @Test
    public void theTopicsAreTheOnesTheAppReads() throws Exception {
        File ts = appFile("src/lib/templateSetup.ts".replace('/', File.separatorChar));
        Assume.assumeNotNull(ts);
        String text = new String(Files.readAllBytes(ts.toPath()), "UTF-8");
        Matcher prefix = Pattern.compile("SETUP_TOPIC_PREFIX = '([^']*)'").matcher(text);
        assertTrue(prefix.find());
        assertEquals(TemplateRobot.SETUP_PREFIX, prefix.group(1));
        Set<String> selectors = new TreeSet<String>();
        Matcher sel = Pattern.compile("TEMPLATE_SELECTORS = \\{([^}]*)\\}").matcher(text);
        assertTrue(sel.find());
        Matcher id = Pattern.compile("'([A-Za-z_.]+)'").matcher(sel.group(1));
        while (id.find()) selectors.add(id.group(1));
        for (String s : TemplateRobot.SETUP_SELECTORS) assertTrue(s + " in " + selectors, selectors.contains(s));
        Set<String> ticks = new TreeSet<String>();
        Matcher d = Pattern.compile("DERIVED_TICKS[^=]*= \\{(.*?)\\n\\};", Pattern.DOTALL).matcher(text);
        assertTrue(d.find());
        Matcher key = Pattern.compile("(?m)^\\s*'([A-Za-z_.]+)':").matcher(d.group(1));
        while (key.find()) ticks.add(key.group(1));
        assertEquals(ticks, new TreeSet<String>(Arrays.asList(TemplateRobot.SETUP_TICKS)));
    }

    // ------------------------------------------------------------------------------------------------ INIT validation

    /** The configured devices without the named ones. */
    private static List<DeviceInfo> without(String... names) {
        List<DeviceInfo> out = new ArrayList<DeviceInfo>();
        for (DeviceInfo d : TemplateRobot.configuredDevices()) {
            if (!Arrays.asList(names).contains(d.name)) out.add(d);
        }
        return out;
    }

    @Test
    public void aMissingLocalizerDeviceStopsInitWithTheTemplatesError() {
        Assume.assumeNotNull(robot.constants);
        Fields f = new Fields();
        final List<String[]> logs = new ArrayList<String[]>();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                synchronized (logs) {
                    logs.add(new String[]{level, src, msg});
                }
            }
        });
        try {
            // an explicit OTOS on a robot with a Pinpoint: HardwareValidation.checkI2c's words
            f.set("Localizer.TYPE", "otos");
            String want = "1 hardware problem stop INIT:\nOdometry (otos): no SparkFun OTOS named \"otos\". Configured "
                    + "odometry devices: pinpoint. Set Localizer.TYPE = \"pinpoint\".";
            assertEquals(want, robot.initError());
            for (String opMode : new String[]{TemplateRobot.TELEOP, TemplateRobot.AUTO, TemplateRobot.VISION_CHECK}) {
                logs.clear();
                ops.init(opMode);
                steps(1);
                assertEquals(opMode, "STOPPED", sim.state);
                assertEquals(opMode, "STOPPED", KineticCore.get().opModeState());
                boolean logged = false;
                synchronized (logs) {
                    for (String[] l : logs) {
                        if ("error".equals(l[0]) && TemplateRobot.SETUP_LOG_SOURCE.equals(l[1]) && want.equals(l[2])) {
                            logged = true;
                        }
                    }
                }
                assertTrue(opMode + " logs the error under Setup", logged);
                // the template sends the resolution even when INIT stops
                assertEquals("otos", topic("Setup/Localizer.TYPE"));
            }
            // a START in the same step as INIT never runs the OpMode
            ops.init(TemplateRobot.TELEOP);
            ops.start(TemplateRobot.TELEOP);
            steps(5);
            assertEquals("STOPPED", sim.state);
            assertEquals(0, sim.driveRig.plant.power(0), 1e-9);
            // with the configured device selected, INIT goes on
            f.set("Localizer.TYPE", "pinpoint");
            assertNull(robot.initError());
            ops.init(TemplateRobot.TELEOP);
            steps(1);
            assertEquals("INIT", sim.state);
        } finally {
            KineticCore.get().setLogSink(null);
            ops.stop();
            steps(1);
            f.restore();
        }
    }

    @Test
    public void everyMissingDriveAndLocalizerDeviceIsListedAndAutoFallsBack() {
        Assume.assumeNotNull(robot.constants);
        Fields f = new Fields();
        try {
            // no Pinpoint and no backRight: both rows, drive first, in the template's words
            robot.devices = without("pinpoint", "backRight");
            f.set("Localizer.TYPE", "pinpoint");
            assertEquals("2 hardware problems stop INIT:\n"
                    + "Drive (mecanum): no motor named \"backRight\". Configured motors: backLeft, frontLeft, "
                    + "frontRight. Rename them in the Driver Station configuration, or change "
                    + "RobotConstants.Hardware.BACK_RIGHT.\n"
                    + "Odometry (pinpoint): no goBILDA Pinpoint named \"pinpoint\". Configured odometry devices: none. "
                    + "Configure it, or set Localizer.TYPE to the odometry the robot has.", robot.initError());
            // dead wheels: each encoder port, then the hub IMU deadWheels2 needs
            robot.devices = without("imu");
            f.set("Localizer.TYPE", "deadWheels2");
            String motors = "Configured motors: backLeft, backRight, frontLeft, frontRight. ";
            assertEquals("3 hardware problems stop INIT:\n"
                    + "Odometry (deadWheels2): no encoder port named \"parLeft\". " + motors + "Name the port in the "
                    + "configuration, or change RobotConstants.Hardware.PAR_LEFT.\n"
                    + "Odometry (deadWheels2): no encoder port named \"perp\". " + motors + "Name the port in the "
                    + "configuration, or change RobotConstants.Hardware.PERP.\n"
                    + "Odometry deadWheels2 needs a heading, and no IMU named \"imu\" is configured. Configure the hub "
                    + "IMU as \"imu\", or use a localizer with its own heading (pinpoint, otos, or deadWheels3).",
                    robot.initError());
            // auto falls back without a word: no Pinpoint, so the drive encoders and the hub IMU
            robot.devices = without("pinpoint");
            f.set("Localizer.TYPE", "auto");
            assertEquals("driveEncoders", robot.setupTopics().get("Setup/Localizer.TYPE"));
            assertNull(robot.initError());
            // a missing camera does not stop INIT (the template turns vision off), and an unknown id is not a device
            robot.devices = without("limelight");
            f.set("Localizer.TYPE", "Pinpoint");
            f.set("Vision.BACKEND", "limelight");
            assertNull(robot.initError());
        } finally {
            robot.devices = TemplateRobot.configuredDevices();
            f.restore();
        }
    }

    // ------------------------------------------------------------------------------------------------ low tags

    @Test
    public void theLevelCameraSeesALowTagFromTheStartPose() {
        Fields f = new Fields();
        try {
            // the template's own camera: a webcam 8 in up, level
            f.set("Vision.BACKEND", "webcam");
            f.set("Vision.CAMERA_PITCH_DEG", -90.0);
            f.set("Vision.CAMERA_UP_IN", 8.0);
            ops.init(TemplateRobot.VISION_CHECK);
            steps(1);
            sim.driveRig.plant.place(TemplateRobot.START_X, TemplateRobot.START_Y, TemplateRobot.START_H);
            steps(3);
            assertTrue("a tag in view", sim.vision.llValid);
            List<Integer> ids = new ArrayList<Integer>();
            for (int i : sim.vision.llTagIds) ids.add(i);
            assertTrue("the low tag toward the audience wall: " + ids, ids.contains(TemplateRobot.LOW_FIRST_TAG));
            assertTrue(((Number) topic("Vision/tagCount")).intValue() >= 1);
            assertEquals(Boolean.TRUE, topic("Vision/valid"));
            // generic: four tags, clear of the demo tags' ids, low enough for a level camera
            SimCamera.Tag[] low = TemplateRobot.lowTags();
            assertEquals(4, low.length);
            for (SimCamera.Tag t : low) {
                assertTrue(t.id >= TemplateRobot.LOW_FIRST_TAG && t.id < TemplateRobot.LOW_FIRST_TAG + 4);
                assertTrue(t.center()[2] < 12);
            }
            // --tag-layout's tags replace the demo and low tags
            SimCamera.Tag[] saved = sim.vision.simLayoutTags, red = sim.vision.simTagsRed,
                blue = sim.vision.simTagsBlue;
            SimCamera.Tag[] layout = {new SimCamera.Tag(7, 10, 10, 6, 0, 1, 0, 4)};
            try {
                sim.vision.simLayoutTags = layout;
                sim.vision.simTagsRed = layout;
                sim.vision.simTagsBlue = layout;
                assertTrue(Arrays.equals(layout, robot.tags()));
            } finally {
                sim.vision.simLayoutTags = saved;
                sim.vision.simTagsRed = red;
                sim.vision.simTagsBlue = blue;
            }
            assertEquals(red.length + blue.length + 4, robot.tags().length);
        } finally {
            ops.stop();
            steps(1);
            f.restore();
        }
    }

    // ------------------------------------------------------------------------------------------------ Device Tester

    @Test
    public void theDeviceTesterDrivesTheDriveMotorsOnThePlant() {
        DrivePlant p = sim.driveRig.plant;
        try {
            ops.init(KineticCore.DEVICE_TESTER_OPMODE);
            steps(1);
            p.place(TemplateRobot.START_X, KineticSim.FIELD / 2, TemplateRobot.START_H);
            ops.start(KineticCore.DEVICE_TESTER_OPMODE);
            steps(1);
            double before = sim.motors.get("frontLeft")[1];
            sim.tester.command("frontLeft", "power", 0.3);
            steps(10);
            assertTrue("frontLeft runs: " + p.power(0), p.power(0) > 0.1);
            assertEquals(0, p.power(1), 1e-9);
            assertTrue("the encoder counted", sim.motors.get("frontLeft")[1] - before > SimTester.MIN_TICKS);
            sim.tester.command("frontLeft", "power", 0);
            steps(5);
            // a sign check on the plant's encoder
            sim.tester.command("backRight", "signCheck", 0.2);
            steps(1 + (int) (SimTester.SIGN_MS / 20) + 2);
            assertEquals(SimTester.SIGN_OK, topic(SimTester.signTopic("backRight")));
            // a watched IMU publishes its yaw (the Robot Check's IMU test), from the plant's heading
            assertTrue(sim.tester.command("imu", "watch", 1).contains("imu"));
            steps(10);
            Object yaw = topic(com.kinetic.core.TesterWatch.topic("imu", com.kinetic.core.TesterWatch.YAW));
            assertNotNull("the watched IMU's yaw", yaw);
            assertEquals(Math.toDegrees(SimMath.wrap(sim.heading)), ((Number) yaw).doubleValue(), 1.0);
            // the tester refuses a device the template robot does not have
            try {
                sim.tester.command("flywheel", "power", 0.5);
                assertTrue("refused", false);
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("flywheel"));
            }
        } finally {
            ops.stop();
            steps(1);
        }
        assertEquals(0, p.power(0), 1e-9);
    }
}
