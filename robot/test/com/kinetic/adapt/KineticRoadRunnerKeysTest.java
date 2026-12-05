package com.kinetic.adapt;

import com.kinetic.KineticRoles;
import com.kinetic.adapt.fakes.dash.TelemetryPacket;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Road Runner 1.0 FollowTrajectoryAction keys (INTEROP-SPEC §4.4) through {@code KineticAdapters.roadRunnerPacket}:
 * {@code x}, {@code y}, {@code heading (deg)} are the localizer's current pose and {@code xError}, {@code yError},
 * {@code headingError (deg)} are {@code target.minusExp(pose)} = the target in the robot's frame (confirmed against the
 * public quickstart's MecanumDrive and Road Runner's Pose2d). Also the Pedro target pose probe of
 * {@code KineticAdapters.pedro}.
 */
public class KineticRoadRunnerKeysTest {
    private static final double EPS = 1e-9;

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static Topic topic(String name) {
        Topic t = store().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    private static double[] arr(String name) {
        return (double[]) topic(name).value();
    }

    private static Object meta(String name, String key) {
        Map<String, Object> m = topic(name).meta();
        return m == null ? null : m.get(key);
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    /** What the quickstart's FollowTrajectoryAction puts (values become text, as TelemetryPacket.put does). */
    private static TelemetryPacket rrPacket(double x, double y, double hDeg, double ex, double ey, double ehDeg) {
        TelemetryPacket p = new TelemetryPacket(false);
        p.put("x", x);
        p.put("y", y);
        p.put("heading (deg)", hDeg);
        p.put("xError", ex);
        p.put("yError", ey);
        p.put("headingError (deg)", ehDeg);
        return p;
    }

    // ------------------------------------------------------------------------------------------------ Road Runner

    @Test
    public void poseErrorAndTargetFromTheActionKeys() {
        // facing +y (90 deg): 10 in ahead and 2 in to the left in the robot frame is (-2, +10) on the field
        KineticAdapters.roadRunnerPacket(rrPacket(24, 36, 90, 10, 2, 15), "RrA");

        assertArrayEquals(new double[]{24, 36, Math.PI / 2}, arr("Field/RrA/Pose"), EPS);
        assertEquals("pose", topic("Field/RrA/Pose").kind());
        assertEquals("ftc", meta("Field/RrA/Pose", "frame"));
        assertEquals("RrA", meta("Field/RrA/Pose", "group"));

        assertArrayEquals(new double[]{10, 2, Math.toRadians(15)}, arr("RrA/Error"), EPS);
        assertEquals(KineticRoles.POSE_ERROR, meta("RrA/Error", "role"));
        assertEquals("RrA", meta("RrA/Error", "group"));
        assertEquals("robot", meta("RrA/Error", "relative"));

        assertArrayEquals(new double[]{22, 46, Math.toRadians(105)}, arr("Field/RrA/Target"), EPS);
        assertEquals("pose", topic("Field/RrA/Target").kind());
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/RrA/Target", "role"));
        assertEquals("ftc", meta("Field/RrA/Target", "frame"));
        assertEquals("RrA", meta("Field/RrA/Target", "group"));
    }

    @Test
    public void targetIsThePoseComposedWithTheRobotFrameError() {
        // independent check: target = pose * error, so pose.inverse() * target gives the error back
        double x = -30, y = 12, h = Math.toRadians(-135), ex = 4.5, ey = -7, eh = Math.toRadians(170);
        double[] t = new double[3];
        KineticAdapters.rrTarget(x, y, h, ex, ey, eh, t);
        double dx = t[0] - x, dy = t[1] - y;
        assertEquals(ex, Math.cos(h) * dx + Math.sin(h) * dy, EPS);
        assertEquals(ey, -Math.sin(h) * dx + Math.cos(h) * dy, EPS);
        // heading -135 + 170 = 35 deg; a sum past 180 wraps into (-180, 180]
        assertEquals(Math.toRadians(35), t[2], EPS);
        KineticAdapters.rrTarget(0, 0, Math.toRadians(170), 0, 0, Math.toRadians(20), t);
        assertEquals(Math.toRadians(-170), t[2], EPS);
        KineticAdapters.rrTarget(0, 0, Math.PI, 0, 0, 0, t);
        assertEquals(Math.PI, t[2], EPS);
    }

    @Test
    public void poseKeysAloneGiveOnlyThePose() {
        TelemetryPacket p = new TelemetryPacket(false);
        p.put("x", 1.5);
        p.put("y", -2.5);
        p.put("heading (deg)", 180);
        p.put("xError", 3); // two of three error keys: no error, no target
        p.put("yError", 4);
        KineticAdapters.roadRunnerPacket(p, "RrB");
        assertArrayEquals(new double[]{1.5, -2.5, Math.PI}, arr("Field/RrB/Pose"), EPS);
        assertNull(store().get("RrB/Error"));
        assertNull(store().get("Field/RrB/Target"));
    }

    @Test
    public void aPacketWithoutTheKeysPublishesNothingAndKeepsTheLastValues() {
        TelemetryPacket turn = new TelemetryPacket(false);
        turn.put("speed", 3); // TurnAction puts none of the keys
        KineticAdapters.roadRunnerPacket(turn, "RrC");
        assertNull(store().get("Field/RrC/Pose"));

        KineticAdapters.roadRunnerPacket(rrPacket(5, 6, 0, 1, 0, 0), "RrC");
        KineticAdapters.roadRunnerPacket(turn, "RrC");
        assertArrayEquals(new double[]{5, 6, 0}, arr("Field/RrC/Pose"), EPS);
        assertArrayEquals(new double[]{6, 6, 0}, arr("Field/RrC/Target"), EPS);

        // text that is not a number is not a pose
        TelemetryPacket bad = new TelemetryPacket(false);
        bad.put("x", "far");
        bad.put("y", 1);
        bad.put("heading (deg)", 0);
        KineticAdapters.roadRunnerPacket(bad, "RrC");
        assertArrayEquals(new double[]{5, 6, 0}, arr("Field/RrC/Pose"), EPS);
    }

    @Test
    public void prefixNamesTheGroupAndNullMeansDash() {
        KineticAdapters.roadRunnerPacket(rrPacket(1, 2, 0, 0, 0, 0), "RrD/");
        assertArrayEquals(new double[]{1, 2, 0}, arr("Field/RrD/Pose"), EPS);
        assertEquals("RrD", meta("RrD/Error", "group"));

        KineticAdapters.roadRunnerPacket(rrPacket(3, 4, 0, 0, 0, 0));
        assertArrayEquals(new double[]{3, 4, 0}, arr("Field/Dash/Pose"), EPS);
        assertEquals("Dash", meta("Field/Dash/Target", "group"));
        KineticAdapters.roadRunnerPacket(rrPacket(5, 4, 0, 0, 0, 0), "");
        assertArrayEquals(new double[]{5, 4, 0}, arr("Field/Dash/Pose"), EPS);
    }

    @Test
    public void ftcDashboardPacketMapsTheRoadRunnerKeysToo() {
        // INTEROP-SPEC §4.4: a team that mirrors its packet with ftcDashboardPacket gets the pose, error, and target
        KineticAdapters.ftcDashboardPacket(rrPacket(24, 36, 90, 10, 2, 15), "RrDash");
        assertArrayEquals(new double[]{24, 36, Math.PI / 2}, arr("Field/RrDash/Pose"), EPS);
        assertArrayEquals(new double[]{10, 2, Math.toRadians(15)}, arr("RrDash/Error"), EPS);
        assertArrayEquals(new double[]{22, 46, Math.toRadians(105)}, arr("Field/RrDash/Target"), EPS);
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/RrDash/Target", "role"));
        // the keys are still mirrored as topics of their own
        assertEquals(24.0, topic("RrDash/x").value());

        // no prefix: the group is Dash, the same as the packet's field drawing
        KineticAdapters.ftcDashboardPacket(rrPacket(3, 4, 0, 1, 0, 0));
        assertArrayEquals(new double[]{3, 4, 0}, arr("Field/Dash/Pose"), EPS);
        assertArrayEquals(new double[]{4, 4, 0}, arr("Field/Dash/Target"), EPS);

        // a packet without the keys publishes no pose
        TelemetryPacket plain = new TelemetryPacket(false);
        plain.put("speed", 3);
        KineticAdapters.ftcDashboardPacket(plain, "RrDashPlain");
        assertNull(store().get("Field/RrDashPlain/Pose"));
    }

    @Test
    public void numbersInTheDataMapAreReadAsIs() {
        Map<String, Object> data = new HashMap<String, Object>();
        data.put("x", 7.0);
        data.put("y", 8);
        data.put("heading (deg)", 0.0);
        data.put("xError", 2.0f);
        data.put("yError", 0L);
        data.put("headingError (deg)", 0.0);
        KineticAdapters.roadRunnerKeys(data, "RrE");
        assertArrayEquals(new double[]{7, 8, 0}, arr("Field/RrE/Pose"), EPS);
        assertArrayEquals(new double[]{9, 8, 0}, arr("Field/RrE/Target"), EPS);
    }

    @Test
    public void nullAndOddPacketsLogOnceAndNeverThrow() {
        KineticAdapters.roadRunnerPacket(null);
        KineticAdapters.roadRunnerPacket(null, "RrF");
        assertEquals(1, logsContaining("Kinetic.roadRunnerPacket: the packet is null"));
        KineticAdapters.roadRunnerPacket(new StringBuilder("not a packet"), "RrF");
        KineticAdapters.roadRunnerPacket(new StringBuilder("again"), "RrF");
        assertNull(store().get("Field/RrF/Pose"));
    }

    @Test
    public void anUnchangedNumericPacketAllocatesNothing() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        Map<String, Object> data = new HashMap<String, Object>();
        data.put("x", 7.0);
        data.put("y", 8.0);
        data.put("heading (deg)", 30.0);
        data.put("xError", 2.0);
        data.put("yError", 1.0);
        data.put("headingError (deg)", 5.0);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) KineticAdapters.roadRunnerKeys(data, "RrAlloc");
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) KineticAdapters.roadRunnerKeys(data, "RrAlloc");
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 unchanged calls allocated " + used + " bytes", used < 1024);
    }

    // ------------------------------------------------------------------------------------------------ Pedro target

    @Test
    public void pedro3ClosestPoseIsTheTargetWhileFollowing() {
        com.kinetic.adapt.fakes.pedrotarget.Follower3 f = new com.kinetic.adapt.fakes.pedrotarget.Follower3();
        KineticAdapters.pedro(f, "PtA", null);
        assertNotNull(store().get("Field/PtA"));
        assertNull("no path, no target", store().get("Field/PtATarget"));

        f.path = new Object();
        KineticAdapters.pedro(f, "PtA", null);
        assertArrayEquals(new double[]{30, 40, 0.5}, arr("Field/PtATarget"), EPS);
        assertEquals("pose", topic("Field/PtATarget").kind());
        assertEquals(KineticRoles.TARGET_POSE, meta("Field/PtATarget", "role"));
        assertEquals("pedro", meta("Field/PtATarget", "frame"));
        assertEquals("PtA", meta("Field/PtATarget", "group"));

        // idle again: the last target stays
        f.path = null;
        f.closest = new com.kinetic.adapt.fakes.pedro3.Pose(0, 0, 0);
        KineticAdapters.pedro(f, "PtA", null);
        assertArrayEquals(new double[]{30, 40, 0.5}, arr("Field/PtATarget"), EPS);
    }

    @Test
    public void pedro2PathPointIsReadThroughGetPoseWithTheHeadingGoal() {
        com.kinetic.adapt.fakes.pedrotarget.Follower2 f = new com.kinetic.adapt.fakes.pedrotarget.Follower2();
        f.path = new Object();
        KineticAdapters.pedro(f, "PtB", null);
        assertArrayEquals(new double[]{50, 60, 1.25}, arr("Field/PtB" + "Target"), EPS);
    }

    @Test
    public void pedro1ClosestPoseIsAPose() {
        com.kinetic.adapt.fakes.pedrotarget.Follower1 f = new com.kinetic.adapt.fakes.pedrotarget.Follower1();
        f.path = new Object();
        KineticAdapters.pedro(f, "PtC", null);
        assertArrayEquals(new double[]{7, 8, 0.9}, arr("Field/PtCTarget"), EPS);
    }

    @Test
    public void missingOrUnreadableTargetMembersLogOnceAndSkip() {
        KineticAdapters.pedro(new com.kinetic.adapt.fakes.pedrotarget.FollowerNoTarget(), "PtD", null);
        KineticAdapters.pedro(new com.kinetic.adapt.fakes.pedrotarget.FollowerNoTarget(), "PtD", null);
        assertEquals(1, logsContaining("has no closestPose() or getClosestPose()"));
        assertNotNull("the pose is still published", store().get("Field/PtD"));
        assertNull(store().get("Field/PtDTarget"));

        KineticAdapters.pedro(new com.kinetic.adapt.fakes.pedrotarget.FollowerOpaque(), "PtE", null);
        KineticAdapters.pedro(new com.kinetic.adapt.fakes.pedrotarget.FollowerOpaque(), "PtE", null);
        assertEquals(1, logsContaining("has no x, y, getPose(), or pose()"));
        assertNull(store().get("Field/PtETarget"));
    }

    @Test
    public void existingPedroFakesStillPublishTheirPoses() {
        com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
        KineticAdapters.pedro(f, "PtF", null);
        assertArrayEquals(new double[]{72, 36, Math.PI / 2}, arr("Field/PtF"), EPS);
        assertNull(store().get("Field/PtFTarget"));
    }
}
