package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Json;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** Vision, mechanism, odometry, drive, motor, status, and battery: names, roles, groups, units, and meta. */
public class KineticBuildersTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        KineticTestSupport.reset();
    }

    private static void assertRole(String name, String role, String group, String units) {
        Map<String, Object> m = topic(name).meta();
        assertEquals(name + " role", role, m.get("role"));
        assertEquals(name + " group", group, m.get("group"));
        assertEquals(name + " units", units, m.get("units"));
    }

    @Test
    public void visionDefaultLeaves() {
        KineticVision v = Kinetic.vision("Cam");
        assertSame(v, Kinetic.vision("Cam"));
        v.valid(true).target(1.5, -2, 3).tags(new int[]{4, 7, 9}, 2).tag(4, 30, 10, -5).latencyMs(25).fps(30)
                .status("OK").robotPose(10, 20, 0.5, 2).send();
        assertRole("Cam/valid", "visionValid", "Cam", null);
        assertRole("Cam/tx", "tx", "Cam", "deg");
        assertRole("Cam/ty", "ty", "Cam", "deg");
        assertRole("Cam/ta", "ta", "Cam", "%");
        assertRole("Cam/tags", "tagIds", "Cam", null);
        assertRole("Cam/tagCount", "tagCount", "Cam", null);
        assertRole("Cam/tagId", "tagId", "Cam", null);
        assertRole("Cam/rangeIn", "targetRange", "Cam", "in");
        assertRole("Cam/bearingDeg", "bearing", "Cam", "deg");
        assertRole("Cam/yawDeg", "tagYaw", "Cam", "deg");
        assertRole("Cam/latencyMs", "latencyMs", "Cam", "ms");
        assertRole("Cam/fps", "fps", "Cam", "Hz");
        assertRole("Cam/status", "visionStatus", "Cam", null);
        assertEquals(Boolean.TRUE, value("Cam/valid"));
        assertEquals(1.5, (Double) value("Cam/tx"), 0);
        assertArrayEquals(new double[]{4, 7}, (double[]) value("Cam/tags"), 0);
        assertEquals(2.0, (Double) value("Cam/tagCount"), 0);
        assertEquals(30.0, (Double) value("Cam/rangeIn"), 0);
        assertEquals("OK", value("Cam/status"));
        Topic pose = topic("Field/Cam");
        assertEquals("pose", pose.kind());
        assertEquals(Topic.DOUBLE_ARR, pose.type());
        assertEquals("visionPose", pose.meta().get("role"));
        assertEquals("Cam", pose.meta().get("group"));
        assertArrayEquals(new double[]{10, 20, 0.5, 2}, (double[]) pose.value(), 0);
        for (Topic t : store().all()) {
            if (t.name.startsWith("Cam/")) assertEquals(t.name, "value", t.kind());
        }
    }

    @Test
    public void visionNoTargetAndOnlySetLeaves() {
        KineticVision v = Kinetic.vision("Cam2");
        v.target(1, 2, 3).noTarget().send();
        assertEquals(Boolean.FALSE, value("Cam2/valid"));
        assertNull(store().get("Cam2/tx"));
        assertNull(store().get("Field/Cam2"));
        v.tagCount(5).tags(new int[]{1}, 1).send(); // explicit count wins
        assertEquals(5.0, (Double) value("Cam2/tagCount"), 0);
        v.tags(new int[]{1, 2}).send(); // and is automatic again on the next loop
        assertEquals(2.0, (Double) value("Cam2/tagCount"), 0);
    }

    @Test
    public void visionRenamesAndUnits() {
        Kinetic.vision("Limelight").leaf(KineticRoles.LATENCY_MS, "ageMs").leaf(KineticRoles.VISION_POSE, "Vision")
                .inMeters().poseDegrees(true).frame("ftc")
                .latencyMs(12).tag(3, 1.0, 0, 0).robotPose(1, -1, 90).send();
        assertRole("Limelight/ageMs", "latencyMs", "Limelight", "ms");
        assertNull(store().get("Limelight/latencyMs"));
        assertEquals(39.37007874015748, (Double) value("Limelight/rangeIn"), 1e-9);
        double[] p = (double[]) topic("Field/Vision").value();
        assertEquals(39.37007874015748, p[0], 1e-9);
        assertEquals(-39.37007874015748, p[1], 1e-9);
        assertEquals(Math.PI / 2, p[2], 1e-12);
        assertEquals(3, p.length);
        assertEquals("ftc", meta("Field/Vision", "frame"));
        assertEquals("visionPose", meta("Field/Vision", "role"));
    }

    @Test
    public void mechanismDefaultsAndTolerance() {
        KineticMechanism m = Kinetic.mechanism("Lift").units("in").tolerance(0.5).publishError(true);
        m.setpoint(10).measured(9.7).output(0.4).position(1200).velocity(300).current(2.5).send();
        assertRole("Lift/Setpoint", "setpoint", "Lift", "in");
        assertRole("Lift/Measured", "measured", "Lift", "in");
        assertRole("Lift/Output", "output", "Lift", "power");
        assertRole("Lift/AtTarget", "atTarget", "Lift", null);
        assertRole("Lift/Error", "error", "Lift", "in");
        assertRole("Lift/Position", "position", "Lift", "ticks");
        assertRole("Lift/Velocity", "velocity", "Lift", "ticks/s");
        assertRole("Lift/Current", "current", "Lift", "A");
        assertEquals(Boolean.TRUE, value("Lift/AtTarget"));
        assertEquals(0.3, (Double) value("Lift/Error"), 1e-9);
        assertEquals(Topic.BOOLEAN, topic("Lift/AtTarget").type());
        // measured moves away: AtTarget follows; an explicit atTarget wins
        m.measured(8).send();
        assertEquals(Boolean.FALSE, value("Lift/AtTarget"));
        m.measured(8).atTarget(true).send();
        assertEquals(Boolean.TRUE, value("Lift/AtTarget"));
        // units change later: re-labeled
        m.units("cm");
        m.setpoint(1).send();
        assertEquals("cm", meta("Lift/Setpoint", "units"));
    }

    @Test
    public void mechanismCustomNamesAndOnlySetLeaves() {
        Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed").units("ticks/s")
                .leaf(KineticRoles.OUTPUT, "Power").setpoint(1200).measured(1150).output(0.9).send();
        assertRole("Shooter/TargetTps", "setpoint", "Shooter", "ticks/s");
        assertRole("Shooter/VelocityTps", "measured", "Shooter", "ticks/s");
        assertRole("Shooter/Power", "output", "Shooter", "power");
        assertNull("no tolerance, no atTarget()", store().get("Shooter/AtSpeed"));
        assertNull(store().get("Shooter/Error"));
        assertNull(store().get("Shooter/Setpoint"));
        Kinetic.mechanism("Shooter").atTarget(false).send();
        assertRole("Shooter/AtSpeed", "atTarget", "Shooter", null);
    }

    @Test
    public void mechanismLeafTablesKeepTheOriginalEight() {
        assertEquals(10, KineticMechanism.LEAVES);
        assertEquals(KineticMechanism.LEAVES, KineticMechanism.DEFAULT_LEAVES.length);
        assertEquals(KineticMechanism.LEAVES, KineticMechanism.ROLES.length);
        assertArrayEquals(new String[]{"Setpoint", "Measured", "Output", "AtTarget", "Error", "Position", "Velocity",
                "Current"}, Arrays.copyOf(KineticMechanism.DEFAULT_LEAVES, 8));
        assertArrayEquals(new String[]{"setpoint", "measured", "output", "atTarget", "error", "position", "velocity",
                "current"}, Arrays.copyOf(KineticMechanism.ROLES, 8));
        assertEquals("AppliedVolts", KineticMechanism.DEFAULT_LEAVES[KineticMechanism.APPLIED_VOLTS]);
        assertEquals("Goal", KineticMechanism.DEFAULT_LEAVES[KineticMechanism.GOAL]);
        assertTrue("the staged-leaf bitmask fits an int", KineticMechanism.LEAVES <= 31);
    }

    @Test
    public void mechanismAppliedVoltsAndGoalLeaves() {
        KineticMechanism m = Kinetic.mechanism("VoltLift").units("in");
        m.setpoint(4).measured(3.5).output(0.3).send();
        assertNull("not set, not created", store().get("VoltLift/AppliedVolts"));
        assertNull(store().get("VoltLift/Goal"));
        m.setpoint(5).goal(18).appliedVolts(6.2).send();
        assertRole("VoltLift/AppliedVolts", "appliedVolts", "VoltLift", "V");
        assertRole("VoltLift/Goal", "goal", "VoltLift", "in");
        assertEquals(6.2, (Double) value("VoltLift/AppliedVolts"), 0);
        assertEquals(18.0, (Double) value("VoltLift/Goal"), 0);
        assertEquals(5.0, (Double) value("VoltLift/Setpoint"), 0);
        assertEquals(Topic.DOUBLE, topic("VoltLift/Goal").type());
        assertFalse(topic("VoltLift/Goal").writable());
        // the units follow later units() calls, like setpoint's; AppliedVolts stays volts
        m.units("mm").setpoint(150).measured(140).goal(400).appliedVolts(1).send();
        assertRole("VoltLift/Goal", "goal", "VoltLift", "mm");
        assertRole("VoltLift/Setpoint", "setpoint", "VoltLift", "mm");
        assertRole("VoltLift/AppliedVolts", "appliedVolts", "VoltLift", "V");
        // the existing eight leaves keep their names, roles, and units
        assertRole("VoltLift/Output", "output", "VoltLift", "power");
        assertRole("VoltLift/Measured", "measured", "VoltLift", "mm");
        // renamed like any other leaf, by role
        Kinetic.mechanism("RenameArm").leaf(KineticRoles.APPLIED_VOLTS, "Volts").leaf(KineticRoles.GOAL, "Target")
                .appliedVolts(3).goal(90).send();
        assertRole("RenameArm/Volts", "appliedVolts", "RenameArm", "V");
        assertRole("RenameArm/Target", "goal", "RenameArm", null);
        assertNull(store().get("RenameArm/AppliedVolts"));
        assertNull(store().get("RenameArm/Goal"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> mech(String name) {
        return (Map<String, Object>) meta(name, KineticMechanism.META_MECH);
    }

    @Test
    public void mechanismDescribeAndGeometryRideOnSetpoint() {
        KineticMechanism m = Kinetic.mechanism("MetaArm").units("deg");
        m.describe("Arm", "deg", -30, 120).geometry(14, 0, 9);
        assertNull("nothing published before the first send", store().get("MetaArm/Setpoint"));
        m.setpoint(45).measured(44).appliedVolts(2).send();
        Map<String, Object> mech = mech("MetaArm/Setpoint");
        assertEquals("arm", mech.get("type")); // lower case, as TOPIC meta MechMeta.type
        assertEquals("deg", mech.get("units"));
        assertEquals(-30.0, mech.get("min"));
        assertEquals(120.0, mech.get("max"));
        assertEquals(14.0, mech.get("len"));
        assertEquals(0.0, mech.get("px"));
        assertEquals(9.0, mech.get("py"));
        assertEquals(Arrays.asList("type", "units", "min", "max", "len", "px", "py"),
                new java.util.ArrayList<String>(mech.keySet()));
        assertEquals("setpoint", meta("MetaArm/Setpoint", "role")); // the scalar keys stay
        assertEquals("MetaArm", meta("MetaArm/Setpoint", "group"));
        for (String leaf : new String[]{"MetaArm/Measured", "MetaArm/AppliedVolts"}) {
            assertNull(leaf + " has no meta.mech", meta(leaf, KineticMechanism.META_MECH));
        }

        // the app reads it from the topic list (hello announce and /api/topics) as a nested object
        StringBuilder sb = new StringBuilder();
        topic("MetaArm/Setpoint").writeJson(sb);
        Map<String, Object> wire = Json.parseObject(sb.toString());
        Map<?, ?> wireMech = (Map<?, ?>) ((Map<?, ?>) wire.get("meta")).get("mech");
        assertEquals("arm", wireMech.get("type"));
        assertEquals(14.0, ((Number) wireMech.get("len")).doubleValue(), 0);

        // the stored object is a copy that robot code cannot change
        try {
            mech.put("type", "lift");
            throw new AssertionError("meta.mech must be unmodifiable");
        } catch (UnsupportedOperationException expected) {
            // ok
        }
    }

    @Test
    public void mechanismDescribeIsOneTimeMeta() {
        KineticMechanism m = Kinetic.mechanism("Slide").describe("lift", "in", 0, Double.NaN);
        m.setpoint(1).send();
        Map<String, Object> mech = mech("Slide/Setpoint");
        assertEquals("lift", mech.get("type"));
        assertFalse("a NaN bound is left out", mech.containsKey("max"));
        assertFalse("no geometry, no len", mech.containsKey("len"));
        CoreTestAccess.drainAnnouncedNames(store());

        // the same description again, then values every loop: nothing is re-announced
        for (int i = 0; i < 3; i++) {
            m.describe("lift", "in", 0, Double.NaN).geometry(Double.NaN, Double.NaN, Double.NaN).setpoint(2 + i).send();
        }
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());

        // a change after the first send re-announces the Setpoint topic once, with the new object
        m.describe("lift", "in", 0, 28).geometry(30, -6, 2).setpoint(9).send();
        List<String> a = CoreTestAccess.drainAnnouncedNames(store());
        assertEquals(Collections.singletonList("Slide/Setpoint"), a);
        assertEquals(28.0, mech("Slide/Setpoint").get("max"));
        assertEquals(-6.0, mech("Slide/Setpoint").get("px"));

        // geometry alone is kept until describe; a null type removes the description
        Kinetic.mechanism("Wrist").geometry(4, 0, 0).setpoint(0.5).send();
        assertNull(meta("Wrist/Setpoint", KineticMechanism.META_MECH));
        Kinetic.mechanism("Wrist").describe("servo", null, 0, 1).setpoint(0.5).send();
        assertEquals(4.0, mech("Wrist/Setpoint").get("len"));
        assertFalse(mech("Wrist/Setpoint").containsKey("units"));
        m.describe(null, "in", 0, 28).setpoint(10).send();
        assertNull(meta("Slide/Setpoint", KineticMechanism.META_MECH));
        assertEquals("setpoint", meta("Slide/Setpoint", "role"));
    }

    @Test
    public void mechanismDescribeFollowsARenamedSetpointLeaf() {
        Kinetic.mechanism("Shooter2").describe("flywheel", "ticks", 0, 2400).names("TargetTps", "VelocityTps")
                .setpoint(1800).measured(1750).send();
        assertEquals("flywheel", mech("Shooter2/TargetTps").get("type"));
        assertNull(store().get("Shooter2/Setpoint"));
    }

    @Test
    public void mechanismPublishesNothingInCompetitionMode() {
        Kinetic.competitionMode(true);
        try {
            Kinetic.mechanism("CompLift").units("in").tolerance(0.5).publishError(true).describe("lift", "in", 0, 28)
                    .geometry(30, 0, 0).setpoint(10).measured(9).output(0.5).appliedVolts(6).goal(20).send();
        } finally {
            Kinetic.competitionMode(false);
        }
        for (Topic t : store().all()) {
            assertFalse("published in competition mode: " + t.name, t.name.startsWith("CompLift/"));
        }
    }

    @Test
    public void metaObjectStoresACopyAndRefusesScalarKeys() {
        KineticTopic t = Kinetic.topic("Thing/Value");
        Map<String, Object> obj = new java.util.LinkedHashMap<String, Object>();
        obj.put("a", 1.0);
        t.metaObject("shape", obj).metaObject("role", obj).metaObject("min", obj).put(1.0);
        obj.put("b", 2.0); // later changes to the caller's map are not seen
        Map<?, ?> stored = (Map<?, ?>) meta("Thing/Value", "shape");
        assertEquals(Collections.singletonMap("a", 1.0), stored);
        assertNull("role stays a scalar key", meta("Thing/Value", "role"));
        assertNull(meta("Thing/Value", "min"));
        t.metaObject("shape", null).put(2.0);
        assertNull("null removes the key", meta("Thing/Value", "shape"));
    }

    @Test
    public void odometryUnitsAndTopics() {
        KineticOdometry o = Kinetic.odometry("Bot").inMeters().degrees();
        assertEquals("Field/Bot", o.poseTopic());
        o.pose(1, 2, 90).velocity(0.5, 0, 180).tagsInView(2).send();
        double[] p = (double[]) topic("Field/Bot").value();
        assertEquals(39.37007874015748, p[0], 1e-9);
        assertEquals(78.74015748031496, p[1], 1e-9);
        assertEquals(Math.PI / 2, p[2], 1e-12);
        assertEquals(2.0, p[3], 0);
        assertEquals("pose", topic("Field/Bot").kind());
        assertEquals("Bot", meta("Field/Bot", "group"));
        assertRole("Bot/Velocity", "chassisSpeeds", "Bot", "in/s, in/s, rad/s");
        assertEquals("field", meta("Bot/Velocity", "relative"));
        double[] v = (double[]) value("Bot/Velocity");
        assertEquals(19.68503937007874, v[0], 1e-9);
        assertEquals(Math.PI, v[2], 1e-12);
        assertRole("Bot/HeadingDeg", "heading", "Bot", "deg");
        assertEquals(90.0, (Double) value("Bot/HeadingDeg"), 1e-9);
        o.robotVelocity(1, 0, 0).send();
        assertEquals("robot", meta("Bot/Velocity", "relative"));
        // only what was set: no tags this time -> 3-element pose
        o.pose(0, 0, 0).send();
        assertEquals(3, ((double[]) topic("Field/Bot").value()).length);
        // publishHeading(false)
        Kinetic.odometry("NoHead").publishHeading(false).pose(1, 1, 1).send();
        assertNull(store().get("NoHead/HeadingDeg"));
    }

    @Test
    public void perTopicFrameAndRobotSize() {
        Kinetic.setRobotSize(16, 17);
        try {
            Kinetic.odometry("Pedro").frame("pedro").pose(72, 72, 0).send();
            assertEquals("pedro", meta("Field/Pedro", "frame"));
            @SuppressWarnings("unchecked")
            Map<String, Object> robot = (Map<String, Object>) meta("Field/Pedro", "robot");
            assertEquals(16.0, robot.get("w"));
            assertEquals(17.0, robot.get("l"));
            // a static pose() and a builder on one name do not re-announce each other
            Kinetic.odometry("Shared").pose(1, 2, 3).send();
            Kinetic.pose("Shared", 1, 2, 3);
            CoreTestAccess.drainAnnouncedNames(store());
            for (int i = 0; i < 5; i++) {
                Kinetic.odometry("Shared").pose(1 + i, 2, 3).send();
                Kinetic.pose("Shared", 2 + i, 2, 3);
            }
            assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
            assertEquals("Shared", meta("Field/Shared", "group"));
            assertTrue(topic("Field/Shared").meta().containsKey("robot"));
        } finally {
            resetFieldMeta();
        }
    }

    /**
     * setRobotSize has no "unset"; clear the static meta (and the per-topic frames) by reflection so later tests see no
     * robot size and no frame.
     */
    static void resetFieldMeta() {
        try {
            for (String f : new String[]{"fieldFrame", "robotSize", "robotSizeSent", "frameMeta"}) {
                java.lang.reflect.Field fld = FieldMeta.class.getDeclaredField(f);
                fld.setAccessible(true);
                fld.set(null, null);
            }
            java.lang.reflect.Field own = FieldMeta.class.getDeclaredField("OWN_FRAMES");
            own.setAccessible(true);
            ((Map<?, ?>) own.get(null)).clear();
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    // ------------------------------------------------------------------------------------------------ field meta

    private static int count(List<String> names, String name) {
        int n = 0;
        for (String s : names) if (s.equals(name)) n++;
        return n;
    }

    @Test
    public void fieldFrameChangeReannouncesExistingFieldTopicsOnce() {
        resetFieldMeta();
        try {
            Kinetic.pose("Bot", 1, 2, 0.5);
            Kinetic.path("Plan", new double[]{0, 0, 10, 10});
            Kinetic.field("Zone").circle(5, 5, 3, "red").send();
            Kinetic.route("Auto").start(0, 0, 0).park(10, 10, 0).send();
            Kinetic.routeStep("Auto", 0);
            Kinetic.odometry("Odo").pose(3, 4, 0).send();
            Kinetic.put("Shooter/Velocity", 1200.0);
            CoreTestAccess.drainAnnouncedNames(store());
            String[] field = {"Field/Bot", "Field/Plan", "Field/Zone", "Field/Auto", "Field/Odo"};

            Kinetic.setFieldFrame("ftc");
            List<String> a = CoreTestAccess.drainAnnouncedNames(store());
            for (String n : field) {
                assertEquals(n + " announced once", 1, count(a, n));
                assertEquals(n, "ftc", meta(n, "frame"));
            }
            assertEquals(a.toString(), field.length, a.size()); // not Field/AutoStep (a value), not Shooter/Velocity
            assertEquals("Odo", meta("Field/Odo", "group")); // a builder's group stays
            assertArrayEquals(new double[]{0, 0, 10, 10}, (double[]) value("Field/Plan"), 0); // values stay

            // the same frame again: nothing changes, nothing is announced (also on the next puts)
            Kinetic.setFieldFrame("FTC");
            Kinetic.path("Plan", new double[]{0, 0, 10, 10});
            Kinetic.odometry("Odo").pose(3, 4, 0).send();
            assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());

            Kinetic.setRobotSize(16, 17);
            List<String> b = CoreTestAccess.drainAnnouncedNames(store());
            assertEquals("the size on its own, once", 1, count(b, Kinetic.ROBOT_SIZE_TOPIC));
            for (String n : field) {
                assertEquals(n + " announced once", 1, count(b, n));
                @SuppressWarnings("unchecked")
                Map<String, Object> robot = (Map<String, Object>) meta(n, "robot");
                assertEquals(16.0, robot.get("w"));
                assertEquals(17.0, robot.get("l"));
                assertEquals("ftc", meta(n, "frame"));
            }
            assertEquals(b.toString(), field.length + 1, b.size());
            Kinetic.setRobotSize(16, 17);
            Kinetic.odometry("Odo").pose(3, 4, 0).send();
            Kinetic.pose("Bot", 1, 2, 0.5);
            assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        } finally {
            resetFieldMeta();
        }
    }

    @Test
    public void perTopicFrameWinsOverSetFieldFrame() {
        resetFieldMeta();
        try {
            Kinetic.setFieldFrame("pedro");
            Kinetic.path("Target", new double[]{0, 0, 24, 24}, "ftc");
            Kinetic.pose("Goal", 1, 2, 3, "FTC");
            Kinetic.pose("Seen", 1, 2, 3, 2, "ftc");
            Kinetic.pathPoints("Traj", Arrays.asList(new double[]{1, 2}, new double[]{3, 4}), "ftc");
            Kinetic.field("Overlay", "ftc").circle(0, 0, 3, "red").send();
            Kinetic.route("Plan", "ftc").start(0, 0, 0).park(10, 10, 0).send();
            Kinetic.odometry("Pinned").frame("ftc").pose(1, 1, 0).send(); // a builder's own frame
            Kinetic.pose("Follow", 1, 2, 3);
            String[] own = {"Field/Target", "Field/Goal", "Field/Seen", "Field/Traj", "Field/Overlay", "Field/Plan",
                    "Field/Pinned"};
            for (String n : own) assertEquals(n, "ftc", meta(n, "frame"));
            assertEquals("pedro", meta("Field/Follow", "frame"));
            assertArrayEquals(new double[]{1, 2, 3, 2}, (double[]) value("Field/Seen"), 0);
            assertArrayEquals(new double[]{1, 2, 3, 4}, (double[]) value("Field/Traj"), 0);
            // the app reads the JSON frame of overlays and routes first: it is the topic's frame too
            assertEquals("ftc", Json.parseObject(String.valueOf(value("Field/Overlay"))).get("frame"));
            assertEquals("ftc", Json.parseObject(String.valueOf(value("Field/Plan"))).get("frame"));
            CoreTestAccess.drainAnnouncedNames(store());

            // a global change re-announces only the topics that follow it
            Kinetic.setFieldFrame("ftc");
            assertEquals(Collections.singletonList("Field/Follow"), CoreTestAccess.drainAnnouncedNames(store()));
            Kinetic.setFieldFrame("pedro");
            assertEquals(Collections.singletonList("Field/Follow"), CoreTestAccess.drainAnnouncedNames(store()));
            for (String n : own) assertEquals(n, "ftc", meta(n, "frame"));

            // every loop with the same frame announces nothing
            for (int i = 0; i < 3; i++) {
                Kinetic.path("Target", new double[]{0, 0, 24, 24 + i}, "ftc");
                Kinetic.pose("Goal", 1 + i, 2, 3, "ftc");
            }
            assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());

            // a call without a frame (or with null) follows setFieldFrame again
            Kinetic.path("Target", new double[]{0, 0, 1, 1});
            assertEquals("pedro", meta("Field/Target", "frame"));
            Kinetic.route("Plan").start(0, 0, 0).send();
            assertEquals("pedro", meta("Field/Plan", "frame"));
            assertEquals("pedro", Json.parseObject(String.valueOf(value("Field/Plan"))).get("frame"));
            Kinetic.pose("Goal", 1, 2, 3, (String) null);
            assertEquals("pedro", meta("Field/Goal", "frame"));
        } finally {
            resetFieldMeta();
        }
    }

    @Test
    public void ownFrameJsonRewriteTouchesOnlyTheTopLevelFrame() {
        resetFieldMeta();
        try {
            Kinetic.setFieldFrame("pedro");
            String tricky = "a \"frame\":\"pedro\" b";
            Kinetic.route("Tricky", "ftc").name(tricky).start(0, 0, 0).send();
            Map<String, Object> plan = Json.parseObject(String.valueOf(value("Field/Tricky")));
            assertEquals("ftc", plan.get("frame"));
            assertEquals(tricky, plan.get("name"));
            // no own frame: the JSON passes through as is
            assertEquals("{\"frame\":null}", FieldMeta.jsonWithOwnFrame("Nobody", "{\"frame\":null}"));
            Kinetic.field("Odd", "ftc");
            assertEquals("{\"ops\":[{\"frame\":1}],\"frame\":\"ftc\"}",
                    FieldMeta.jsonWithOwnFrame("Odd", "{\"ops\":[{\"frame\":1}],\"frame\":\"pedro\"}"));
            assertEquals("{\"frame\":\"ftc\",\"ops\":[]}", FieldMeta.jsonWithOwnFrame("Odd", "{\"frame\":null,\"ops\":[]}"));
            assertEquals("{\"frame\":3}", FieldMeta.jsonWithOwnFrame("Odd", "{\"frame\":3}")); // not a frame value
        } finally {
            resetFieldMeta();
        }
    }

    @Test
    public void driveLeaves() {
        Kinetic.drive("Drive").inMeters().degrees().velocityUnits("rpm")
                .wheels(0.1, 0.2, 0.3, 0.4).wheelVelocities(1, 2, 3, 4).chassis(1, 0, 90).command(0.5, -0.5, 0.1).send();
        String[] leaves = {"frontLeft", "frontRight", "backLeft", "backRight"};
        String[] ids = {"fl", "fr", "bl", "br"};
        for (int i = 0; i < 4; i++) {
            assertRole("Drive/" + leaves[i] + "/power", "wheelPower", "Drive", "power");
            assertEquals(ids[i], meta("Drive/" + leaves[i] + "/power", "wheel"));
            assertRole("Drive/" + leaves[i] + "/velocity", "wheelVelocity", "Drive", "rpm");
            assertEquals(ids[i], meta("Drive/" + leaves[i] + "/velocity", "wheel"));
        }
        assertEquals(0.3, (Double) value("Drive/backLeft/power"), 0);
        assertRole("Drive/Chassis", "chassisSpeeds", "Drive", "in/s, in/s, rad/s");
        assertEquals("robot", meta("Drive/Chassis", "relative"));
        double[] c = (double[]) value("Drive/Chassis");
        assertEquals(39.37007874015748, c[0], 1e-9);
        assertEquals(Math.PI / 2, c[2], 1e-12);
        assertRole("Drive/Command", "chassisCommand", "Drive", "power");
        assertArrayEquals(new double[]{0.5, -0.5, 0.1}, (double[]) value("Drive/Command"), 0);
        Kinetic.drive("Tank").wheels(0.5, -0.5).wheelVelocities(10, -10).send();
        assertEquals("l", meta("Tank/left/power", "wheel"));
        assertEquals("r", meta("Tank/right/velocity", "wheel"));
        assertNull(store().get("Tank/frontLeft/power"));
    }

    @Test
    public void driveTypeIsOnEveryLeafOnceDeclared() {
        String[] leaves = {"frontLeft/power", "backRight/velocity", "Chassis", "Command"};
        KineticDrive d = Kinetic.drive("Typed");
        sendAll(d);
        for (String leaf : leaves) assertFalse(leaf, store().get("Typed/" + leaf).meta().containsKey("driveType"));
        // declared after the topics exist, then changed, then removed
        String[] ids = {"mecanum", "xDrive", "tank", "swerve"};
        for (KineticDrive.Type type : KineticDrive.Type.values()) {
            sendAll(d.type(type));
            for (String leaf : leaves) assertEquals(ids[type.ordinal()], meta("Typed/" + leaf, "driveType"));
        }
        assertEquals("fl", meta("Typed/frontLeft/power", "wheel"));
        sendAll(d.type(null));
        for (String leaf : leaves) assertFalse(leaf, store().get("Typed/" + leaf).meta().containsKey("driveType"));
        // declared before the first send, on a two-sided drive
        Kinetic.drive("TypedTank").type(KineticDrive.Type.TANK).wheels(0.5, -0.5).send();
        assertEquals("tank", meta("TypedTank/left/power", "driveType"));
        // the declaration alone publishes nothing
        Kinetic.drive("TypedOnly").type(KineticDrive.Type.SWERVE).send();
        assertNull(store().get("TypedOnly/frontLeft/power"));
    }

    private static void sendAll(KineticDrive d) {
        d.wheels(0.1, 0.2, 0.3, 0.4).wheelVelocities(1, 2, 3, 4).chassis(1, 0, 0).command(0.5, 0, 0).send();
    }

    /** Looks like DcMotorEx (getPower, getCurrentPosition, getVelocity, getCurrent(CurrentUnit)). */
    public enum FakeCurrentUnit { AMPS, MILLIAMPS }

    public static class FakeMotorEx {
        public int currentCalls;

        public double getPower() {
            return 0.75;
        }

        public int getCurrentPosition() {
            return 1234;
        }

        public double getVelocity() {
            return 560;
        }

        public double getCurrent(FakeCurrentUnit unit) {
            currentCalls++;
            return unit == FakeCurrentUnit.AMPS ? 3.5 : 3500;
        }

        public void setPower(double p) {
            throw new AssertionError("Kinetic.motor must never change the device");
        }
    }

    public static class FakeServo {
        public double getPosition() {
            return 0.25;
        }
    }

    @Test
    public void motorSnapshot() {
        FakeMotorEx m = new FakeMotorEx();
        Kinetic.motor("Intake", m);
        assertRole("Intake/power", "output", "Intake", "power");
        assertRole("Intake/position", "position", "Intake", "ticks");
        assertRole("Intake/velocity", "velocity", "Intake", "ticks/s");
        assertEquals(0.75, (Double) value("Intake/power"), 0);
        assertEquals(1234.0, (Double) value("Intake/position"), 0);
        assertEquals(560.0, (Double) value("Intake/velocity"), 0);
        assertNull("current only when asked", store().get("Intake/current"));
        assertEquals(0, m.currentCalls);
        Kinetic.motor("Intake", m, true);
        assertRole("Intake/current", "current", "Intake", "A");
        assertEquals(3.5, (Double) value("Intake/current"), 0);
        Kinetic.motor("Claw", new FakeServo());
        assertEquals(0.25, (Double) value("Claw/position"), 0);
        assertEquals("0..1", meta("Claw/position", "units"));
        assertNull(store().get("Claw/power"));
        // nothing to read: logged once, nothing published, never throws
        Kinetic.motor("Weird", "not a motor");
        Kinetic.motor("Weird", null);
        assertNull(store().get("Weird/power"));
        // a private (non-public) class works too
        Kinetic.motor("Anon", new Object() {
            @SuppressWarnings("unused")
            public double getPower() {
                return -0.5;
            }
        });
        assertEquals(-0.5, (Double) value("Anon/power"), 0);
    }

    @Test
    public void statusAndBattery() {
        Kinetic.status("Ready");
        assertRole("Robot/Status", "status", null, null);
        assertEquals("Ready", value("Robot/Status"));
        assertEquals("info", value("Robot/StatusLevel"));
        Kinetic.status("Warning", "Battery low");
        assertEquals("warn", value("Robot/StatusLevel"));
        assertEquals("statusLevel", meta("Robot/StatusLevel", "role"));
        Kinetic.status("text only keeps the level");
        assertEquals("warn", value("Robot/StatusLevel"));
        Kinetic.status("ERROR", "x");
        assertEquals("error", value("Robot/StatusLevel"));
        Kinetic.status("ok", "x");
        assertEquals("ok", value("Robot/StatusLevel"));
        Kinetic.status("something", "x");
        assertEquals("info", value("Robot/StatusLevel"));
        Kinetic.battery(12.6);
        assertRole("Robot/Battery", "batteryVolts", null, "V");
        assertEquals(12.6, (Double) value("Robot/Battery"), 0);
        assertTrue(KineticTestSupport.core().batteryFromCodeWithin(3000));
        assertFalse(topic("Robot/Battery").writable());
    }

    @Test
    public void gamePieceAndLoopTimeRoles() {
        assertEquals("gamePiece", KineticRoles.GAME_PIECE);
        assertEquals("loopTime", KineticRoles.LOOP_TIME);
        Kinetic.topic("Intake/HasPiece").role(KineticRoles.GAME_PIECE).group("Intake").put(true);
        assertRole("Intake/HasPiece", "gamePiece", "Intake", null);
        assertEquals(Boolean.TRUE, value("Intake/HasPiece"));
        assertEquals(Topic.BOOLEAN, topic("Intake/HasPiece").type());
        Kinetic.topic("Robot/LoopMs").role(KineticRoles.LOOP_TIME).units("ms").put(18.4);
        assertRole("Robot/LoopMs", "loopTime", null, "ms");
        assertEquals(18.4, (Double) value("Robot/LoopMs"), 0);
        assertFalse(topic("Robot/LoopMs").writable());
    }

    @Test
    public void diagnosticsAndMechanismRoleConstants() {
        // the wire values the app's TOPIC_ROLES lists (app/tests/protocolRoles.test.mjs checks that the two lists match)
        assertEquals("hubWarnings", KineticRoles.HUB_WARNINGS);
        assertEquals("appliedVolts", KineticRoles.APPLIED_VOLTS);
        assertEquals("goal", KineticRoles.GOAL);
        assertEquals("mechanismView", KineticRoles.MECHANISM_VIEW);
        assertEquals("gain", KineticRoles.META_GAIN);

        Kinetic.topic("Robot/HubWarnings").role(KineticRoles.HUB_WARNINGS).put(new String[] {"Battery low"});
        assertRole("Robot/HubWarnings", "hubWarnings", null, null);
        assertEquals(Topic.STRING_ARR, topic("Robot/HubWarnings").type());

        Kinetic.topic("Lift/AppliedVolts").role(KineticRoles.APPLIED_VOLTS).group("Lift").units("V").put(4.2);
        assertRole("Lift/AppliedVolts", "appliedVolts", "Lift", "V");
        Kinetic.topic("Lift/Goal").role(KineticRoles.GOAL).group("Lift").units("in").put(18.0);
        assertRole("Lift/Goal", "goal", "Lift", "in");

        // kCos (an arm's display name for kG) is a plain meta.gain value, like kP
        Kinetic.topic("Arm/kCos").role(KineticRoles.GAIN).group("Arm").meta(KineticRoles.META_GAIN, "kCos").put(0.12);
        assertRole("Arm/kCos", "gain", "Arm", null);
        assertEquals("kCos", meta("Arm/kCos", "gain"));
    }

    @Test
    public void gameCountRoleConstants() {
        // the wire values the app's TOPIC_ROLES lists, and the meta keys it reads
        assertEquals("heldCount", KineticRoles.HELD_COUNT);
        assertEquals("launchCount", KineticRoles.LAUNCH_COUNT);
        assertEquals("scoreCount", KineticRoles.SCORE_COUNT);
        assertEquals("achievement", KineticRoles.META_ACHIEVEMENT);
        assertEquals("element", KineticRoles.META_ELEMENT);

        // the Javadoc examples publish through the plain topic builder (no new class, no per-loop cost)
        Kinetic.topic("Intake/Held").role(KineticRoles.HELD_COUNT).group("Intake")
                .meta(KineticRoles.META_ELEMENT, "pollen").put(3);
        assertRole("Intake/Held", "heldCount", "Intake", null);
        assertEquals("pollen", meta("Intake/Held", "element"));
        assertEquals(Topic.DOUBLE, topic("Intake/Held").type());
        assertEquals(3.0, (Double) value("Intake/Held"), 0);

        Kinetic.topic("Score/Tips").role(KineticRoles.SCORE_COUNT).meta(KineticRoles.META_ACHIEVEMENT, "hiveTip")
                .meta("alliance", "red").put(2);
        assertRole("Score/Tips", "scoreCount", null, null);
        assertEquals("hiveTip", meta("Score/Tips", "achievement"));
        assertEquals("red", meta("Score/Tips", "alliance"));
        assertFalse(topic("Score/Tips").writable());

        // a gauge: meta achievement on a plain number topic, no role
        Kinetic.topic("Score/CellCount").meta(KineticRoles.META_ACHIEVEMENT, "cellLeftover").put(4);
        assertRole("Score/CellCount", null, null, null);
        assertEquals("cellLeftover", meta("Score/CellCount", "achievement"));

        Kinetic.topic("Shooter/Shots").role(KineticRoles.LAUNCH_COUNT).group("Shooter").put(5);
        assertRole("Shooter/Shots", "launchCount", "Shooter", null);
    }
}
