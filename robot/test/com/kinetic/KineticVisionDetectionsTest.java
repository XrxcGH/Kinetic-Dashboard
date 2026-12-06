package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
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

/**
 * KineticVision Phase 1 additions: std devs, capture age, pipeline, cluster, image size, the second robot pose, and the
 * per-detection and per-box parallel arrays (units, groups, the cap, and send() publishing only what was set).
 * Each test uses its own camera name: Kinetic.vision instances and logOnce keys live for the whole process.
 */
public class KineticVisionDetectionsTest {
    private static final double IN_PER_M = 39.37007874015748;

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

    private static void assertMeta(String name, String role, String group, String units) {
        Map<String, Object> m = topic(name).meta();
        assertEquals(name + " role", role, m.get("role"));
        assertEquals(name + " group", group, m.get("group"));
        assertEquals(name + " units", units, m.get("units"));
    }

    private static double[] arr(String name) {
        return (double[]) value(name);
    }

    private int logCount(String fragment) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) n++;
        }
        return n;
    }

    @Test
    public void newScalarLeavesHaveRolesGroupsAndUnits() {
        Kinetic.vision("VdLeaves").stdDevs(2, 3, 0.1).captureAgeMs(42).pipeline(3).cluster("North wall", 75)
                .imageSize(640, 480).send();
        assertMeta("VdLeaves/stdDevs", KineticRoles.VISION_STDDEVS, "VdLeaves", null);
        assertMeta("VdLeaves/captureAgeMs", KineticRoles.VISION_CAPTURE_AGE, "VdLeaves", "ms");
        assertMeta("VdLeaves/pipeline", KineticRoles.PIPELINE_INDEX, "VdLeaves", null);
        assertMeta("VdLeaves/cluster", null, "VdLeaves", null);
        assertMeta("VdLeaves/clusterPct", null, "VdLeaves", "%");
        assertMeta("VdLeaves/imageW", null, "VdLeaves", "px");
        assertMeta("VdLeaves/imageH", null, "VdLeaves", "px");
        assertArrayEquals(new double[]{2, 3, 0.1}, arr("VdLeaves/stdDevs"), 0);
        assertEquals(42.0, (Double) value("VdLeaves/captureAgeMs"), 0);
        assertEquals(3.0, (Double) value("VdLeaves/pipeline"), 0);
        assertEquals("North wall", value("VdLeaves/cluster"));
        assertEquals(75.0, (Double) value("VdLeaves/clusterPct"), 0);
        assertEquals(640.0, (Double) value("VdLeaves/imageW"), 0);
        assertEquals(480.0, (Double) value("VdLeaves/imageH"), 0);
        for (Topic t : store().all()) {
            if (t.name.startsWith("VdLeaves/")) assertEquals(t.name, "value", t.kind());
        }
        // nothing else was created: only set leaves exist
        assertNull(store().get("VdLeaves/valid"));
        assertNull(store().get("VdLeaves/latencyMs"));
        assertNull(store().get("VdLeaves/det/id"));
        assertNull(store().get("VdLeaves/box/cx"));
        assertNull(store().get("Field/VdLeaves"));
        assertNull(store().get("Field/VdLeaves MT1"));
    }

    @Test
    public void stdDevLengthsFollowTheLengthUnitAndHeadingStaysRadians() {
        Kinetic.vision("VdStd").inMeters().stdDevs(0.5, 0.25, 0.2).send();
        double[] s = arr("VdStd/stdDevs");
        assertEquals(0.5 * IN_PER_M, s[0], 1e-9);
        assertEquals(0.25 * IN_PER_M, s[1], 1e-9);
        assertEquals(0.2, s[2], 0);
        Kinetic.vision("VdStd").inMillimeters().stdDevs(25.4, 0, 0).send();
        assertEquals(1.0, arr("VdStd/stdDevs")[0], 1e-9);
    }

    @Test
    public void captureAgeIsSeparateFromLatencyAndLeavesCanBeRenamed() {
        Kinetic.vision("VdAge").leaf(KineticRoles.LATENCY_MS, "ageMs").leaf(KineticRoles.VISION_CAPTURE_AGE, "totalMs")
                .leaf(KineticRoles.PIPELINE_INDEX, "pipe").latencyMs(12).captureAgeMs(30).pipeline(1).send();
        assertEquals(12.0, (Double) value("VdAge/ageMs"), 0);
        assertEquals(30.0, (Double) value("VdAge/totalMs"), 0);
        assertEquals(KineticRoles.VISION_CAPTURE_AGE, meta("VdAge/totalMs", "role"));
        assertEquals(1.0, (Double) value("VdAge/pipe"), 0);
        assertNull(store().get("VdAge/captureAgeMs"));
        assertNull(store().get("VdAge/pipeline"));
    }

    @Test
    public void detectionsArePublishedAsParallelArrays() {
        KineticVision v = Kinetic.vision("VdDet");
        v.valid(true).detection(5, 10, -2, 30, 15, 1, -1, 120.5).detection(9, -4, 3, 48, -30, 0, 2, 80).send();
        assertArrayEquals(new double[]{5, 9}, arr("VdDet/det/id"), 0);
        assertArrayEquals(new double[]{10, -4}, arr("VdDet/det/x"), 0);
        assertArrayEquals(new double[]{-2, 3}, arr("VdDet/det/y"), 0);
        assertArrayEquals(new double[]{30, 48}, arr("VdDet/det/z"), 0);
        assertArrayEquals(new double[]{15, -30}, arr("VdDet/det/yaw"), 0);
        assertArrayEquals(new double[]{1, 0}, arr("VdDet/det/pitch"), 0);
        assertArrayEquals(new double[]{-1, 2}, arr("VdDet/det/roll"), 0);
        assertArrayEquals(new double[]{120.5, 80}, arr("VdDet/det/margin"), 0);
        String g = "VdDet/detections";
        assertMeta("VdDet/det/id", null, g, null);
        assertMeta("VdDet/det/x", null, g, "in");
        assertMeta("VdDet/det/y", null, g, "in");
        assertMeta("VdDet/det/z", null, g, "in");
        assertMeta("VdDet/det/yaw", null, g, "deg");
        assertMeta("VdDet/det/pitch", null, g, "deg");
        assertMeta("VdDet/det/roll", null, g, "deg");
        assertMeta("VdDet/det/margin", null, g, null);
        // no robot pose per detection was given: rx, ry, and rh are not created
        assertNull(store().get("VdDet/det/rx"));
        assertNull(store().get("VdDet/det/ry"));
        assertNull(store().get("VdDet/det/rh"));
        // a later loop with fewer detections shrinks the arrays
        v.valid(true).detection(2, 1, 1, 1, 0, 0, 0, 50).send();
        assertArrayEquals(new double[]{2}, arr("VdDet/det/id"), 0);
        assertArrayEquals(new double[]{50}, arr("VdDet/det/margin"), 0);
    }

    @Test
    public void detectionLengthsFollowTheLengthUnit() {
        Kinetic.vision("VdDetM").inMeters().detection(1, 1, -0.5, 2, 10, 20, 30, 99).detectionRobotPose(1.5, -1, 90)
                .send();
        assertEquals(IN_PER_M, arr("VdDetM/det/x")[0], 1e-9);
        assertEquals(-0.5 * IN_PER_M, arr("VdDetM/det/y")[0], 1e-9);
        assertEquals(2 * IN_PER_M, arr("VdDetM/det/z")[0], 1e-9);
        assertEquals(10, arr("VdDetM/det/yaw")[0], 0); // angles are never converted
        assertEquals(1.5 * IN_PER_M, arr("VdDetM/det/rx")[0], 1e-9);
        assertEquals(-IN_PER_M, arr("VdDetM/det/ry")[0], 1e-9);
        assertEquals(90, arr("VdDetM/det/rh")[0], 0);
        assertEquals("in", meta("VdDetM/det/x", "units"));
    }

    @Test
    public void detectionRobotPoseFillsTheLastDetectionAndNaNElsewhere() {
        KineticVision v = Kinetic.vision("VdPose").frame("ftc");
        v.detection(1, 0, 0, 10, 0, 0, 0, 90).detectionRobotPose(20, 30, 45)
                .detection(2, 0, 0, 20, 0, 0, 0, 80) // a tag with no field pose
                .detection(3, 0, 0, 30, 0, 0, 0, 70).detectionRobotPose(21, 31, 46).send();
        double[] rx = arr("VdPose/det/rx"), ry = arr("VdPose/det/ry"), rh = arr("VdPose/det/rh");
        assertEquals(3, rx.length);
        assertEquals(20, rx[0], 0);
        assertTrue(Double.isNaN(rx[1]));
        assertEquals(21, rx[2], 0);
        assertEquals(30, ry[0], 0);
        assertTrue(Double.isNaN(ry[1]));
        assertEquals(46, rh[2], 0);
        assertMeta("VdPose/det/rx", null, "VdPose/detections", "in");
        assertMeta("VdPose/det/rh", null, "VdPose/detections", "deg");
        assertEquals("ftc", meta("VdPose/det/rx", "frame"));
        assertEquals("ftc", meta("VdPose/det/rh", "frame"));
        assertNull("camera-frame arrays carry no field frame", meta("VdPose/det/x", "frame"));
        // once rx exists, later loops keep it parallel with NaN even without a robot pose
        v.detection(4, 0, 0, 5, 0, 0, 0, 60).detection(5, 0, 0, 6, 0, 0, 0, 61).send();
        rx = arr("VdPose/det/rx");
        assertEquals(2, rx.length);
        assertTrue(Double.isNaN(rx[0]) && Double.isNaN(rx[1]));
        assertEquals(2, arr("VdPose/det/id").length);
        // changing the frame updates the existing topics' meta
        v.frame("pedro").detection(6, 0, 0, 5, 0, 0, 0, 60).detectionRobotPose(1, 2, 3).send();
        assertEquals("pedro", meta("VdPose/det/ry", "frame"));
        v.frame(null).detection(6, 0, 0, 5, 0, 0, 0, 60).detectionRobotPose(1, 2, 3).send();
        assertNull(meta("VdPose/det/ry", "frame"));
    }

    @Test
    public void detectionRobotPoseWithoutADetectionIsIgnoredAndLoggedOnce() {
        KineticVision v = Kinetic.vision("VdNoDet");
        v.detectionRobotPose(1, 2, 3).detectionRobotPose(1, 2, 3).valid(true).send();
        assertNull(store().get("VdNoDet/det/rx"));
        assertNull(store().get("VdNoDet/det/id"));
        assertEquals(1, logCount("Kinetic.vision(VdNoDet).detectionRobotPose"));
        // a pose given in an earlier loop does not leak into the next loop's first detection
        v.detection(1, 0, 0, 1, 0, 0, 0, 1).send();
        assertNull(store().get("VdNoDet/det/rx"));
    }

    @Test
    public void detectionsAreCappedAndTheOverflowIsLoggedOnce() {
        KineticVision v = Kinetic.vision("VdCap");
        for (int loop = 0; loop < 2; loop++) {
            for (int i = 0; i < KineticVision.MAX_DETECTIONS + 4; i++) {
                v.detection(i, i, 0, 0, 0, 0, 0, 0);
                // the dropped detection's pose is ignored instead of overwriting the last kept one
                v.detectionRobotPose(100 + i, 0, 0);
            }
            v.send();
            double[] ids = arr("VdCap/det/id");
            assertEquals(KineticVision.MAX_DETECTIONS, ids.length);
            assertEquals(KineticVision.MAX_DETECTIONS - 1, ids[KineticVision.MAX_DETECTIONS - 1], 0);
            assertEquals(100 + KineticVision.MAX_DETECTIONS - 1, arr("VdCap/det/rx")[KineticVision.MAX_DETECTIONS - 1],
                    0);
        }
        assertEquals(1, logCount("Kinetic.vision(VdCap).detection: more than 16 detections"));
        assertEquals(16, KineticVision.MAX_DETECTIONS);
    }

    @Test
    public void boxesArePublishedAsParallelArraysAndCapped() {
        KineticVision v = Kinetic.vision("VdBox");
        v.imageSize(320, 240).box(100, 120, 40, 30, 15).box(200, 60, 10, 12, -5).send();
        assertArrayEquals(new double[]{100, 200}, arr("VdBox/box/cx"), 0);
        assertArrayEquals(new double[]{120, 60}, arr("VdBox/box/cy"), 0);
        assertArrayEquals(new double[]{40, 10}, arr("VdBox/box/w"), 0);
        assertArrayEquals(new double[]{30, 12}, arr("VdBox/box/h"), 0);
        assertArrayEquals(new double[]{15, -5}, arr("VdBox/box/angle"), 0);
        assertMeta("VdBox/box/cx", null, "VdBox/detections", "px");
        assertMeta("VdBox/box/h", null, "VdBox/detections", "px");
        assertMeta("VdBox/box/angle", null, "VdBox/detections", "deg");
        // box sizes are pixels: the length unit does not apply
        v.inMeters().box(1, 2, 3, 4, 5).send();
        assertArrayEquals(new double[]{1}, arr("VdBox/box/cx"), 0);
        assertArrayEquals(new double[]{4}, arr("VdBox/box/h"), 0);
        for (int i = 0; i < KineticVision.MAX_DETECTIONS + 3; i++) v.box(i, 0, 1, 1, 0);
        v.send();
        assertEquals(KineticVision.MAX_DETECTIONS, arr("VdBox/box/cx").length);
        assertEquals(1, logCount("Kinetic.vision(VdBox).box: more than 16 boxes"));
        assertNull("boxes do not create detection arrays", store().get("VdBox/det/id"));
    }

    @Test
    public void sendPublishesOnlyWhatWasSetThisLoop() {
        KineticVision v = Kinetic.vision("VdOnly");
        v.valid(true).detection(7, 1, 2, 3, 0, 0, 0, 50).box(10, 10, 5, 5, 0).stdDevs(1, 1, 0.1).cluster("C", 50)
                .robotPoseAlt(10, 20, 0.5).send();
        double[] ids = arr("VdOnly/det/id");
        double[] cx = arr("VdOnly/box/cx");
        double[] alt = (double[]) value("Field/VdOnly MT1");
        long idWrites = topic("VdOnly/det/id").writeCount();
        // the next loop sets only valid: the arrays, std devs, cluster, and alt pose keep their last values untouched
        v.valid(true).send();
        assertSame(ids, value("VdOnly/det/id"));
        assertSame(cx, value("VdOnly/box/cx"));
        assertSame(alt, value("Field/VdOnly MT1"));
        assertEquals(idWrites, topic("VdOnly/det/id").writeCount());
        assertArrayEquals(new double[]{1, 1, 0.1}, arr("VdOnly/stdDevs"), 0);
        // staged values are forgotten after send: a loop that sets nothing publishes nothing new
        v.send();
        assertSame(ids, value("VdOnly/det/id"));
    }

    @Test
    public void unchangedArraysAreNotRewritten() {
        KineticVision v = Kinetic.vision("VdSame");
        v.detection(1, 2, 3, 4, 5, 6, 7, 8).box(1, 2, 3, 4, 5).send();
        Object ids = value("VdSame/det/id");
        Object cx = value("VdSame/box/cx");
        v.detection(1, 2, 3, 4, 5, 6, 7, 8).box(1, 2, 3, 4, 5).send();
        assertSame(ids, value("VdSame/det/id"));
        assertSame(cx, value("VdSame/box/cx"));
    }

    @Test
    public void noTargetDropsTargetDataAndKeepsCameraHealth() {
        KineticVision v = Kinetic.vision("VdNo");
        v.detection(1, 0, 0, 1, 0, 0, 0, 1).box(1, 1, 1, 1, 0).stdDevs(1, 1, 1).cluster("C", 10).robotPoseAlt(1, 2, 3)
                .robotPose(1, 2, 3).captureAgeMs(55).pipeline(2).imageSize(640, 480).latencyMs(9).fps(30)
                .status("OK").noTarget().send();
        assertEquals(Boolean.FALSE, value("VdNo/valid"));
        assertNull(store().get("VdNo/det/id"));
        assertNull(store().get("VdNo/box/cx"));
        assertNull(store().get("VdNo/stdDevs"));
        assertNull(store().get("VdNo/cluster"));
        assertNull(store().get("VdNo/clusterPct"));
        assertNull(store().get("Field/VdNo"));
        assertNull(store().get("Field/VdNo MT1"));
        assertEquals(55.0, (Double) value("VdNo/captureAgeMs"), 0);
        assertEquals(2.0, (Double) value("VdNo/pipeline"), 0);
        assertEquals(640.0, (Double) value("VdNo/imageW"), 0);
        assertEquals(480.0, (Double) value("VdNo/imageH"), 0);
        assertEquals(9.0, (Double) value("VdNo/latencyMs"), 0);
        assertEquals(30.0, (Double) value("VdNo/fps"), 0);
        assertEquals("OK", value("VdNo/status"));
        // calls after noTarget() in the same loop are kept, and the next loop starts fresh
        v.noTarget().detection(3, 0, 0, 1, 0, 0, 0, 1).send();
        assertArrayEquals(new double[]{3}, arr("VdNo/det/id"), 0);
        // the pose topics keep their last value after a later noTarget()
        v.robotPose(4, 5, 0).robotPoseAlt(6, 7, 0).send();
        v.noTarget().send();
        assertArrayEquals(new double[]{4, 5, 0}, (double[]) value("Field/VdNo"), 0);
        assertArrayEquals(new double[]{6, 7, 0}, (double[]) value("Field/VdNo MT1"), 0);
    }

    @Test
    public void robotPoseAltIsASecondPoseTopic() {
        Kinetic.vision("VdAlt").inMeters().poseDegrees(true).frame("ftc").robotPose(1, 1, 0).robotPoseAlt(1, -1, 90)
                .send();
        Topic alt = topic("Field/VdAlt MT1");
        assertEquals("pose", alt.kind());
        assertEquals(Topic.DOUBLE_ARR, alt.type());
        assertEquals(KineticRoles.VISION_POSE_ALT, alt.meta().get("role"));
        assertEquals("VdAlt", alt.meta().get("group"));
        assertEquals("ftc", alt.meta().get("frame"));
        double[] p = (double[]) alt.value();
        assertEquals(3, p.length);
        assertEquals(IN_PER_M, p[0], 1e-9);
        assertEquals(-IN_PER_M, p[1], 1e-9);
        assertEquals(Math.PI / 2, p[2], 1e-12);
        assertEquals(KineticRoles.VISION_POSE, meta("Field/VdAlt", "role"));
    }

    @Test
    public void robotPoseAltCanBeRenamedAndStandsAlone() {
        Kinetic.vision("VdAlt2").leaf(KineticRoles.VISION_POSE_ALT, "VdAlt2 MT2").robotPoseAlt(5, 6, 0.25).send();
        assertArrayEquals(new double[]{5, 6, 0.25}, (double[]) value("Field/VdAlt2 MT2"), 0);
        assertEquals(KineticRoles.VISION_POSE_ALT, meta("Field/VdAlt2 MT2", "role"));
        assertNull(store().get("Field/VdAlt2 MT1"));
        assertNull("the main pose is not created by the alt pose", store().get("Field/VdAlt2"));
    }

    @Test
    public void competitionModePublishesNothing() {
        Kinetic.competitionMode(true);
        KineticVision v = Kinetic.vision("VdComp");
        for (int i = 0; i < KineticVision.MAX_DETECTIONS + 2; i++) {
            v.detection(i, 1, 2, 3, 0, 0, 0, 1).detectionRobotPose(1, 2, 3).box(i, 1, 1, 1, 0);
        }
        v.valid(true).stdDevs(1, 1, 1).captureAgeMs(5).pipeline(1).cluster("C", 50).imageSize(640, 480)
                .robotPoseAlt(1, 2, 3).frame("ftc").send();
        v.noTarget().send();
        assertEquals("no topic created", 0, store().size());
        Kinetic.competitionMode(false);
        // staged values from the competition loop were forgotten by send()
        v.valid(true).send();
        assertNull(store().get("VdComp/det/id"));
        assertNull(store().get("Field/VdComp MT1"));
        assertFalse(store().get("VdComp/valid") == null);
    }
}
