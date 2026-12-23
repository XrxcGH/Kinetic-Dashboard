package com.kinetic.adapt;

import com.kinetic.adapt.fakes.Throwing;
import com.kinetic.adapt.fakes.dash.TelemetryPacket;
import com.kinetic.adapt.fakes.rr.MecanumDrive;
import com.kinetic.adapt.fakes.rr.PinpointLocalizer;
import com.kinetic.adapt.fakes.rr.Pose2d;
import com.kinetic.adapt.fakes.rr.PoseVelocity2d;
import com.kinetic.adapt.fakes.rr.TankDrive;
import com.kinetic.adapt.fakes.rr.Vector2d;
import com.kinetic.adapt.fakes.rr05.SampleMecanumDrive;
import com.kinetic.adapt.fakes.sdk.AngleUnit;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterDetection;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterDetectionMeta;
import com.kinetic.adapt.fakes.sdk.AprilTagClusterMetadata;
import com.kinetic.adapt.fakes.sdk.AprilTagDetection;
import com.kinetic.adapt.fakes.sdk.AprilTagMetadata;
import com.kinetic.adapt.fakes.sdk.AprilTagPoseFtc;
import com.kinetic.adapt.fakes.sdk.AprilTagProcessor;
import com.kinetic.adapt.fakes.sdk.AprilTagSingleDetection;
import com.kinetic.adapt.fakes.sdk.AprilTagSingleDetectionMeta;
import com.kinetic.adapt.fakes.sdk.MethodOnlyClusterMetadata;
import com.kinetic.adapt.fakes.sdk.OpaqueClusterMetadata;
import com.kinetic.adapt.fakes.sdk.Quaternion;
import com.kinetic.adapt.fakes.sdk.VectorF;
import com.kinetic.adapt.fakes.sdk.CRServoImpl;
import com.kinetic.adapt.fakes.sdk.DcMotorImplEx;
import com.kinetic.adapt.fakes.sdk.DistanceUnit;
import com.kinetic.adapt.fakes.sdk.GoBildaPinpointDriver;
import com.kinetic.adapt.fakes.sdk.LLResultTypes;
import com.kinetic.adapt.fakes.sdk.Limelight3A;
import com.kinetic.adapt.fakes.sdk.Pose3D;
import com.kinetic.adapt.fakes.sdk.Position;
import com.kinetic.adapt.fakes.sdk.ServoImpl;
import com.kinetic.adapt.fakes.sdk.SparkFunOTOS;
import com.kinetic.adapt.fakes.sdk.VisionPortal;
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
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * KineticAdapters against fakes that copy the real member names (FTC SDK 12.0.0, Pedro Pathing core 3.0.1, verified with
 * javap; Pedro 1.x/2.x, Road Runner 1.0 and 0.5, and FTC Dashboard 0.4.x from their published sources). The fakes live
 * in other packages with the same simple names, so these tests also prove the adapters match by member name, not by
 * package. Each test uses its own topic names; the store is the process-wide one the static API uses.
 */
public class KineticAdaptersTest {
    private static final double EPS = 1e-9;
    private static final double IN_PER_M = 39.37007874015748;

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

    // ------------------------------------------------------------------------------------------------ Pedro

    @Test
    public void pedro3PublishesPoseVelocityHeadingAndPathOnlyWhenThePathChanges() {
        com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
        f.path = new com.kinetic.adapt.fakes.pedro3.AtomicPath();
        KineticAdapters.pedro(f, "PedroA", "PedroAPath");

        assertArrayEquals(new double[]{72, 36, Math.PI / 2}, arr("Field/PedroA"), EPS);
        assertEquals("pose", topic("Field/PedroA").kind());
        assertEquals("pedro", meta("Field/PedroA", "frame"));
        assertEquals("the pose's group owns the heading, like KineticOdometry", "PedroA", meta("Field/PedroA", "group"));
        assertArrayEquals(new double[]{5, -3, 0.25}, arr("PedroA/Velocity"), EPS);
        assertEquals("chassisSpeeds", meta("PedroA/Velocity", "role"));
        assertEquals("field", meta("PedroA/Velocity", "relative"));
        assertEquals("PedroA", meta("PedroA/Velocity", "group"));
        assertEquals(90, d("PedroA/HeadingDeg"), EPS);
        assertEquals("heading", meta("PedroA/HeadingDeg", "role"));
        assertEquals("deg", meta("PedroA/HeadingDeg", "units"));

        double[] path = arr("Field/PedroAPath");
        assertEquals("path", topic("Field/PedroAPath").kind());
        assertEquals("pedro", meta("Field/PedroAPath", "frame"));
        assertEquals(PedroAdapter.PATH_SAMPLES * 2, path.length);
        assertEquals(10, path[0], EPS);
        assertEquals(20, path[1], EPS);
        assertEquals(110, path[path.length - 2], EPS);
        assertEquals(70, path[path.length - 1], EPS);

        // same path object: not sampled again; unchanged pose and velocity: values not replaced
        Object velBefore = val("PedroA/Velocity");
        Object headingBefore = val("PedroA/HeadingDeg");
        KineticAdapters.pedro(f, "PedroA", "PedroAPath");
        assertSame(path, val("Field/PedroAPath"));
        assertSame(velBefore, val("PedroA/Velocity"));
        assertSame(headingBefore, val("PedroA/HeadingDeg"));

        // a new path object (an anonymous, non-public class) is sampled and published
        f.path = new com.kinetic.adapt.fakes.pedro3.Path() {
            @Override
            public double heading(double t) {
                return 0;
            }

            @Override
            public com.kinetic.adapt.fakes.pedro3.Pose get(double t) {
                return new com.kinetic.adapt.fakes.pedro3.Pose(t, -t, 0);
            }
        };
        KineticAdapters.pedro(f, "PedroA", "PedroAPath");
        double[] p2 = arr("Field/PedroAPath");
        assertEquals(1, p2[p2.length - 2], EPS);
        assertEquals(-1, p2[p2.length - 1], EPS);

        // idle follower (no path): the last path stays drawn
        f.path = null;
        KineticAdapters.pedro(f, "PedroA", "PedroAPath");
        assertSame(p2, val("Field/PedroAPath"));

        assertEquals(0, f.updates + f.follows + f.setPoses);
    }

    @Test
    public void pedro3DefaultsToRobotAndPathNames() {
        com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
        f.pose = new com.kinetic.adapt.fakes.pedro3.Pose(1, 2, 3);
        f.path = new com.kinetic.adapt.fakes.pedro3.AtomicPath();
        KineticAdapters.pedro(f);
        assertArrayEquals(new double[]{1, 2, 3}, arr("Field/Robot"), EPS);
        assertNotNull(store().get("Field/Path"));
        assertNotNull(store().get("Robot/Velocity"));
    }

    @Test
    public void pedro2UsesGetAngularVelocityNotTheVectorDirection() {
        com.kinetic.adapt.fakes.pedro2.Follower f = new com.kinetic.adapt.fakes.pedro2.Follower();
        KineticAdapters.pedro(f, "PedroB", "PedroBPath");
        assertArrayEquals(new double[]{1, 2, 0.3}, arr("Field/PedroB"), EPS);
        assertArrayEquals(new double[]{3, 4, 0.7}, arr("PedroB/Velocity"), EPS);
        double[] path = arr("Field/PedroBPath");
        assertEquals(0, path[0], EPS);
        assertEquals(10, path[path.length - 2], EPS);
        assertEquals(20, path[path.length - 1], EPS);
        assertEquals(0, f.updates);
    }

    @Test
    public void pedro1PublishesPointPathsAndNoOmega() {
        com.kinetic.adapt.fakes.pedro1.Follower f = new com.kinetic.adapt.fakes.pedro1.Follower();
        KineticAdapters.pedro(f, "PedroC", "PedroCPath");
        assertArrayEquals(new double[]{7, 8, 0.9}, arr("Field/PedroC"), EPS);
        double[] v = arr("PedroC/Velocity");
        assertEquals(1.5, v[0], EPS);
        assertEquals(-1.5, v[1], EPS);
        assertTrue(Double.isNaN(v[2]));
        double[] path = arr("Field/PedroCPath");
        assertEquals(100, path[path.length - 2], EPS);
    }

    @Test
    public void pedroWithoutAPathNamePublishesNoPath() {
        com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
        f.path = new com.kinetic.adapt.fakes.pedro3.AtomicPath();
        KineticAdapters.pedro(f, "PedroD", null);
        assertNotNull(store().get("Field/PedroD"));
        assertNull(store().get("Field/null"));
    }

    // ------------------------------------------------------------------------------------------------ Road Runner

    @Test
    public void roadRunnerReadsPose2dFieldsInTheFtcFrame() {
        KineticAdapters.roadRunner(new Pose2d(10, -20, 0.5), null, "RrA");
        assertArrayEquals(new double[]{10, -20, 0.5}, arr("Field/RrA"), EPS);
        assertEquals("ftc", meta("Field/RrA", "frame"));
        assertEquals("RrA", meta("Field/RrA", "group"));
        assertEquals(Math.toDegrees(0.5), d("RrA/HeadingDeg"), EPS);
        assertNull(store().get("RrA/Velocity"));
    }

    @Test
    public void roadRunnerReadsADriveThroughItsLocalizerAndARobotRelativeVelocity() {
        MecanumDrive drive = new MecanumDrive();
        KineticAdapters.roadRunner(drive, new PoseVelocity2d(new Vector2d(3, 4), 0.2), "RrB");
        double[] p = arr("Field/RrB");
        assertEquals(-24, p[0], EPS);
        assertEquals(48, p[1], EPS);
        assertEquals(Math.PI, Math.abs(p[2]), 1e-9);
        assertArrayEquals(new double[]{3, 4, 0.2}, arr("RrB/Velocity"), EPS);
        assertEquals("robot", meta("RrB/Velocity", "relative"));
        assertEquals(0, drive.updates + drive.localizer.updates + drive.localizer.setPoses);
    }

    @Test
    public void roadRunnerReadsLocalizersOlderDrivesAndRoadRunner05() {
        PinpointLocalizer loc = new PinpointLocalizer();
        KineticAdapters.roadRunner(loc, null, "RrC");
        assertEquals(-24, arr("Field/RrC")[0], EPS);
        assertEquals(0, loc.updates);

        KineticAdapters.roadRunner(new TankDrive(), null, "RrD");
        assertArrayEquals(new double[]{1, 2, 0}, arr("Field/RrD"), EPS);

        SampleMecanumDrive old = new SampleMecanumDrive();
        KineticAdapters.roadRunner(old, null, "RrE");
        assertArrayEquals(new double[]{3, 4, 0.5}, arr("Field/RrE"), EPS);
        assertEquals(0, old.updates);

        KineticAdapters.roadRunner(new Pose2d(5, 6, 0));
        assertArrayEquals(new double[]{5, 6, 0}, arr("Field/Robot"), EPS);
    }

    // ------------------------------------------------------------------------------------------------ Pinpoint and OTOS

    @Test
    public void pinpointReadsInchesAndTheNormalizedHeadingWithoutUpdating() {
        GoBildaPinpointDriver pp = new GoBildaPinpointDriver();
        KineticAdapters.pinpoint(pp, "PpA");
        assertArrayEquals(new double[]{10, -20, -0.5}, arr("Field/PpA"), EPS);
        assertArrayEquals(new double[]{1, 2, 1.25}, arr("PpA/Velocity"), EPS);
        assertEquals("field", meta("PpA/Velocity", "relative"));
        assertEquals(Math.toDegrees(-0.5), d("PpA/HeadingDeg"), EPS);
        assertEquals("READY", val("PpA/Status"));
        assertEquals("the team-frame pose carries the group too", "PpA", meta("Field/PpA", "group"));
        assertEquals(0, pp.updates + pp.setPositions + pp.resets);

        Object before = val("PpA/HeadingDeg");
        KineticAdapters.pinpoint(pp, "PpA");
        assertSame("an unchanged value is not replaced", before, val("PpA/HeadingDeg"));
        pp.headingRad = 0.25;
        KineticAdapters.pinpoint(pp, "PpA");
        assertNotSame(before, val("PpA/HeadingDeg"));
        assertEquals(Math.toDegrees(0.25), d("PpA/HeadingDeg"), EPS);
    }

    @Test
    public void aTeamFramePoseKeepsItsGroupOtherMetaAndMetaInstanceAcrossLoops() {
        // A team-frame adapter pose goes through Kinetic.pose, which sends no group; Out adds it once.
        store().define("Field/PpKeep", Topic.DOUBLE_ARR, "pose", false,
                Collections.<String, Object>singletonMap("note", "kept"), null);
        GoBildaPinpointDriver pp = new GoBildaPinpointDriver();
        KineticAdapters.pinpoint(pp, "PpKeep");
        assertEquals("PpKeep", meta("Field/PpKeep", "group"));
        assertEquals("kept", meta("Field/PpKeep", "note"));
        assertNull("no role: the odometry pose is not a vision pose", meta("Field/PpKeep", "role"));
        Map<String, Object> m = topic("Field/PpKeep").meta();
        pp.headingRad = 0.75;
        KineticAdapters.pinpoint(pp, "PpKeep");
        assertEquals(0.75, arr("Field/PpKeep")[2], EPS);
        assertSame("an unchanged meta is not copied again", m, topic("Field/PpKeep").meta());

        // Removed (a test or a restart): the next loop sends the group again.
        store().remove("Field/PpKeep");
        KineticAdapters.pinpoint(pp, "PpKeep");
        assertEquals("PpKeep", meta("Field/PpKeep", "group"));

        // The OTOS goes through the same path.
        KineticAdapters.otos(new SparkFunOTOS(), "OtGroup");
        assertEquals("OtGroup", meta("Field/OtGroup", "group"));
    }

    @Test
    public void pinpointReadsTheOlderDriverInMillimeters() {
        com.kinetic.adapt.fakes.legacy.GoBildaPinpointDriver pp = new com.kinetic.adapt.fakes.legacy.GoBildaPinpointDriver();
        KineticAdapters.pinpoint(pp);
        assertArrayEquals(new double[]{10, 5, 0.25}, arr("Field/Pinpoint"), EPS);
        assertArrayEquals(new double[]{1, 0, -0.5}, arr("Pinpoint/Velocity"), EPS);
        assertEquals(0, pp.updates);
    }

    @Test
    public void otosUsesOneBurstAndTheSensorUnits() {
        SparkFunOTOS otos = new SparkFunOTOS();
        KineticAdapters.otos(otos, "OtA");
        assertArrayEquals(new double[]{IN_PER_M, -0.5 * IN_PER_M, Math.PI / 2}, arr("Field/OtA"), 1e-9);
        assertArrayEquals(new double[]{0.1 * IN_PER_M, 0.2 * IN_PER_M, Math.PI / 6}, arr("OtA/Velocity"), 1e-9);
        assertEquals(1, otos.bursts);
        assertEquals(0, otos.positionReads);
        KineticAdapters.otos(otos, "OtA");
        assertEquals(2, otos.bursts);
        assertEquals(0, otos.setPositions + otos.resets);
    }

    @Test
    public void otosFallsBackToGetPositionWithSdkDefaultUnits() {
        KineticAdapters.otos(new com.kinetic.adapt.fakes.legacy.SparkFunOTOS());
        assertArrayEquals(new double[]{10, 20, Math.PI}, arr("Field/OTOS"), 1e-9);
        assertArrayEquals(new double[]{1, 2, Math.PI / 2}, arr("OTOS/Velocity"), 1e-9);
    }

    // ------------------------------------------------------------------------------------------------ Limelight

    @Test
    public void limelightPublishesTargetTagsNearestTagLatencyAndRobotPose() {
        Limelight3A ll = new Limelight3A();
        ll.result.fiducials.add(new LLResultTypes.FiducialResult(12, pose3d(DistanceUnit.METER, 2, 0, 0, 10), 5.0));
        ll.result.fiducials.add(new LLResultTypes.FiducialResult(7, pose3d(DistanceUnit.METER, 1, 0.5, 0, -20), -3.0));
        ll.result.botposeTagCount = 2;
        ll.result.botpose = pose3d(DistanceUnit.METER, 0.5, -1.0, 0, 90);
        ll.result.botposeMt2 = pose3d(DistanceUnit.METER, 0.6, -1.0, 0, 90);
        KineticAdapters.limelight(ll, "LlA");

        assertEquals(Boolean.TRUE, val("LlA/valid"));
        assertEquals(4, d("LlA/tx"), EPS);
        assertEquals(-2, d("LlA/ty"), EPS);
        assertEquals(1.5, d("LlA/ta"), EPS);
        assertArrayEquals(new double[]{12, 7}, arr("LlA/tags"), EPS);
        assertEquals(2, d("LlA/tagCount"), EPS);
        assertEquals(7, d("LlA/tagId"), EPS);
        assertEquals(Math.sqrt(1.25) * IN_PER_M, d("LlA/rangeIn"), 1e-9);
        assertEquals(3, d("LlA/bearingDeg"), EPS);
        assertEquals(-20, d("LlA/yawDeg"), 1e-9);
        assertEquals(28, d("LlA/latencyMs"), EPS);
        assertEquals("OK", val("LlA/status"));

        assertEquals("tx", meta("LlA/tx", "role"));
        assertEquals("deg", meta("LlA/tx", "units"));
        assertEquals("LlA", meta("LlA/tx", "group"));
        assertEquals("targetRange", meta("LlA/rangeIn", "role"));
        assertEquals("visionValid", meta("LlA/valid", "role"));

        double[] pose = arr("Field/LlA");
        assertArrayEquals(new double[]{0.5 * IN_PER_M, -IN_PER_M, Math.PI / 2, 2}, pose, 1e-9);
        assertEquals("pose", topic("Field/LlA").kind());
        assertEquals("visionPose", meta("Field/LlA", "role"));
        assertEquals("ftc", meta("Field/LlA", "frame"));

        KineticAdapters.limelight(ll, "LlA", true);
        assertEquals(0.6 * IN_PER_M, arr("Field/LlA")[0], 1e-9);

        assertEquals("never getStatus, start, stop, or pipelineSwitch", 0,
                ll.statusCalls + ll.starts + ll.stops + ll.switches);
    }

    @Test
    public void limelightReportsNoResultStoppedDisconnectedAndStale() {
        Limelight3A ll = new Limelight3A();
        ll.result.staleness = 5000;
        KineticAdapters.limelight(ll, "LlB");
        assertEquals("STALE", val("LlB/status"));
        ll.connected = false;
        KineticAdapters.limelight(ll, "LlB");
        assertEquals("DISCONNECTED", val("LlB/status"));
        ll.running = false;
        KineticAdapters.limelight(ll, "LlB");
        assertEquals("STOPPED", val("LlB/status"));
        ll.running = true;
        ll.connected = true;
        ll.result = null;
        KineticAdapters.limelight(ll, "LlB");
        assertEquals(Boolean.FALSE, val("LlB/valid"));
        assertEquals("NO_RESULT", val("LlB/status"));
        assertNull("no robot pose without tags", store().get("Field/LlB"));
    }

    @Test
    public void framesPerSecondCountsDistinctStamps() {
        Out.Vision v = Out.vision("FpsA");
        long base = 5_000_000_000L;
        double fps = Double.NaN;
        for (int i = 0; i <= 61; i++) {
            long now = base + i * (1_000_000_000L / 60);
            fps = v.frame(i / 2, now); // 30 distinct stamps per second, polled at 60 Hz
            if (i < 60) assertTrue("no value before one second", Double.isNaN(fps));
        }
        assertEquals(30, fps, 1.5);
    }

    // ------------------------------------------------------------------------------------------------ AprilTags

    @Test
    public void aprilTagsPublishNearestTagIdsClustersAndRobotPose() {
        AprilTagProcessor p = new AprilTagProcessor();
        long stamp = System.nanoTime() - 40_000_000L;
        p.detections.add(new AprilTagSingleDetection(5, new AprilTagPoseFtc(0, 20, 0, 15, 0, 0, 20, 10, 3),
                pose3d(DistanceUnit.INCH, 12, -24, 0, 45), stamp, DistanceUnit.INCH));
        p.detections.add(new AprilTagClusterDetection(80, new AprilTagPoseFtc(0, 30, 0, 0, 0, 0, 30, -5, 0), stamp,
                DistanceUnit.INCH));
        p.detections.add(new AprilTagSingleDetection(9, null, null, stamp, DistanceUnit.INCH));
        KineticAdapters.aprilTags(p, "AtA");

        assertEquals(Boolean.TRUE, val("AtA/valid"));
        assertArrayEquals("clusters have no id", new double[]{5, 9}, arr("AtA/tags"), EPS);
        assertEquals(3, d("AtA/tagCount"), EPS);
        assertEquals(5, d("AtA/tagId"), EPS);
        assertEquals(20, d("AtA/rangeIn"), EPS);
        assertEquals(10, d("AtA/bearingDeg"), EPS);
        assertEquals(-10, d("AtA/tx"), EPS);
        assertEquals(3, d("AtA/ty"), EPS);
        assertEquals(15, d("AtA/yawDeg"), EPS);
        assertTrue(d("AtA/latencyMs") >= 40);
        assertEquals("OK", val("AtA/status"));
        assertArrayEquals(new double[]{12, -24, Math.PI / 4, 1}, arr("Field/AtA"), 1e-9);
        assertEquals("visionPose", meta("Field/AtA", "role"));
        assertEquals(0, p.freshCalls);
    }

    @Test
    public void aprilTagsReadListsRadiansMillimetersAndThePortal() {
        List<AprilTagDetection> list = new ArrayList<AprilTagDetection>();
        list.add(new AprilTagSingleDetection(3, new AprilTagPoseFtc(0, 0, 0, 0.2, 0, 0, 508, 0.1, 0), null, 0,
                DistanceUnit.MM));
        KineticAdapters.aprilTags(list, "AtB", true, new VisionPortal());
        assertEquals(20, d("AtB/rangeIn"), 1e-9);
        assertEquals(Math.toDegrees(0.1), d("AtB/bearingDeg"), 1e-9);
        assertEquals(Math.toDegrees(0.2), d("AtB/yawDeg"), 1e-9);
        assertEquals(29.5, d("AtB/fps"), 1e-6);
        assertEquals("STREAMING", val("AtB/status"));
    }

    @Test
    public void aprilTagsWithNothingInViewAndANearestCluster() {
        AprilTagProcessor p = new AprilTagProcessor();
        KineticAdapters.aprilTags(p, "AtC");
        assertEquals(Boolean.FALSE, val("AtC/valid"));
        assertEquals(0, arr("AtC/tags").length);
        assertEquals(0, d("AtC/tagCount"), EPS);
        assertEquals("NO_TAGS", val("AtC/status"));

        p.detections.add(new AprilTagClusterDetection(50, new AprilTagPoseFtc(0, 0, 0, 0, 0, 0, 12, 0, 0), 1,
                DistanceUnit.INCH));
        KineticAdapters.aprilTags(p, "AtC");
        assertTrue("a cluster has no id", Double.isNaN(d("AtC/tagId")));
        assertEquals(12, d("AtC/rangeIn"), EPS);
    }

    // AprilTags with SDK 12 metadata: A1 (no field pose), A2 (which pose), A3 (cluster tag count)

    private static final DistanceUnit IN = DistanceUnit.INCH;

    private static AprilTagPoseFtc ftcAt(double range) {
        return new AprilTagPoseFtc(0, range, 0, 0, 0, 0, range, 0, 0);
    }

    /** A tag the library places on the field (a wall tag turned 90 degrees). */
    private static AprilTagMetadata placed(int id) {
        return new AprilTagMetadata(id, "Tag " + id, 4, new VectorF(-72, 48, 6), IN,
                new Quaternion(0.7071f, 0, 0, 0.7071f, 0));
    }

    private static AprilTagSingleDetectionMeta single(int id, float margin, AprilTagMetadata meta, double range,
            double poseX) {
        return new AprilTagSingleDetectionMeta(id, margin, meta, ftcAt(range), pose3d(IN, poseX, 0, 0, 0),
                System.nanoTime(), IN);
    }

    @Test
    public void aprilTagsUseOnlyTagsWithAFieldPoseForTheRobotPose() {
        AprilTagProcessor p = new AprilTagProcessor();
        // the nearest tags have no field pose: the short constructor (zero, identity), null metadata, null fields
        p.detections.add(single(21, 90, new AprilTagMetadata(21, "Obelisk", 4, IN), 10, 1));
        p.detections.add(single(22, 90, null, 11, 2));
        p.detections.add(single(23, 90, new AprilTagMetadata(23, "Loose", 4, null, IN, null), 12, 3));
        p.detections.add(new AprilTagSingleDetectionMeta(20, 30, placed(20), ftcAt(40), pose3d(IN, -10, 30, 0, 90),
                System.nanoTime(), IN));
        KineticAdapters.aprilTags(p, "AtMeta");
        // the ftcPose leaves still come from the nearest tag
        assertEquals(21, d("AtMeta/tagId"), EPS);
        assertEquals(10, d("AtMeta/rangeIn"), EPS);
        assertEquals(4, d("AtMeta/tagCount"), EPS);
        assertArrayEquals(new double[]{21, 22, 23, 20}, arr("AtMeta/tags"), EPS);
        // the robot pose only from the placed tag, counted alone
        assertArrayEquals(new double[]{-10, 30, Math.PI / 2, 1}, arr("Field/AtMeta"), 1e-9);
        assertEquals(0, p.freshCalls);

        // only tags without a field pose: no robot pose at all
        List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
        l.add(single(21, 90, new AprilTagMetadata(21, "Obelisk", 4, IN), 10, 1));
        l.add(new AprilTagClusterDetectionMeta(100, new AprilTagClusterMetadata(new ArrayList<
                com.kinetic.adapt.fakes.sdk.AprilTagClusterMemberMetadata>(), "Loose", "L", new VectorF(0, 0, 0), IN,
                new Quaternion()), ftcAt(20), pose3d(IN, 5, 5, 0, 0), System.nanoTime(), IN));
        KineticAdapters.aprilTags(l, "AtObelisk");
        assertEquals(21, d("AtObelisk/tagId"), EPS);
        assertNull(store().get("Field/AtObelisk"));
    }

    @Test
    public void fieldPoseRuleForMetadata() {
        assertFalse(AprilTagAdapter.hasFieldPose(null));
        assertFalse(AprilTagAdapter.hasFieldPose(new AprilTagMetadata(5, "a", 4, IN)));
        assertFalse(AprilTagAdapter.hasFieldPose(new AprilTagMetadata(5, "a", 4, new VectorF(0, 0, 0), IN,
                new Quaternion(-1, 0, 0, 0, 0))));
        assertFalse("an all-zero quaternion is unset", AprilTagAdapter.hasFieldPose(new AprilTagMetadata(5, "a", 4,
                new VectorF(0, 0, 0), IN, new Quaternion(0, 0, 0, 0, 0))));
        assertTrue("a turned tag at the origin is placed", AprilTagAdapter.hasFieldPose(new AprilTagMetadata(5, "a", 4,
                new VectorF(0, 0, 0), IN, new Quaternion(0.7071f, 0, 0, 0.7071f, 0))));
        assertTrue(AprilTagAdapter.hasFieldPose(new AprilTagMetadata(5, "a", 4, new VectorF(0, 0, 0.5f), IN, null)));
        assertTrue(AprilTagAdapter.hasFieldPose(placed(5)));
        assertTrue("metadata of an unknown shape is not dropped", AprilTagAdapter.hasFieldPose("not metadata"));
        assertTrue(AprilTagAdapter.hasFieldPose(AprilTagClusterMetadata.of("Hive", 3, 10, 20)));
    }

    @Test
    public void aprilTagsRankClustersByTagsFoundThenRangeThenMargin() {
        List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
        l.add(single(5, 90, placed(5), 5, 1));
        l.add(new AprilTagClusterDetectionMeta(50, AprilTagClusterMetadata.of("Hive", 4, 10, 20), ftcAt(60),
                pose3d(IN, 2, 0, 0, 0), System.nanoTime(), IN)); // 2 of 4 found
        l.add(new AprilTagClusterDetectionMeta(100, AprilTagClusterMetadata.of("Wall", 4, 30, 40), ftcAt(80),
                pose3d(IN, 3, 0, 0, 0), System.nanoTime(), IN)); // 4 of 4 found
        KineticAdapters.aprilTags(l, "AtRank");
        assertArrayEquals("the cluster with the most tags found; 1 + 2 + 4 tags behind usable poses",
                new double[]{3, 0, 0, 7}, arr("Field/AtRank"), 1e-9);
        assertEquals(7, d("AtRank/tagCount"), EPS);
        assertArrayEquals("clusters have no id", new double[]{5}, arr("AtRank/tags"), EPS);
        assertEquals("the nearest detection's leaves", 5, d("AtRank/tagId"), EPS);

        // single tags only: the smallest range, then the larger decision margin
        l.clear();
        l.add(single(1, 80, placed(1), 30, 1));
        l.add(single(2, 10, placed(2), 20, 2));
        l.add(single(3, 60, placed(3), 20, 3));
        l.add(single(4, 99, placed(4), 20.5, 4));
        KineticAdapters.aprilTags(l, "AtRank2");
        assertArrayEquals(new double[]{3, 0, 0, 4}, arr("Field/AtRank2"), 1e-9);

        // the order itself
        double nan = Double.NaN;
        assertTrue("a cluster beats a single tag", AprilTagAdapter.betterPose(true, 1, 99, nan, false, 1, 1, 100));
        assertFalse(AprilTagAdapter.betterPose(false, 1, 1, 100, true, 1, 99, nan));
        assertTrue("more tags found", AprilTagAdapter.betterPose(true, 3, 50, nan, true, 2, 10, nan));
        assertTrue("a tie on tags found: the closer", AprilTagAdapter.betterPose(true, 2, 10, nan, true, 2, 50, nan));
        assertTrue("a missing range is farthest", AprilTagAdapter.betterPose(false, 1, 10, 5, false, 1, nan, 99));
        assertTrue("same range: larger margin", AprilTagAdapter.betterPose(false, 1, 10, 50, false, 1, 10, 20));
        assertTrue(AprilTagAdapter.betterPose(false, 1, 10, 1, false, 1, 10, nan));
        assertFalse("a full tie keeps the earlier", AprilTagAdapter.betterPose(false, 1, 10, 20, false, 1, 10, 20));
        assertFalse(AprilTagAdapter.betterPose(true, 2, 10, nan, true, 2, 10, nan));
    }

    @Test
    public void aprilTagClustersCountTheirMembersFound() {
        AprilTagClusterMetadata three = AprilTagClusterMetadata.of("Three", 3, 10, 20);
        MethodOnlyClusterMetadata four = new MethodOnlyClusterMetadata(4);
        List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
        l.add(new AprilTagClusterDetectionMeta(100, three, ftcAt(30), pose3d(IN, 1, 0, 0, 0), System.nanoTime(), IN));
        l.add(new AprilTagClusterDetectionMeta(40, AprilTagClusterMetadata.of("Five", 5, 30, 40), ftcAt(40),
                pose3d(IN, 2, 0, 0, 0), System.nanoTime(), IN)); // 2 of 5
        l.add(new AprilTagClusterDetectionMeta(75, four, ftcAt(50), null, System.nanoTime(), IN)); // 3 of 4, no pose
        l.add(new AprilTagSingleDetectionMeta(9, 50, placed(9), ftcAt(60), null, System.nanoTime(), IN));
        KineticAdapters.aprilTags(l, "AtCount");
        assertEquals(3 + 2 + 3 + 1, d("AtCount/tagCount"), EPS);
        assertArrayEquals(new double[]{1, 0, 0, 5}, arr("Field/AtCount"), 1e-9);
        assertEquals("the package-private list is read, the protected method is not called", 0, three.memberIdCalls);
        assertEquals("without the list, the protected getter is read", 1, four.memberIdCalls);

        // a member list Kinetic cannot read: the cluster counts as 1 tag, logged once
        l.clear();
        l.add(new AprilTagClusterDetectionMeta(100, new OpaqueClusterMetadata(), ftcAt(30), pose3d(IN, 7, 0, 0, 0),
                System.nanoTime(), IN));
        for (int i = 0; i < 3; i++) KineticAdapters.aprilTags(l, "AtOpaque");
        assertEquals(1, d("AtOpaque/tagCount"), EPS);
        assertArrayEquals(new double[]{7, 0, 0, 1}, arr("Field/AtOpaque"), 1e-9);
        assertEquals(1, logsContaining("has no readable member list"));

        assertEquals(1, AprilTagAdapter.clusterTagsFound(-1, 100));
        assertEquals(1, AprilTagAdapter.clusterTagsFound(0, 50));
        assertEquals(4, AprilTagAdapter.clusterTagsFound(4, Double.NaN));
        assertEquals(1, AprilTagAdapter.clusterTagsFound(4, 0));
        assertEquals(4, AprilTagAdapter.clusterTagsFound(4, 150));
        assertEquals(2, AprilTagAdapter.clusterTagsFound(5, 40));
        assertEquals(3, AprilTagAdapter.clusterTagsFound(3, 100));
        assertEquals(-1, AprilTagAdapter.clusterMembers(null));
        assertEquals(3, AprilTagAdapter.clusterMembers(three));
    }

    @Test
    public void aprilTagsWithMetadataPublishNothingInCompetitionMode() {
        KineticCore core = KineticCore.get();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        try {
            List<AprilTagDetection> l = new ArrayList<AprilTagDetection>();
            l.add(single(20, 50, placed(20), 30, 1));
            KineticAdapters.aprilTags(l, "AtComp");
            assertNull(store().get("AtComp/valid"));
            assertNull(store().get("Field/AtComp"));
        } finally {
            core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        }
    }

    // ------------------------------------------------------------------------------------------------ FTC Dashboard

    @Test
    public void ftcDashboardPacketMirrorsValuesAndLogsChangedLines() {
        TelemetryPacket pk = new TelemetryPacket();
        pk.put("x", 1.5);
        pk.put("ok", true);
        pk.put("mode", "AUTO");
        pk.put("nan", Double.NaN);
        pk.put("big", 1e10);
        pk.put("neg", -3);
        pk.put("none", null);
        pk.addLine("hello");
        KineticAdapters.ftcDashboardPacket(pk, "Dash");

        assertEquals(1.5, d("Dash/x"), EPS);
        assertEquals(Boolean.TRUE, val("Dash/ok"));
        assertEquals("AUTO", val("Dash/mode"));
        assertTrue(Double.isNaN(d("Dash/nan")));
        assertEquals(1e10, d("Dash/big"), EPS);
        assertEquals(-3, d("Dash/neg"), EPS);
        assertEquals("null", val("Dash/none"));
        assertEquals(1, logsContaining("hello"));

        KineticAdapters.ftcDashboardPacket(pk, "Dash/");
        assertEquals("unchanged lines are not logged again", 1, logsContaining("hello"));
        pk.addLine("world");
        KineticAdapters.ftcDashboardPacket(pk, "Dash");
        assertEquals(1, logsContaining("hello"));
        assertEquals(1, logsContaining("world"));

        pk.fieldOverlay().strokeLine(0, 0, 1, 1);
        KineticAdapters.ftcDashboardPacket(pk, "Dash");
        KineticAdapters.ftcDashboardPacket(pk, "Dash");
        assertEquals(1, logsContaining("field overlay is not converted"));

        TelemetryPacket top = new TelemetryPacket();
        top.put("PacketTopLevel", 2);
        KineticAdapters.ftcDashboardPacket(top);
        assertEquals(2, d("PacketTopLevel"), EPS);
    }

    @Test
    public void parseNumberAcceptsJavaNumbersOnly() {
        assertEquals(0.001, DashboardAdapter.parseNumber("1e-3"), EPS);
        assertEquals(-2.5, DashboardAdapter.parseNumber("-2.5"), EPS);
        assertEquals(Double.POSITIVE_INFINITY, DashboardAdapter.parseNumber("Infinity"), 0);
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("abc")));
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("-")));
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("1-2")));
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("1.2.3")));
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("")));
        assertTrue(Double.isNaN(DashboardAdapter.parseNumber("0x10")));
    }

    // ------------------------------------------------------------------------------------------------ motors

    @Test
    public void motorPublishesPowerPositionVelocityAndOptionalCurrent() {
        DcMotorImplEx m = new DcMotorImplEx();
        KineticAdapters.motor("MotA", m, false);
        assertEquals(0.75, d("MotA/power"), EPS);
        assertEquals(4321, d("MotA/position"), EPS);
        assertEquals("getVelocity() and not getVelocity(AngleUnit)", 1500, d("MotA/velocity"), EPS);
        assertNull(store().get("MotA/current"));
        assertEquals(0, m.currentReads);
        assertEquals("output", meta("MotA/power", "role"));
        assertEquals("power", meta("MotA/power", "units"));
        assertEquals("MotA", meta("MotA/power", "group"));
        assertEquals("ticks", meta("MotA/position", "units"));

        KineticAdapters.motor("MotA", m, true);
        assertEquals(2.5, d("MotA/current"), EPS);
        assertEquals("A", meta("MotA/current", "units"));
        assertEquals(1, m.currentReads);
        assertEquals(0, m.setPowers);
    }

    @Test
    public void servosAndContinuousServos() {
        KineticAdapters.motor("SrvA", new ServoImpl());
        assertEquals(0.25, d("SrvA/position"), EPS);
        assertEquals("0..1", meta("SrvA/position", "units"));
        assertNull(store().get("SrvA/power"));

        KineticAdapters.motor("CrA", new CRServoImpl());
        assertEquals(-0.5, d("CrA/power"), EPS);
        assertNull(store().get("CrA/position"));
    }

    // ------------------------------------------------------------------------------------------------ robustness

    @Test
    public void nullArgumentsReturnQuietlyAndLogOnceEach() {
        for (int i = 0; i < 3; i++) {
            KineticAdapters.pedro(null);
            KineticAdapters.roadRunner(null);
            KineticAdapters.pinpoint(null);
            KineticAdapters.otos(null);
            KineticAdapters.limelight(null, "NullLL");
            KineticAdapters.aprilTags(null, "NullAT");
            KineticAdapters.ftcDashboardPacket(null);
            KineticAdapters.motor("NullM", null);
            KineticAdapters.motor(null, new DcMotorImplEx());
        }
        assertEquals(8, logsContaining(" null"));
        assertNull(store().get("NullLL/valid"));
        assertNull(store().get("NullAT/valid"));
    }

    @Test
    public void unexpectedObjectsPublishNothingAndLogOncePerClass() {
        Object junk = new StringBuilder("not a robot part");
        for (int i = 0; i < 3; i++) {
            KineticAdapters.pedro(junk, "JunkP", "JunkPath");
            KineticAdapters.roadRunner(junk, junk, "JunkR");
            KineticAdapters.pinpoint(junk, "JunkPp");
            KineticAdapters.otos(junk, "JunkO");
            KineticAdapters.limelight(junk, "JunkLL");
            KineticAdapters.aprilTags(junk, "JunkAT");
            KineticAdapters.ftcDashboardPacket(junk, "JunkD");
            KineticAdapters.motor("JunkM", junk, true);
        }
        assertEquals(1, logsContaining("has no pose() or getPose()"));
        assertEquals(1, logsContaining("is not a Pose2d"));
        assertEquals(1, logsContaining("has no getPosX"));
        assertEquals(1, logsContaining("has no getPosVelAcc"));
        assertEquals(1, logsContaining("has no getLatestResult"));
        assertEquals(1, logsContaining("has no getDetections"));
        assertEquals(1, logsContaining("has no data map"));
        assertEquals(1, logsContaining("Kinetic.motor: java.lang.StringBuilder has no"));
        for (String n : new String[]{"Field/JunkP", "Field/JunkR", "Field/JunkPp", "Field/JunkO", "JunkLL/valid",
                "JunkAT/valid", "JunkM/power", "JunkP/Velocity"}) {
            assertNull(n, store().get(n));
        }
    }

    @Test
    public void aThrowingGetterIsLoggedOnceAndNeverThrows() {
        Throwing t = new Throwing();
        KineticAdapters.pedro(t, "ThrowA", null);
        KineticAdapters.pedro(t, "ThrowA", null);
        KineticAdapters.pedro(t, "ThrowA", null);
        assertEquals(3, t.calls);
        assertEquals(1, logsContaining("localizer not ready"));
        assertNull(store().get("Field/ThrowA"));
    }

    @Test
    public void aNullPoseFromTheFollowerPublishesNothing() {
        com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
        f.pose = null;
        f.velocity = null;
        KineticAdapters.pedro(f, "NullPose", "NullPosePath");
        assertNull(store().get("Field/NullPose"));
        assertNull(store().get("NullPose/Velocity"));
    }

    @Test
    public void competitionModeIsOffByDefault() {
        assertFalse(Reflect.off());
        com.kinetic.core.KineticCore core = com.kinetic.core.KineticCore.get();
        core.setCompetitionVote(com.kinetic.core.KineticCore.VOTE_CODE, true);
        try {
            assertTrue(Reflect.off());
            com.kinetic.adapt.fakes.pedro3.Follower f = new com.kinetic.adapt.fakes.pedro3.Follower();
            KineticAdapters.pedro(f, "CompOff", "CompOffPath");
            assertNull(store().get("Field/CompOff"));
        } finally {
            core.setCompetitionVote(com.kinetic.core.KineticCore.VOTE_CODE, false);
        }
        assertFalse(Reflect.off());
    }

    @Test
    public void enumArgumentsAreFoundThroughTheParameterType() {
        Reflect.Call c = Reflect.enumMethod(GoBildaPinpointDriver.class, "getHeading", "RADIANS", "AngleUnit");
        assertNotNull(c);
        assertSame(AngleUnit.RADIANS, c.args[0]);
        Reflect.Call u = Reflect.enumMethod(GoBildaPinpointDriver.class, "getHeadingVelocity", "RADIANS", null);
        assertNotNull(u);
        assertEquals("UnnormalizedAngleUnit", u.method.getParameterTypes()[0].getSimpleName());
        assertNull(Reflect.enumMethod(GoBildaPinpointDriver.class, "getPosX", "PARSEC", null));
    }
}
