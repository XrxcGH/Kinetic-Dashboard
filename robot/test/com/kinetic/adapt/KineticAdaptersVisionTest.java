package com.kinetic.adapt;

import com.kinetic.KineticVision;
import com.kinetic.adapt.fakes.sdk.AngleUnit;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterDetection;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterMemberMetadata;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterMetadata;
import com.kinetic.adapt.fakes.sdk.AprilTagDetection;
import com.kinetic.adapt.fakes.sdk.AprilTagPoseFtc;
import com.kinetic.adapt.fakes.sdk.AprilTagPoseRaw;
import com.kinetic.adapt.fakes.sdk.AprilTagProcessor;
import com.kinetic.adapt.fakes.sdk.AprilTagSingleDetection;
import com.kinetic.adapt.fakes.sdk.ColorBlob;
import com.kinetic.adapt.fakes.sdk.ColorBlobPartial;
import com.kinetic.adapt.fakes.sdk.DistanceUnit;
import com.kinetic.adapt.fakes.sdk.Limelight3A;
import com.kinetic.adapt.fakes.sdk.Point;
import com.kinetic.adapt.fakes.sdk.Pose3D;
import com.kinetic.adapt.fakes.sdk.Position;
import com.kinetic.adapt.fakes.sdk.Quaternion;
import com.kinetic.adapt.fakes.sdk.RotatedRect;
import com.kinetic.adapt.fakes.sdk.Size;
import com.kinetic.adapt.fakes.sdk.VectorF;
import com.kinetic.adapt.fakes.sdk.YawPitchRollAngles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * 7c S6 (VISION-TOOLS-SPEC §3.3 A3-A6 and A8): the KineticVision leaves the AprilTag, Limelight, and color blob adapters
 * publish, against the SDK fakes in {@code fakes/sdk}. A7 (the AprilTag heading offset) is held for a bench check and
 * not covered here. Each test uses its own camera names; the store is the process-wide one.
 */
public class KineticAdaptersVisionTest {
    private static final double EPS = 1e-9;
    private static final double IN_PER_M = 39.37007874015748;
    private static final double NAN = Double.NaN;
    private static final DistanceUnit IN = DistanceUnit.INCH;

    private final List<String[]> logs = Collections.synchronizedList(new ArrayList<String[]>());

    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(new String[]{level, src, msg});
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static Topic topic(String name) {
        Topic t = store().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    private static Object val(String name) {
        return topic(name).value();
    }

    private static double d(String name) {
        return (Double) val(name);
    }

    private static double[] arr(String name) {
        return (double[]) val(name);
    }

    private static Object meta(String name, String key) {
        Map<String, Object> m = topic(name).meta();
        return m == null ? null : m.get(key);
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String[] l : logs) {
                if (l[2].contains(text)) n++;
            }
        }
        return n;
    }

    private static Pose3D pose3d(DistanceUnit u, double x, double y, double z, double yawDeg) {
        return new Pose3D(new Position(u, x, y, z, 0), new YawPitchRollAngles(AngleUnit.DEGREES, yawDeg, 0, 0, 0));
    }

    private static AprilTagPoseFtc ftc(double range, double yaw, double pitch, double roll) {
        return new AprilTagPoseFtc(0, range, 0, yaw, pitch, roll, range, 0, 0);
    }

    /** A cluster the library does not place on the field (zero position, identity orientation). */
    private static AprilTagClusterMetadata loose() {
        return new AprilTagClusterMetadata(new ArrayList<AprilTagClusterMemberMetadata>(), "Loose", "L",
                new VectorF(0, 0, 0), IN, new Quaternion());
    }

    // ------------------------------------------------------------------------------------------------ AprilTags (A3, A4)

    @Test
    public void aprilTagsPublishPerDetectionLeavesInInchesAndDegrees() {
        List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
        long stamp = System.nanoTime() - 40_000_000L;
        // a single tag in millimeters with radian angles; rawPose (254, -127, 1016) mm = (10, -5, 40) in
        l.add(new AprilTagSingleDetection(5, 42, ftc(1016, 0.2, 0.1, -0.05), new AprilTagPoseRaw(254, -127, 1016),
                pose3d(DistanceUnit.MM, 254, 508, 0, 30), stamp, DistanceUnit.MM));
        // a placed cluster (2 of 4 found) and a cluster with no field pose, in inches
        l.add(new AprilTagClusterDetection(50, AprilTagClusterMetadata.of("Hive", 4, 10, 20), ftc(30, 0.5, 0, 0),
                new AprilTagPoseRaw(3, -2, 30), pose3d(IN, 12, 24, 0, 90), stamp, IN));
        l.add(new AprilTagClusterDetection(100, loose(), ftc(20, 0, 0, 0), new AprilTagPoseRaw(1, 1, 20),
                pose3d(IN, 7, 7, 0, 0), stamp, IN));
        KineticAdapters.aprilTags(l, "AtDet", true);

        assertArrayEquals("clusters have no id: -1", new double[]{5, -1, -1}, arr("AtDet/det/id"), EPS);
        assertArrayEquals(new double[]{10, 3, 1}, arr("AtDet/det/x"), 1e-9);
        assertArrayEquals(new double[]{-5, -2, 1}, arr("AtDet/det/y"), 1e-9);
        assertArrayEquals(new double[]{40, 30, 20}, arr("AtDet/det/z"), 1e-9);
        assertArrayEquals(new double[]{Math.toDegrees(0.2), Math.toDegrees(0.5), 0}, arr("AtDet/det/yaw"), 1e-9);
        assertArrayEquals(new double[]{Math.toDegrees(0.1), 0, 0}, arr("AtDet/det/pitch"), 1e-9);
        assertArrayEquals(new double[]{Math.toDegrees(-0.05), 0, 0}, arr("AtDet/det/roll"), 1e-9);
        assertArrayEquals("clusters have no decision margin", new double[]{42, NAN, NAN}, arr("AtDet/det/margin"), 0);
        // each detection's own robot pose; NaN for the cluster with no field pose (A1's rule)
        assertArrayEquals(new double[]{10, 12, NAN}, arr("AtDet/det/rx"), 1e-9);
        assertArrayEquals(new double[]{20, 24, NAN}, arr("AtDet/det/ry"), 1e-9);
        assertArrayEquals(new double[]{30, 90, NAN}, arr("AtDet/det/rh"), 1e-9);
        assertEquals("in", meta("AtDet/det/x", "units"));
        assertEquals("deg", meta("AtDet/det/yaw", "units"));
        assertEquals("AtDet/detections", meta("AtDet/det/x", "group"));
        assertEquals("ftc", meta("AtDet/det/rx", "frame"));

        // A3: the cluster with the most tags found (Hive, 2 of 4; Loose has no members and counts 1)
        assertEquals("Hive", val("AtDet/cluster"));
        assertEquals(50, d("AtDet/clusterPct"), EPS);

        // A4: capture age from frameAcquisitionNanoTime (System.nanoTime clock)
        double age = d("AtDet/captureAgeMs");
        assertTrue("age " + age, age >= 40 && age < 40_000);
        assertEquals("visionCaptureAge", meta("AtDet/captureAgeMs", "role"));

        // the existing leaves are unchanged: the pose from the placed cluster, 1 + 2 tags behind usable poses
        assertArrayEquals(new double[]{12, 24, Math.PI / 2, 3}, arr("Field/AtDet"), 1e-9);
        assertEquals(1 + 2 + 1, d("AtDet/tagCount"), EPS);
    }

    @Test
    public void aprilTagsStageAtMostSixteenDetectionsWithoutAWarning() {
        AprilTagProcessor p = new AprilTagProcessor();
        for (int i = 0; i < 20; i++) {
            p.detections.add(new AprilTagSingleDetection(i, 30, ftc(10 + i, 0, 0, 0), new AprilTagPoseRaw(i, 0, 10),
                    null, System.nanoTime(), IN));
        }
        for (int loop = 0; loop < 3; loop++) KineticAdapters.aprilTags(p, "AtCap");
        assertEquals(KineticVision.MAX_DETECTIONS, arr("AtCap/det/id").length);
        assertEquals(15, arr("AtCap/det/id")[15], EPS);
        assertEquals(20, arr("AtCap/tags").length);
        assertEquals(0, logsContaining("detections in one loop"));
        assertNull("no robot poses, no rx", store().get("AtCap/det/rx"));
        assertEquals(0, p.freshCalls);
    }

    @Test
    public void aprilTagClusterNamesFallBackToShortNameThenEmpty() {
        List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
        l.add(new AprilTagClusterDetection(75, new AprilTagClusterMetadata(new ArrayList<AprilTagClusterMemberMetadata>(),
                null, "Short", new VectorF(1, 2, 0), IN, new Quaternion()), ftc(20, 0, 0, 0), null, null, 1, IN));
        KineticAdapters.aprilTags(l, "AtShort");
        assertEquals("Short", val("AtShort/cluster"));
        assertEquals(75, d("AtShort/clusterPct"), EPS);
        assertArrayEquals("no rawPose: NaN", new double[]{NAN}, arr("AtShort/det/x"), 0);

        l.clear();
        l.add(new AprilTagClusterDetection(25, ftc(20, 0, 0, 0), 1, IN));
        KineticAdapters.aprilTags(l, "AtNoMeta");
        assertEquals("", val("AtNoMeta/cluster"));
        assertEquals(25, d("AtNoMeta/clusterPct"), EPS);

        l.clear();
        l.add(new AprilTagSingleDetection(4, ftc(20, 0, 0, 0), null, 1, IN));
        KineticAdapters.aprilTags(l, "AtNoCluster");
        assertNull("no cluster in view, no cluster leaf", store().get("AtNoCluster/cluster"));
    }

    // ------------------------------------------------------------------------------------------------ Limelight (A5, A6)

    private static Limelight3A limelight() {
        Limelight3A ll = new Limelight3A();
        ll.result.botposeTagCount = 2;
        ll.result.botpose = pose3d(DistanceUnit.METER, 1.0, 2.0, 0, 90);
        ll.result.botposeMt2 = pose3d(DistanceUnit.METER, 1.1, 2.2, 0, 45);
        ll.result.stddevMt1 = new double[]{0.1, 0.2, 9, 9, 9, 5};
        ll.result.stddevMt2 = new double[]{0.3, 0.4, 9, 9, 9, 10};
        ll.result.pipelineIndex = 3;
        return ll;
    }

    @Test
    public void limelightPublishesBothMegaTagPosesStdDevsPipelineAndCaptureAge() {
        Limelight3A ll = limelight();
        KineticAdapters.limelight(ll, "LlV");
        assertArrayEquals(new double[]{IN_PER_M, 2 * IN_PER_M, Math.PI / 2, 2}, arr("Field/LlV"), 1e-9);
        assertArrayEquals("the MegaTag 2 pose as the alternate", new double[]{1.1 * IN_PER_M, 2.2 * IN_PER_M,
                Math.PI / 4}, arr("Field/LlV MT2"), 1e-9);
        assertEquals("visionPoseAlt", meta("Field/LlV MT2", "role"));
        assertEquals("ftc", meta("Field/LlV MT2", "frame"));
        assertEquals("pose", topic("Field/LlV MT2").kind());
        assertArrayEquals("MT1 std devs: meters to inches, degrees to radians",
                new double[]{0.1 * IN_PER_M, 0.2 * IN_PER_M, Math.toRadians(5)}, arr("LlV/stdDevs"), 1e-9);
        assertEquals("visionStdDevs", meta("LlV/stdDevs", "role"));
        assertEquals(3, d("LlV/pipeline"), EPS);
        assertEquals("pipelineIndex", meta("LlV/pipeline", "role"));
        assertEquals("staleness 3 + capture 20 + targeting 5", 28, d("LlV/captureAgeMs"), EPS);
        assertEquals("visionCaptureAge", meta("LlV/captureAgeMs", "role"));

        // MegaTag 2 selected: MT2 is the main pose, MT1 the alternate, the MT2 std devs
        KineticAdapters.limelight(ll, "LlV", true);
        assertArrayEquals(new double[]{1.1 * IN_PER_M, 2.2 * IN_PER_M, Math.PI / 4, 2}, arr("Field/LlV"), 1e-9);
        assertArrayEquals(new double[]{IN_PER_M, 2 * IN_PER_M, Math.PI / 2}, arr("Field/LlV MT1"), 1e-9);
        assertEquals("visionPoseAlt", meta("Field/LlV MT1", "role"));
        assertArrayEquals(new double[]{0.3 * IN_PER_M, 0.4 * IN_PER_M, Math.toRadians(10)}, arr("LlV/stdDevs"), 1e-9);

        // and back: the alternate goes back to the MT2 name
        ll.result.botposeMt2 = pose3d(DistanceUnit.METER, 1.5, 2.2, 0, 45);
        KineticAdapters.limelight(ll, "LlV");
        assertEquals(1.5 * IN_PER_M, arr("Field/LlV MT2")[0], 1e-9);

        assertEquals("never getStatus, start, stop, or pipelineSwitch", 0,
                ll.statusCalls + ll.starts + ll.stops + ll.switches);
    }

    @Test
    public void limelightWithoutTagsOrStdDevsPublishesOnlyWhatItCanRead() {
        Limelight3A ll = limelight();
        ll.result.botposeTagCount = 0;
        ll.result.pipelineIndex = 1;
        KineticAdapters.limelight(ll, "LlW");
        assertNull(store().get("Field/LlW"));
        assertNull(store().get("Field/LlW MT2"));
        assertNull(store().get("LlW/stdDevs"));
        assertEquals(1, d("LlW/pipeline"), EPS);
        assertEquals(28, d("LlW/captureAgeMs"), EPS);

        // a short or missing std dev array is skipped; the poses still publish
        ll.result.botposeTagCount = 1;
        ll.result.stddevMt1 = new double[]{0.1, 0.2};
        KineticAdapters.limelight(ll, "LlW");
        assertNotNull(store().get("Field/LlW"));
        assertNotNull(store().get("Field/LlW MT2"));
        assertNull(store().get("LlW/stdDevs"));
        ll.result.stddevMt1 = null;
        KineticAdapters.limelight(ll, "LlW");
        assertNull(store().get("LlW/stdDevs"));

        // an all-zero alternate pose (MegaTag 2 without updateRobotOrientation) is not published
        Limelight3A zero = limelight();
        zero.result.botposeMt2 = pose3d(DistanceUnit.METER, 0, 0, 0, 0);
        KineticAdapters.limelight(zero, "LlZero");
        assertNotNull(store().get("Field/LlZero"));
        assertNull(store().get("Field/LlZero MT2"));

        // no result: valid and status only
        ll.result = null;
        KineticAdapters.limelight(ll, "LlNone");
        assertEquals(Boolean.FALSE, val("LlNone/valid"));
        assertNull(store().get("LlNone/pipeline"));
        assertNull(store().get("LlNone/captureAgeMs"));
    }

    // ------------------------------------------------------------------------------------------------ color blobs (A8)

    /** A blob class whose box has no {@code angle} field. */
    public static final class AngleFreeRect {
        public Point center = new Point(1, 2);
        public Size size = new Size(3, 4);
    }

    /** A blob class with {@code getBoxFit()} returning a box of an unknown shape. */
    public static final class OddBlob {
        public AngleFreeRect getBoxFit() {
            return new AngleFreeRect();
        }
    }

    /** A box center with no x and y fields. */
    public static final class LabelPoint {
        public String label = "center";
    }

    /** A box whose center is a {@link LabelPoint}. */
    public static final class LabelRect {
        public LabelPoint center = new LabelPoint();
        public Size size = new Size(3, 4);
        public double angle;
    }

    /** A blob class whose box center cannot be read. */
    public static final class LabelBlob {
        public LabelRect getBoxFit() {
            return new LabelRect();
        }
    }

    @Test
    public void colorBlobsPublishBoxesAndSkipMissingMethods() {
        List<Object> blobs = new ArrayList<Object>();
        blobs.add(ColorBlob.of(100, 80, 40, 20, 30));
        blobs.add(null);
        blobs.add(ColorBlob.withBox(null));
        blobs.add(ColorBlob.withBox(new RotatedRect(null, new Size(1, 1), 0)));
        blobs.add(new ColorBlobPartial());
        blobs.add(new OddBlob());
        blobs.add(ColorBlob.of(200, 150, 10, 12, -15));
        for (int i = 0; i < 3; i++) KineticAdapters.colorBlobs(blobs, "Blobs");

        assertEquals(Boolean.TRUE, val("Blobs/valid"));
        assertArrayEquals(new double[]{100, 200}, arr("Blobs/box/cx"), EPS);
        assertArrayEquals(new double[]{80, 150}, arr("Blobs/box/cy"), EPS);
        assertArrayEquals(new double[]{40, 10}, arr("Blobs/box/w"), EPS);
        assertArrayEquals(new double[]{20, 12}, arr("Blobs/box/h"), EPS);
        assertArrayEquals(new double[]{30, -15}, arr("Blobs/box/angle"), EPS);
        assertEquals("px", meta("Blobs/box/cx", "units"));
        assertEquals("deg", meta("Blobs/box/angle", "units"));
        assertEquals("Blobs/detections", meta("Blobs/box/cx", "group"));
        assertEquals("a class without getBoxFit() is logged once", 1, logsContaining("has no getBoxFit()"));
        assertEquals("a box without an angle field is logged once", 1,
                logsContaining("has no public center, size, and angle fields"));
        assertNull("the frame size is the team's call", store().get("Blobs/imageW"));

        // blobs, but none with a readable box: valid is false, so the last loop's boxes are not vouched for
        blobs.clear();
        blobs.add(ColorBlob.withBox(null));
        blobs.add(new ColorBlobPartial());
        blobs.add(new LabelBlob());
        blobs.add(new LabelBlob());
        KineticAdapters.colorBlobs(blobs, "Blobs");
        assertEquals(Boolean.FALSE, val("Blobs/valid"));
        assertEquals("a center class without x and y is logged once", 1, logsContaining("has no public x and y"));

        // nothing in view
        blobs.clear();
        KineticAdapters.colorBlobs(blobs, "Blobs");
        assertEquals(Boolean.FALSE, val("Blobs/valid"));
    }

    @Test
    public void colorBlobsCapAtSixteenAndIgnoreBadArguments() {
        List<ColorBlob> blobs = new ArrayList<ColorBlob>();
        for (int i = 0; i < 20; i++) blobs.add(ColorBlob.of(i, i, 5, 5, 0));
        KineticAdapters.colorBlobs(blobs, null);
        assertEquals(KineticVision.MAX_DETECTIONS, arr("ColorBlobs/box/cx").length);
        assertEquals(0, logsContaining("boxes in one loop"));

        KineticAdapters.colorBlobs(null, "BlobNull");
        KineticAdapters.colorBlobs(null, "BlobNull");
        assertEquals(1, logsContaining("the blob list is null"));
        KineticAdapters.colorBlobs(new StringBuilder("not a list"), "BlobJunk");
        KineticAdapters.colorBlobs(new StringBuilder("still not"), "BlobJunk");
        assertEquals(1, logsContaining("is not a List of blobs"));
        assertNull(store().get("BlobJunk/valid"));
        assertNull(store().get("BlobNull/valid"));
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    @Test
    public void visionAdaptersPublishNothingInCompetitionMode() {
        KineticCore core = KineticCore.get();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        try {
            List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
            l.add(new AprilTagClusterDetection(50, AprilTagClusterMetadata.of("Hive", 4, 10, 20), ftc(30, 0, 0, 0),
                    new AprilTagPoseRaw(1, 2, 3), pose3d(IN, 1, 2, 0, 0), System.nanoTime(), IN));
            KineticAdapters.aprilTags(l, "AtComp2");
            Limelight3A ll = limelight();
            KineticAdapters.limelight(ll, "LlComp");
            List<ColorBlob> blobs = new ArrayList<ColorBlob>();
            blobs.add(ColorBlob.of(1, 2, 3, 4, 5));
            KineticAdapters.colorBlobs(blobs, "BlobComp");

            String[] none = {"AtComp2/det/id", "AtComp2/cluster", "AtComp2/captureAgeMs", "LlComp/pipeline",
                    "LlComp/stdDevs", "LlComp/captureAgeMs", "Field/LlComp MT2", "BlobComp/valid", "BlobComp/box/cx"};
            for (String n : none) assertNull(n, store().get(n));
            assertEquals(0, ll.statusCalls + ll.starts + ll.stops + ll.switches);
        } finally {
            core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        }
    }
}
