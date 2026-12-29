package com.kinetic;

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticFrames;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.net.URISyntaxException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * KineticPoseEstimator: the nine vision fixtures replayed as their
 * README says (every frame with an intent gets that decision, all 14 across the set), the fused error on drift, Pedro
 * odometry with FTC vision, the distance factor at 60 in, the gain, SHADOW vs APPLY, JUMP recovery, DISABLED, tunables
 * only after tunable(true), non-finite inputs, and an unchanged loop that allocates nothing.
 */
public class KineticPoseEstimatorTest {
    static final String[] FIXTURES = {"truth", "drift", "latency", "bump", "spin", "out-of-order", "out-of-field",
            "pedro-ftc", "gates"};
    static final String[] REASONS = {"ACCEPTED", "NO_TAGS", "STALE", "TOO_OLD_FOR_BUFFER", "OUT_OF_ORDER", "JUMP",
            "SPINNING", "MOVING", "LOW_AREA", "TAG_NOT_ALLOWED", "HIGH_STDDEV", "OUT_OF_FIELD", "RATE_LIMIT",
            "DISABLED"};

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Before
    public void setUp() {
        KineticAuto.setFiles(new AutoFiles(new File(tmp.getRoot(), "robot"), null)); // no project file
        KineticTestSupport.reset();
        Kinetic.competitionMode(false);
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticAuto.setFiles(null);
        KineticTestSupport.reset();
    }

    /** Feeds a camera that sees the robot's true pose (pedro, field size s) and returns how far the fused pose moved. */
    private static double errorOfAPerfectCamera(KineticPoseEstimator est, double s) {
        est.frame("pedro").visionFrame("ftc");
        est.reset(60, 12, Math.PI / 2);
        est.addOdometry(60, 12, Math.PI / 2, 1000000000L);
        est.addOdometry(60, 12, Math.PI / 2, 1020000000L);
        double[] v = KineticFrames.fromPedro("ftc", s, 60, 12);
        assertEquals(KineticPoseEstimator.ACCEPTED,
                est.addVision(v[0], v[1], Math.PI, 1020000000L, 2, 40, 1, 0, 0, 0)); // std devs 0: vision is exact
        return Math.hypot(est.x() - 60, est.y() - 12);
    }

    @Test
    public void framesAreConvertedWithTheProjectsFieldSize() throws IOException {
        AutoFiles files = new AutoFiles(new File(tmp.getRoot(), "robot"), null);
        assertEquals("no project file: 144, as before", 0,
                errorOfAPerfectCamera(new KineticPoseEstimator("Size"), 144), 1e-9);
        files.write(AutoFiles.PROJECT_FILE, "{\"version\": 1, \"frame\": \"pedro\", \"fieldSizeIn\": 141.348}"
                .getBytes(Charset.forName("UTF-8")));
        KineticPoseEstimator est = new KineticPoseEstimator("Size");
        assertEquals("the project's", 0, errorOfAPerfectCamera(est, 141.348), 1e-9);
        est.send();
        assertEquals(141.348, (Double) value("Size/fieldSizeIn"), 0);
        for (int i = 0; i < 50; i++) est.send();
        assertEquals("an unchanged size is sent once: every put would store a sample", 1,
                KineticTestSupport.topic("Size/fieldSizeIn").writeCount());
        // the project's size turns no gate on: a pose far outside the field is not OUT_OF_FIELD
        est.maxJumpIn(0, 3).addOdometry(60, 12, Math.PI / 2, 1100000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(200, 200, Math.PI, 1100000000L, 2, 40, 1));
        // your own size wins, then fieldBounds, then the project's
        assertEquals(0, errorOfAPerfectCamera(new KineticPoseEstimator("Size").fieldBounds(72, 72, 6), 144), 1e-9);
        assertEquals(0, errorOfAPerfectCamera(
                new KineticPoseEstimator("Size").fieldBounds(72, 72, 6).fieldSizeIn(140), 140), 1e-9);
    }

    // ------------------------------------------------------------------------------------------------ fixtures

    /** robot/test/fixtures/vision, found from the compiled classes (robot/test/out) or the working directory. */
    static File fixtureDir() {
        String prop = System.getProperty("kinetic.visionFixtures");
        if (prop != null) return new File(prop);
        try {
            File out = new File(KineticPoseEstimatorTest.class.getProtectionDomain().getCodeSource().getLocation()
                    .toURI());
            File f = new File(out.getParentFile(), "fixtures/vision");
            if (f.isDirectory()) return f;
        } catch (URISyntaxException | RuntimeException ignored) {
            // fall through
        }
        String[] tries = {"robot/test/fixtures/vision", "test/fixtures/vision", "fixtures/vision"};
        for (String t : tries) {
            File f = new File(t);
            if (f.isDirectory()) return f;
        }
        throw new IllegalStateException("robot/test/fixtures/vision not found");
    }

    static Map<String, Object> load(String name) throws IOException {
        byte[] bytes = Files.readAllBytes(new File(fixtureDir(), name + ".json").toPath());
        return Json.parseObject(new String(bytes, Charset.forName("UTF-8")));
    }

    /** The result of one replay: a decision per vision frame and the fused pose after each loop. */
    static final class Replay {
        final int[] decisions;
        final double[][] fused;
        final KineticPoseEstimator est;

        Replay(int frames, int loops, KineticPoseEstimator est) {
            decisions = new int[frames];
            fused = new double[loops][];
            this.est = est;
        }
    }

    /** Configures the estimator from the file (README "Replay"). */
    @SuppressWarnings("unchecked")
    static KineticPoseEstimator configure(KineticPoseEstimator est, Map<String, Object> f, String visionFrameOverride) {
        Map<String, Object> g = (Map<String, Object>) f.get("gates");
        Map<String, Object> w = (Map<String, Object>) f.get("weights");
        est.frame((String) f.get("frame"));
        est.visionFrame(visionFrameOverride != null ? visionFrameOverride : (String) f.get("visionFrame"));
        est.bufferSeconds(dbl(g, "bufferSeconds"));
        est.maxAgeMs(dbl(g, "maxAgeMs"));
        est.maxRangeIn(dbl(g, "maxRangeIn"));
        est.maxJumpIn(dbl(g, "maxJumpIn"), (int) lng(g, "recoverFrames"));
        est.maxSpinDegPerSec(dbl(g, "maxSpinDegPerSec"));
        est.maxSpeedInPerSec(dbl(g, "maxSpeedInPerSec"));
        est.minArea(dbl(g, "minArea"));
        est.allowedTags(g.get("allowedTags") == null ? null : ints(g.get("allowedTags")));
        if (g.get("fieldBounds") != null) {
            double[] b = nums(g.get("fieldBounds"));
            est.fieldBounds(b[0], b[1], b[2]);
        }
        est.minIntervalMs(dbl(g, "minIntervalMs"));
        double[] o = nums(w.get("odometryStdDevs"));
        double[] v = nums(w.get("visionStdDevs"));
        est.odometryStdDevs(o[0], o[1], o[2]);
        est.visionStdDevs(v[0], v[1], v[2]);
        est.multiTagScale(dbl(w, "multiTagScale"));
        est.distanceScaleIn2(dbl(w, "distanceScaleIn2"));
        return est;
    }

    static Replay replay(Map<String, Object> f, int mode, String visionFrameOverride) {
        return replay(f, mode, visionFrameOverride, false);
    }

    /** Replays a fixture (README "Replay"); teamApplies = the team calls setPose(fused) when corrected (APPLY). */
    static Replay replay(Map<String, Object> f, int mode, String visionFrameOverride, boolean teamApplies) {
        KineticPoseEstimator est = configure(new KineticPoseEstimator("Fused"), f, visionFrameOverride).mode(mode);
        double[] start = nums(f.get("start"));
        est.reset(start[0], start[1], start[2]);
        double[][] odo = rows(f, "odometry");
        List<Map<String, Object>> frames = vision(f);
        Replay r = new Replay(frames.size(), odo.length, est);
        double[] applied = {0, 0, 0}; // what the team applied to its localizer
        int next = 0;
        for (int i = 0; i < odo.length; i++) {
            long t = (long) odo[i][0];
            double[] at = localizer(odo[i], applied);
            est.addOdometry(at[0], at[1], at[2], t);
            while (next < frames.size() && lng(frames.get(next), "t") == t) {
                Map<String, Object> v = frames.get(next);
                est.enabled(Boolean.TRUE.equals(v.get("enabled")));
                int[] tags = ints(v.get("tags"));
                est.visionTags(tags, (int) lng(v, "tagCount"));
                long c = lng(v, "capture");
                int tc = (int) lng(v, "tagCount");
                if (v.get("std") == null) {
                    r.decisions[next] = est.addVision(dbl(v, "x"), dbl(v, "y"), dbl(v, "heading"), c, tc,
                            dbl(v, "rangeIn"), dbl(v, "area"));
                } else {
                    double[] s = nums(v.get("std"));
                    r.decisions[next] = est.addVision(dbl(v, "x"), dbl(v, "y"), dbl(v, "heading"), c, tc,
                            dbl(v, "rangeIn"), dbl(v, "area"), s[0], s[1], s[2]);
                }
                next++;
            }
            if (teamApplies && est.correctedThisLoop()) {
                applied = setPose(odo[i], est);
            }
            r.fused[i] = new double[]{est.x(), est.y(), est.heading()};
        }
        assertEquals("every frame replayed", frames.size(), next);
        return r;
    }

    /**
     * A row [t, x, y, heading] as the localizer gives it after the team's setPose: turned by applied[2], then moved by
     * applied[0] and [1], because a localizer drives where its own heading points.
     */
    static double[] localizer(double[] row, double[] applied) {
        double c = Math.cos(applied[2]), s = Math.sin(applied[2]);
        return new double[]{row[1] * c - row[2] * s + applied[0], row[1] * s + row[2] * c + applied[1],
                KineticPoseEstimator.wrap(row[3] + applied[2])};
    }

    /** follower.setPose(new Pose(est.x(), est.y(), est.heading())): the localizer jumps to the fused pose. */
    static double[] setPose(double[] row, KineticPoseEstimator est) {
        double[] turned = localizer(row, new double[]{0, 0, KineticPoseEstimator.wrap(est.heading() - row[3])});
        return new double[]{est.x() - turned[0], est.y() - turned[1], KineticPoseEstimator.wrap(est.heading() - row[3])};
    }

    @Test
    public void everyIntentGetsItsDecisionAcrossAllNineFixtures() throws IOException {
        Set<String> seen = new LinkedHashSet<String>();
        List<String> problems = new ArrayList<String>();
        for (String name : FIXTURES) {
            Map<String, Object> f = load(name);
            List<Map<String, Object>> frames = vision(f);
            for (int mode = KineticPoseEstimator.SHADOW; mode <= KineticPoseEstimator.APPLY; mode++) {
                Replay r = replay(f, mode, null);
                for (int i = 0; i < frames.size(); i++) {
                    Object intent = frames.get(i).get("intent");
                    if (intent == null) continue;
                    String got = REASONS[r.decisions[i]];
                    if (!intent.equals(got)) {
                        problems.add(name + " frame " + i + " (mode " + mode + "): want " + intent + ", got " + got);
                    }
                    seen.add(got);
                }
            }
        }
        if (!problems.isEmpty()) {
            StringBuilder sb = new StringBuilder(problems.size() + " decisions differ from their intent:");
            for (int i = 0; i < Math.min(40, problems.size()); i++) sb.append("\n  ").append(problems.get(i));
            fail(sb.toString());
        }
        assertEquals("all 14 decisions fire on their fixtures", REASONS.length, seen.size());
    }

    @Test
    public void countsAndLastDecisionFollowTheReplay() throws IOException {
        Map<String, Object> f = load("gates");
        Replay r = replay(f, KineticPoseEstimator.SHADOW, null);
        long[] want = new long[REASONS.length];
        for (int d : r.decisions) want[d]++;
        for (int i = 0; i < want.length; i++) assertEquals(REASONS[i], want[i], r.est.count(i));
        assertEquals(r.decisions[r.decisions.length - 1], r.est.lastDecision());
        assertEquals(0, r.est.count(-1));
        assertEquals(0, r.est.count(14));
    }

    @Test
    public void shadowAndApplyGiveTheSameFusedPoseOnEveryReplay() throws IOException {
        for (String name : FIXTURES) {
            Map<String, Object> f = load(name);
            Replay s = replay(f, KineticPoseEstimator.SHADOW, null);
            Replay a = replay(f, KineticPoseEstimator.APPLY, null);
            assertArrayEquals(name, s.decisions, a.decisions);
            for (int i = 0; i < s.fused.length; i++) assertArrayEquals(name + " loop " + i, s.fused[i], a.fused[i], 0);
        }
    }

    @Test
    public void fusedErrorOnDriftStaysUnderOdometryOnly() throws IOException {
        for (String name : new String[]{"drift", "bump", "spin", "latency", "pedro-ftc"}) {
            Map<String, Object> f = load(name);
            Replay r = replay(f, KineticPoseEstimator.SHADOW, null);
            double[] e = errors(rows(f, "truth"), r.fused);
            @SuppressWarnings("unchecked")
            Map<String, Object> stats = (Map<String, Object>) f.get("stats");
            assertTrue(name + " fused RMS " + e[0] + " vs odometry " + dbl(stats, "odometryRmsErrorIn"),
                    e[0] < dbl(stats, "odometryRmsErrorIn"));
            assertTrue(name + " fused final " + e[2] + " vs odometry " + dbl(stats, "odometryFinalErrorIn"),
                    e[2] < dbl(stats, "odometryFinalErrorIn"));
            if ("drift".equals(name)) {
                assertTrue("drift fused max " + e[1], e[1] < dbl(stats, "odometryMaxErrorIn"));
                assertTrue("drift fused RMS well under odometry: " + e[0], e[0] < 0.5 * dbl(stats, "odometryRmsErrorIn"));
                assertTrue("drift fused heading fixed: " + e[3], e[3] < dbl(stats, "odometryFinalHeadingErrorRad"));
            }
        }
    }

    @Test
    public void pedroOdometryWithFtcVisionPassesOnlyWithTheConversion() throws IOException {
        Map<String, Object> f = load("pedro-ftc");
        List<Map<String, Object>> frames = vision(f);
        Replay converted = replay(f, KineticPoseEstimator.SHADOW, null);
        Replay raw = replay(f, KineticPoseEstimator.SHADOW, "pedro");
        int checked = 0;
        for (int i = 0; i < frames.size(); i++) {
            if (!"ACCEPTED".equals(frames.get(i).get("intent"))) continue;
            assertEquals("converted frame " + i, KineticPoseEstimator.ACCEPTED, converted.decisions[i]);
            assertEquals("unconverted frame " + i, KineticPoseEstimator.OUT_OF_FIELD, raw.decisions[i]);
            checked++;
        }
        assertTrue(checked > 80);
        // the output carries the estimator's frame
        converted.est.send();
        assertEquals("pedro", meta("Field/Fused", "frame"));
        assertEquals(KineticRoles.FUSED_POSE, meta("Field/Fused", "role"));
        assertEquals("Fused", meta("Field/Fused", "group"));
    }

    @Test
    public void teamThatAppliesEveryCorrectionIsNotCorrectedTwice() throws IOException {
        for (String name : FIXTURES) {
            Map<String, Object> f = load(name);
            Replay shadow = replay(f, KineticPoseEstimator.SHADOW, null);
            Replay applied = replay(f, KineticPoseEstimator.APPLY, null, true);
            List<Map<String, Object>> frames = vision(f);
            for (int i = 0; i < frames.size(); i++) {
                Object intent = frames.get(i).get("intent");
                if (intent != null) assertEquals(name + " frame " + i, intent, REASONS[applied.decisions[i]]);
            }
            double worst = 0;
            for (int i = 0; i < shadow.fused.length; i++) {
                worst = Math.max(worst, Math.hypot(shadow.fused[i][0] - applied.fused[i][0],
                        shadow.fused[i][1] - applied.fused[i][1]));
            }
            double[][] truth = rows(f, "truth");
            double rmsShadow = errors(truth, shadow.fused)[0], rmsApplied = errors(truth, applied.fused)[0];
            // the same pose, except where the robot started or stopped sharply in the loop the team applied a
            // correction (gates: a dash starts then): that one correction counts twice until the next frames remove it
            assertTrue(name + ": applying setPose moved the fused pose by " + worst + " in", worst < 0.4);
            assertTrue(name + ": fused RMS " + rmsApplied + " vs " + rmsShadow, rmsApplied < rmsShadow + 0.1);
            if (!"gates".equals(name) && !"spin".equals(name)) assertTrue(name + " worst " + worst, worst < 0.1);
        }
    }

    // ------------------------------------------------------------------------------------------------ more rules

    @Test
    public void distanceFactorAtSixtyInches() {
        KineticPoseEstimator est = new KineticPoseEstimator("Fused");
        assertEquals(1 + 3600.0 / 46500.0, est.distanceFactor(60), 1e-12);
        assertEquals(1.0774, est.distanceFactor(60), 1e-4);
        assertEquals(1.53, est.distanceFactor(157), 0.01);
        est.distanceScaleIn2(3600);
        assertEquals(2, est.distanceFactor(60), 1e-12);
        est.distanceScaleIn2(0); // ignored
        est.distanceScaleIn2(Double.NaN); // ignored
        assertEquals(2, est.distanceFactor(60), 1e-12);
    }

    @Test
    public void gainMath() {
        assertEquals(1.0 / 3.0, KineticPoseEstimator.gain(1, 4), 1e-12);
        assertEquals(0.5, KineticPoseEstimator.gain(4, 4), 1e-12);
        assertEquals(1, KineticPoseEstimator.gain(1, 0), 0);
        assertEquals(0, KineticPoseEstimator.gain(0, 4), 0);
        // one accepted frame: q = 1^2 x (1 + 0.5 s), r = 2^2, e = 6 in on x and -3 in on y, 0.2 rad on heading
        KineticPoseEstimator est = new KineticPoseEstimator("G").frame("pedro").visionFrame("pedro");
        est.odometryStdDevs(1, 1, 0.1).maxJumpIn(0, 3);
        est.reset(50, 50, 0);
        est.addOdometry(50, 50, 0, 1000000000L);
        est.addOdometry(50, 50, 0, 1500000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(56, 47, 0.2, 1500000000L, 2, 30, 1, 2, 2, 0.1));
        double g = KineticPoseEstimator.gain(1.5, 4);
        double gh = KineticPoseEstimator.gain(0.01 * 1.5, 0.01);
        assertEquals(50 + 6 * g, est.x(), 1e-12);
        assertEquals(50 - 3 * g, est.y(), 1e-12);
        assertEquals(0.2 * gh, est.heading(), 1e-12);
        // the seven-argument form scales the base std devs by the distance factor and the multi-tag scale
        KineticPoseEstimator e2 = new KineticPoseEstimator("G2").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3);
        e2.reset(50, 50, 0);
        e2.addOdometry(50, 50, 0, 1000000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, e2.addVision(54, 50, 0, 1000000000L, 2, 60, 1));
        double std = 8 * (1 + 3600.0 / 46500.0) * 0.25;
        assertEquals(50 + 4 * KineticPoseEstimator.gain(1, std * std), e2.x(), 1e-12);
    }

    @Test
    public void latencyCompensationUsesTheOdometryPoseAtCapture() {
        KineticPoseEstimator est = new KineticPoseEstimator("L").frame("pedro").visionFrame("pedro");
        est.maxSpinDegPerSec(0).maxJumpIn(0, 3);
        est.reset(-2, 0, 0);
        // driving +x at 40 in/s, 50 Hz; odometry reads 2 in short of the truth
        long t = 0;
        for (int i = 0; i <= 50; i++) {
            t = 1000000000L + i * 20000000L;
            est.addOdometry(-2 + 40 * i * 0.02, 0, 0, t);
        }
        // a frame captured 100 ms ago (between loops) sees the truth there: 2 in ahead of the odometry at capture
        long capture = t - 110000000L;
        double truthAtCapture = 40 * (capture - 1000000000L) / 1e9;
        double before = est.x();
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(truthAtCapture, 0, 0, capture, 2, 20, 1, 1, 1, 0.1));
        double q = 1 + (capture - 1000000000L) / 1e9;
        double g = KineticPoseEstimator.gain(q, 1);
        assertEquals(before + 2 * g, est.x(), 1e-9);
        assertEquals(0, est.y(), 1e-12);
    }

    @Test
    public void headingCorrectionWrapsThroughPi() {
        KineticPoseEstimator est = new KineticPoseEstimator("W").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3);
        est.reset(10, 10, Math.PI - 0.05);
        est.addOdometry(10, 10, Math.PI - 0.05, 1000000000L);
        est.addOdometry(10, 10, Math.PI - 0.05, 2000000000L);
        // vision says -pi + 0.05: 0.1 rad counter-clockwise, not 2 pi - 0.1 clockwise
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(10, 10, -Math.PI + 0.05, 2000000000L, 2, 10, 1, 1,
                1, 0));
        assertEquals(KineticPoseEstimator.wrap(Math.PI + 0.05), est.heading(), 1e-12);
        assertTrue(est.heading() < 0);
    }

    @Test
    public void shadowPublishesTheWouldBeCorrectionButReturnsZero() {
        KineticPoseEstimator est = new KineticPoseEstimator("S").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3);
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.addOdometry(20, 20, 0, 2000000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(23, 20, 0, 2000000000L, 2, 10, 1, 1, 1, 0.1));
        assertTrue("the fused pose moved in SHADOW", est.x() > 20);
        assertEquals(0, est.correctionX(), 0);
        assertEquals(0, est.correctionY(), 0);
        assertEquals(0, est.correctionHeading(), 0);
        assertFalse(est.correctedThisLoop());
        est.send();
        double[] c = (double[]) value("S/correction");
        assertEquals(est.x() - 20, c[0], 1e-12);
        assertEquals("accepted", value("S/decision"));
        assertEquals(KineticRoles.VISION_DECISION, meta("S/decision", "role"));
        assertEquals("in, in, rad", meta("S/correction", "units"));
        double[] counts = (double[]) value("S/counts");
        assertEquals(14, counts.length);
        assertEquals(1, counts[KineticPoseEstimator.ACCEPTED], 0);
        double[] p = (double[]) value("Field/S");
        assertEquals(est.x(), p[0], 0);
        assertEquals(KineticRoles.FUSED_POSE, meta("Field/S", "role"));

        // APPLY: the same frame gives real values, which reset at the next addOdometry
        KineticPoseEstimator ap = new KineticPoseEstimator("A").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3)
                .mode(KineticPoseEstimator.APPLY);
        ap.reset(20, 20, 0);
        ap.addOdometry(20, 20, 0, 1000000000L);
        ap.addOdometry(20, 20, 0, 2000000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, ap.addVision(23, 20, 0, 2000000000L, 2, 10, 1, 1, 1, 0.1));
        assertTrue(ap.correctedThisLoop());
        assertEquals(est.x() - 20, ap.correctionX(), 1e-12);
        assertEquals(est.x(), ap.x(), 0);
        ap.addOdometry(20, 20, 0, 2020000000L); // the team did not apply it: the offset stays
        assertFalse(ap.correctedThisLoop());
        assertEquals(0, ap.correctionX(), 0);
        assertEquals(est.x(), ap.x(), 1e-12);
    }

    @Test
    public void applyNoticesTheTeamsSetPose() {
        KineticPoseEstimator est = new KineticPoseEstimator("P").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3)
                .mode(KineticPoseEstimator.APPLY);
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.addOdometry(20, 20, 0, 2000000000L);
        est.addVision(30, 20, 0, 2000000000L, 2, 10, 1, 1, 1, 0.1);
        double fused = est.x();
        assertTrue(fused > 21);
        // follower.setPose(est.x(), ...): the next odometry pose is the fused pose
        est.addOdometry(fused, 20, 0, 2020000000L);
        assertEquals(fused, est.x(), 1e-12);
        est.addOdometry(fused, 20, 0, 2040000000L);
        assertEquals(fused, est.x(), 1e-12);
    }

    @Test
    public void jumpRecoversAfterAgreeingFrames() {
        KineticPoseEstimator est = new KineticPoseEstimator("J").frame("pedro").visionFrame("pedro")
                .maxJumpIn(6, 3).odometryStdDevs(1, 1, 0.05);
        est.reset(30, 30, 0);
        long t = 1000000000L;
        est.addOdometry(30, 30, 0, t);
        int[] want = {KineticPoseEstimator.JUMP, KineticPoseEstimator.JUMP, KineticPoseEstimator.JUMP,
                KineticPoseEstimator.ACCEPTED};
        for (int i = 0; i < want.length; i++) {
            t += 80000000L;
            est.addOdometry(30, 30, 0, t);
            assertEquals("frame " + i, want[i], est.addVision(40 + 0.2 * i, 38, 0, t, 2, 20, 1, 0.5, 0.5, 0.05));
        }
        assertTrue("recovered toward vision", est.x() > 31);
        assertEquals(3, est.count(KineticPoseEstimator.JUMP));
        // frames that disagree with each other never recover
        KineticPoseEstimator e2 = new KineticPoseEstimator("J2").frame("pedro").visionFrame("pedro").maxJumpIn(6, 3);
        e2.reset(30, 30, 0);
        t = 1000000000L;
        e2.addOdometry(30, 30, 0, t);
        for (int i = 0; i < 8; i++) {
            t += 80000000L;
            e2.addOdometry(30, 30, 0, t);
            double side = i % 2 == 0 ? 20 : -20;
            assertEquals(KineticPoseEstimator.JUMP, e2.addVision(30 + side, 30, 0, t, 2, 20, 1, 1, 1, 0.1));
        }
        assertEquals(30, e2.x(), 0);
    }

    /** A still robot at heading 0 with ten good frames; the next frame is at t = 1.8 s. */
    private static KineticPoseEstimator still() {
        KineticPoseEstimator est = new KineticPoseEstimator("H").frame("pedro").visionFrame("pedro");
        est.reset(30, 30, 0);
        long t = 1000000000L;
        est.addOdometry(30, 30, 0, t);
        for (int i = 0; i < 10; i++) {
            t += 80000000L;
            est.addOdometry(30, 30, 0, t);
            assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(30, 30, 0.02, t, 2, 20, 1));
        }
        return est;
    }

    private static int frame(KineticPoseEstimator est, int i, double headingDeg, double stdH) {
        long t = 1880000000L + i * 80000000L;
        est.addOdometry(30, 30, 0, t);
        return est.addVision(30.2, 30, Math.toRadians(headingDeg), t, 2, 20, 1, 2, 2, stdH);
    }

    @Test
    public void aWrongHeadingWithARightPositionIsAJump() {
        for (double deg : new double[]{45, -90, 180}) {
            KineticPoseEstimator est = still();
            double before = est.heading();
            assertEquals(KineticPoseEstimator.JUMP, frame(est, 0, deg, 0.1));
            assertEquals("one bad frame turns nothing", before, est.heading(), 0);
            assertEquals("the next good one is used", KineticPoseEstimator.ACCEPTED, frame(est, 1, 1, 0.1));
        }
        // a heading that is really off recovers after three agreeing frames, also across the wrap at half a turn
        KineticPoseEstimator est = still();
        for (int i = 0; i < 3; i++) assertEquals(KineticPoseEstimator.JUMP, frame(est, i, i % 2 == 0 ? 179 : -179, 0.1));
        assertEquals(KineticPoseEstimator.ACCEPTED, frame(est, 3, 180, 0.1));
        // headings that disagree with each other never do
        est = still();
        for (int i = 0; i < 8; i++) assertEquals(KineticPoseEstimator.JUMP, frame(est, i, i % 2 == 0 ? 90 : -90, 0.1));
        // off, or a heading that the frame says not to trust (as teams set for MegaTag 2)
        assertEquals(KineticPoseEstimator.ACCEPTED, frame(still().maxHeadingJumpDeg(0), 0, 90, 0.1));
        assertEquals(KineticPoseEstimator.ACCEPTED, frame(still(), 0, 90, 9999999));
        assertEquals(KineticPoseEstimator.ACCEPTED, frame(still().odometryStdDevs(1, 1, 0), 0, 90, 0.1));
        assertEquals("within the limit", KineticPoseEstimator.ACCEPTED, frame(still(), 0, 25, 0.1));
    }

    /**
     * Decisions while the robot turns at degPerSec and drives at inPerSec, with a camera that is
     * right except for badDeg, and odometry whose heading (and so its direction of travel) is off by offDeg.
     */
    private static int[] turning(double offDeg, double degPerSec, double inPerSec, double hz, int frames, double[] badDeg) {
        KineticPoseEstimator est = new KineticPoseEstimator("T").frame("pedro").visionFrame("pedro");
        double off = Math.toRadians(offDeg), w = Math.toRadians(degPerSec);
        est.reset(60, 60, off);
        double x = 60, y = 60, h = 0, ox = 60, oy = 60, dt = 0.01, next = 0;
        int[] out = new int[frames];
        for (int i = 0, n = 0; n < frames; i++) {
            long t = 1000000000L + i * 10000000L;
            est.addOdometry(ox, oy, h + off, t);
            if (i * dt >= next - 1e-9) {
                out[n] = est.addVision(x, y, h + Math.toRadians(badDeg[n % badDeg.length]), t, 2, 40, 1);
                n++;
                next += 1 / hz;
            }
            x += inPerSec * dt * Math.cos(h);
            y += inPerSec * dt * Math.sin(h);
            ox += inPerSec * dt * Math.cos(h + off);
            oy += inPerSec * dt * Math.sin(h + off);
            h += w * dt;
        }
        return out;
    }

    @Test
    public void aGoodHeadingRecoversWhileTheRobotTurnsWithASlowCamera() {
        int j = KineticPoseEstimator.JUMP, ok = KineticPoseEstimator.ACCEPTED;
        double[] good = {0};
        for (double[] c : new double[][]{{160, 0, 5}, {130, 0, 4}, {95, 0, 3}, {-160, 0, 5}, {160, 40, 5}, {0, 0, 5}}) {
            String what = c[0] + " deg/s, " + c[1] + " in/s, " + c[2] + " Hz";
            assertArrayEquals(what, new int[]{j, j, j, ok}, turning(45, c[0], c[1], c[2], 4, good));
        }
        // odometry that thinks the robot drives the other way: the robot's own motion counts, too
        assertArrayEquals(new int[]{j, j, j, ok}, turning(180, 0, 50, 5, 4, good));
        // frames that disagree with each other still never recover
        for (int d : turning(0, 160, 0, 5, 12, new double[]{90, -90})) assertEquals(j, d);
    }

    /** Decisions for good frames, then {@code wrong} frames that agree with each other but are turned and shifted. */
    private static int[] wrongRun(double degPerSec, double inPerSec, double hz, int wrong, double deg, double in) {
        KineticPoseEstimator est = new KineticPoseEstimator("W").frame("pedro").visionFrame("pedro");
        est.reset(20, 60, 0);
        int[] out = new int[10 + wrong];
        for (int n = 0; n < out.length; n++) {
            double s = n / hz, h = Math.toRadians(degPerSec) * s, x = 20 + inPerSec * s;
            long t = 1000000000L + (long) (s * 1e9);
            est.addOdometry(x, 60, h, t);
            boolean bad = n >= 10;
            out[n] = est.addVision(x + (bad ? in : 0), 60, h + (bad ? Math.toRadians(deg) : 0), t, 2, 40, 1);
        }
        return out;
    }

    @Test
    public void aRunOfWrongFramesDoesNotMoveAMovingRobot() {
        int j = KineticPoseEstimator.JUMP, ok = KineticPoseEstimator.ACCEPTED;
        for (double[] c : new double[][]{{170, 0, 5, 60, 0}, {0, 60, 5, 0, 30}, {0, 40, 3, 0, 30}, {60, 0, 20, 60, 0},
                {0, 20, 10, 60, 0}, {60, 40, 10, 0, 30}}) {
            String what = Arrays.toString(c);
            int[] got = wrongRun(c[0], c[1], c[2], 10, c[3], c[4]);
            for (int i = 0; i < 10; i++) assertEquals(what + " good frame " + i, ok, got[i]);
            for (int i = 10; i < 19; i++) assertEquals(what + " wrong frame " + (i - 10), j, got[i]);
            assertEquals(what + ": ten that agree are the truth (a bump)", ok, got[19]);
        }
        // a robot that stands still recovers after recoverFrames, as before
        int[] still = wrongRun(0, 0, 10, 4, 0, 30);
        assertArrayEquals(new int[]{j, j, j, ok}, Arrays.copyOfRange(still, 10, 14));
    }

    /** The number of the frame after a 30 in bump that is accepted, on a robot at inPerSec; the frames in stray are wrong. */
    private static int recoveredAt(double inPerSec, double hz, Integer... stray) {
        KineticPoseEstimator est = new KineticPoseEstimator("S").frame("pedro").visionFrame("pedro");
        est.reset(20, 60, 0);
        for (int n = 1; n <= 50; n++) {
            double x = 20 + inPerSec * n / hz;
            long t = 1000000000L + (long) (n / hz * 1e9);
            est.addOdometry(x, 60, 0, t);
            int bump = n - 10;
            boolean wrong = Arrays.asList(stray).contains(bump);
            int d = est.addVision(x + (wrong ? -40 - bump * 15 : bump > 0 ? 30 : 0), 60, 0, t, 2, 40, 1);
            if (bump > 0 && d == KineticPoseEstimator.ACCEPTED) return bump;
        }
        return -1;
    }

    @Test
    public void oneWrongFrameDoesNotRestartTheRecoveryOfAMovingRobot() {
        for (double hz : new double[]{5, 10, 20}) {
            assertEquals(10, recoveredAt(40, hz));
            for (int k = 3; k <= 10; k++) assertEquals("wrong frame " + k, 11, recoveredAt(40, hz, k));
            assertEquals("two in a row", 19, recoveredAt(40, hz, 8, 9));
            assertEquals("a second one later in the run", 18, recoveredAt(40, hz, 4, 8));
            assertEquals("the new run leaves out one, too", 19, recoveredAt(40, hz, 4, 8, 12));
        }
        // a robot that stands still needs recoverFrames in a row, as before
        assertEquals(4, recoveredAt(0, 10));
        assertEquals(7, recoveredAt(0, 10, 3));
    }

    /** The fused path of a robot that starts with its heading off and drives a square corner, as {x, y, heading}. */
    private static double[][] wrongStart(double offDeg, boolean apply) {
        KineticPoseEstimator est = new KineticPoseEstimator("S").frame("pedro").visionFrame("pedro")
                .mode(apply ? KineticPoseEstimator.APPLY : KineticPoseEstimator.SHADOW);
        double off = Math.toRadians(offDeg);
        est.reset(30, 30, off);
        double[] applied = {0, 0, 0};
        double[][] out = new double[401][];
        for (int i = 0; i < out.length; i++) {
            long t = 1000000000L + i * 20000000L;
            double[] p = {30 + 0.4 * Math.min(i, 200), 30 + 0.4 * Math.max(0, i - 200)};
            double dx = p[0] - 30, dy = p[1] - 30, c = Math.cos(off), s = Math.sin(off);
            double[] row = {t, 30 + dx * c - dy * s, 30 + dx * s + dy * c, off};
            double[] at = localizer(row, applied);
            est.addOdometry(at[0], at[1], at[2], t);
            if (i % 5 == 0 && i >= 10 && i <= 190) est.addVision(p[0], p[1], 0, t, 2, 40, 1); // then the camera sees no tags
            if (apply && est.correctedThisLoop()) applied = setPose(row, est);
            out[i] = new double[]{est.x(), est.y(), est.heading()};
        }
        return out;
    }

    @Test
    public void shadowDrivesWhereTheFusedHeadingPointsAsApplyDoes() {
        for (double off : new double[]{25, 45, 90, 180}) {
            double[][] shadow = wrongStart(off, false), applied = wrongStart(off, true);
            for (int i = 0; i < shadow.length; i++) {
                assertEquals(off + " deg, loop " + i, 0, Math.hypot(shadow[i][0] - applied[i][0],
                        shadow[i][1] - applied[i][1]), 0.02); // corrections under 0.002 in are skipped
            }
            // 80 in with no tags after the heading was fixed: still at the true place
            assertEquals(off + " deg, x", 110, shadow[400][0], 3);
            assertEquals(off + " deg, y", 110, shadow[400][1], 3);
        }
    }

    /** Ways to use the estimator in APPLY; see applied(). */
    private static final int WHOLE_POSE = 0, READ_ONLY = 1, OWN_HEADING = 2, ADD_X_AND_Y = 3;

    /**
     * The largest position error (in) of the pose that the robot code uses, from 2 s to 30 s, for a robot that
     * drives a weaving path at up to 40 in/s with a localizer whose heading starts offDeg wrong and drifts by driftDeg
     * a second. The camera has noise, a 60 ms delay, and one frame in 20 that is 30 in wrong. WHOLE_POSE and
     * OWN_HEADING write the whole fused pose back, READ_ONLY leaves the localizer alone and uses the fused pose, and
     * ADD_X_AND_Y adds only correctionX() and correctionY() to the localizer's pose.
     */
    private static double applied(int way, double offDeg, double driftDeg, double hz) {
        KineticPoseEstimator est = new KineticPoseEstimator("U").frame("pedro").visionFrame("pedro")
                .mode(KineticPoseEstimator.APPLY);
        if (way == OWN_HEADING) est.odometryStdDevs(1, 1, 0);
        Random random = new Random(1);
        double dt = 0.02, x = 60, y = 60, h = 0, ox = 60, oy = 60, oh = Math.toRadians(offDeg), worst = 0;
        est.reset(ox, oy, oh);
        double[] frame = null;
        int every = (int) Math.round(1 / hz / dt);
        for (int i = 1; i <= 1500; i++) {
            double s = i * dt, step = 40 * Math.sin(1.1 * s) * dt, w = 1.6 * Math.sin(0.9 * s) * dt;
            double wo = w + Math.toRadians(driftDeg) * dt;
            x += step * Math.cos(h + w / 2);
            y += step * Math.sin(h + w / 2);
            h += w;
            ox += step * Math.cos(oh + wo / 2);
            oy += step * Math.sin(oh + wo / 2);
            oh += wo;
            long t = 1000000000L + i * 20000000L;
            est.addOdometry(ox, oy, oh, t);
            if (i % every == 0) {
                double wrong = i / every % 20 == 0 ? 30 : 0;
                frame = new double[]{x + wrong + 0.5 * random.nextGaussian(), y + 0.5 * random.nextGaussian(),
                        h + Math.toRadians(1) * random.nextGaussian(), t};
            } else if (i % every == 3 && frame != null) {
                est.addVision(frame[0], frame[1], frame[2], (long) frame[3], 2, 40, 1);
            }
            if (est.correctedThisLoop() && way != READ_ONLY) {
                boolean add = way == ADD_X_AND_Y;
                ox = add ? ox + est.correctionX() : est.x();
                oy = add ? oy + est.correctionY() : est.y();
                oh = add ? oh : est.heading();
            }
            boolean read = way == READ_ONLY;
            if (s > 2) worst = Math.max(worst, Math.hypot((read ? est.x() : ox) - x, (read ? est.y() : oy) - y));
        }
        return worst;
    }

    @Test
    public void theRecipeOfTheGuideKeepsTheRobotsPoseRight() {
        for (double hz : new double[]{5, 10}) {
            for (double[] c : new double[][]{{0, 0}, {1, 0}, {-2, 0}, {5, 0}, {-5, 0}, {0, 0.2}, {0, -0.2}}) {
                String what = c[0] + " deg, " + c[1] + " deg/s, " + hz + " Hz: ";
                double whole = applied(WHOLE_POSE, c[0], c[1], hz), read = applied(READ_ONLY, c[0], c[1], hz);
                double own = applied(OWN_HEADING, c[0], c[1], hz);
                assertTrue(what + "whole pose " + whole, whole < 2.5);
                assertTrue(what + "read only " + read, read < 2.5);
                assertTrue(what + "own heading " + own, own < 4);
            }
        }
    }

    @Test
    public void addingOnlyTheXAndYCorrectionLetsTheRobotsPoseDrift() {
        // the correction is what vision moved the fused pose by, not how far the robot's own pose is from it
        for (double hz : new double[]{5, 10}) {
            for (double off : new double[]{5, -5}) {
                double drifts = applied(ADD_X_AND_Y, off, 0, hz);
                assertTrue(off + " deg, " + hz + " Hz: " + drifts, drifts > 8);
            }
        }
    }

    /**
     * Average distance (in) from the true place over 30 s with 30 frames a second, sharp starts and stops, and random
     * odometry noise (in per loop). way 0 writes the whole pose back, 1 adds all three corrections, and 2 and 3 leave
     * the localizer alone, in APPLY and in SHADOW, and use the fused pose. The last two values are the fused pose.
     */
    private static double[] noisy(int way, double noise, int seed) {
        KineticPoseEstimator est = new KineticPoseEstimator("N").frame("pedro").visionFrame("pedro")
                .mode(way == 3 ? KineticPoseEstimator.SHADOW : KineticPoseEstimator.APPLY);
        Random camera = new Random(seed), odometry = new Random(1000 + seed);
        double x = 60, ox = 60, oy = 60, oh = Math.toRadians(5), sum = 0, next = 0.1;
        est.reset(ox, oy, oh);
        for (int i = 1; i <= 1500; i++) {
            double s = i * 0.02, u = s % 3, step = u < 2.5 ? (s % 6 < 3 ? 0.8 : -0.8) : 0; // full speed at once
            x += step;
            double f = step + noise * odometry.nextGaussian(), l = noise * odometry.nextGaussian();
            ox += f * Math.cos(oh) - l * Math.sin(oh);
            oy += f * Math.sin(oh) + l * Math.cos(oh);
            long t = 1000000000L + i * 20000000L;
            est.addOdometry(ox, oy, oh, t);
            if (s >= next) {
                next += 1 / 30.0;
                est.addVision(x + 0.7 * camera.nextGaussian(), 60 + 0.7 * camera.nextGaussian(),
                        Math.toRadians(1.5) * camera.nextGaussian(), t, 2, 40, 1);
            }
            if (est.correctedThisLoop() && way == 0) {
                ox = est.x();
                oy = est.y();
                oh = est.heading();
            } else if (est.correctedThisLoop() && way == 1) {
                ox += est.correctionX();
                oy += est.correctionY();
                oh += est.correctionHeading();
            }
            sum += way < 2 ? Math.hypot(ox - x, oy - 60) : Math.hypot(est.x() - x, est.y() - 60);
        }
        return new double[]{sum / 1500, est.x(), est.y()};
    }

    @Test
    public void smallAppliedCorrectionsAreRecognizedInOdometryNoise() {
        for (double noise : new double[]{0.005, 0.01, 0.02}) {
            double whole = 0, added = 0, raw = 0;
            for (int seed = 1; seed <= 10; seed++) {
                whole += noisy(0, noise, seed)[0] / 10;
                added += noisy(1, noise, seed)[0] / 10;
                raw += noisy(2, noise, seed)[0] / 10;
            }
            assertEquals(noise + ": whole pose as good as raw odometry", raw, whole, 0.03);
            assertTrue(noise + ": all three added " + added + ", raw " + raw, added < raw + 0.5);
        }
    }

    @Test
    public void correctionsThatNobodyAppliesAreNeverTakenForApplied() {
        for (double noise : new double[]{0, 0.005, 0.02}) {
            for (int seed = 1; seed <= 10; seed++) {
                assertArrayEquals(noise + " in, seed " + seed, noisy(3, noise, seed), noisy(2, noise, seed), 0.01);
            }
        }
    }

    @Test
    public void anOdometryHeadingStdDevOfZeroKeepsYourOwnHeading() {
        KineticPoseEstimator est = new KineticPoseEstimator("O").frame("pedro").visionFrame("pedro")
                .mode(KineticPoseEstimator.APPLY).odometryStdDevs(1, 1, 0);
        est.reset(20, 20, 0.3);
        est.addOdometry(20, 20, 0.3, 1000000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(23, 20, 0.5, 1000000000L, 2, 10, 1));
        assertTrue(est.correctedThisLoop());
        assertTrue(est.x() > 20);
        assertEquals(0.3, est.heading(), 1e-12);
    }
    @Test
    public void disabledRefusesEveryFrameAndShadowIsNotDisabled() {
        KineticPoseEstimator est = new KineticPoseEstimator("D").frame("pedro").visionFrame("pedro");
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.addOdometry(20, 20, 0, 1100000000L);
        est.enabled(false);
        assertEquals(KineticPoseEstimator.DISABLED, est.addVision(21, 20, 0, 1100000000L, 2, 10, 1));
        assertEquals(20, est.x(), 0);
        est.enabled(true);
        // SHADOW (the default mode) still accepts frames: it is not DISABLED
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(21, 20, 0, 1100000000L, 2, 10, 1));
        assertTrue(est.x() > 20);
        assertFalse(est.correctedThisLoop());
        assertEquals("disabled", KineticPoseEstimator.reasonName(KineticPoseEstimator.DISABLED));
        assertEquals("accepted", KineticPoseEstimator.reasonName(KineticPoseEstimator.ACCEPTED));
        assertNull(KineticPoseEstimator.reasonName(14));
        assertNull(KineticPoseEstimator.reasonName(-1));
    }

    @Test
    public void tunablesAppearOnlyAfterTunableTrue() {
        KineticPoseEstimator est = new KineticPoseEstimator("T").frame("pedro");
        est.reset(10, 10, 0);
        est.addOdometry(10, 10, 0, 1000000000L);
        est.send();
        assertNull("no tunables by default", store().get("T/maxAgeMs"));
        assertNull(store().get("T/maxJumpIn"));
        est.tunable(true);
        est.send();
        assertEquals("number", store().get("T/maxAgeMs").kind());
        assertEquals(250, (Double) value("T/maxAgeMs"), 0);
        assertEquals(12, (Double) value("T/maxJumpIn"), 0);
        assertEquals(46500, (Double) value("T/distanceScaleIn2"), 0);
        assertEquals("ms", meta("T/maxAgeMs", "units"));
        assertEquals("T", meta("T/maxAgeMs", "group"));
        // the app sets a gate: it applies on the robot thread at the next send
        CoreTestAccess.set(KineticCore.get(), "T/maxAgeMs", 100.0);
        est.send();
        est.addOdometry(10, 10, 0, 1200000000L);
        assertEquals(KineticPoseEstimator.STALE, est.addVision(10, 10, 0, 1050000000L, 2, 10, 1));
        // tunable(false): the app's sets are no longer read
        est.tunable(false);
        CoreTestAccess.set(KineticCore.get(), "T/maxAgeMs", 1000.0);
        est.send();
        assertEquals(KineticPoseEstimator.STALE, est.addVision(10, 10, 0, 1050000000L, 2, 10, 1));
    }

    @Test
    public void nonFiniteInputsNeverCorruptTheState() {
        KineticPoseEstimator est = new KineticPoseEstimator("N").frame("pedro").visionFrame("pedro");
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.addOdometry(Double.NaN, 20, 0, 1010000000L); // ignored
        est.addOdometry(20, Double.POSITIVE_INFINITY, 0, 1020000000L); // ignored
        est.addOdometry(20, 20, 0, 1100000000L);
        assertEquals(KineticPoseEstimator.OUT_OF_FIELD, est.addVision(Double.NaN, 20, 0, 1100000000L, 2, 10, 1));
        assertEquals(KineticPoseEstimator.OUT_OF_FIELD, est.addVision(20, 20, Double.NaN, 1100000000L, 2, 10, 1));
        assertEquals(KineticPoseEstimator.HIGH_STDDEV, est.addVision(21, 20, 0, 1100000000L, 2, Double.NaN, 1));
        assertEquals(KineticPoseEstimator.HIGH_STDDEV, est.addVision(21, 20, 0, 1100000000L, 2, 10, 1, Double.NaN, 1,
                0.1));
        assertEquals(KineticPoseEstimator.HIGH_STDDEV, est.addVision(21, 20, 0, 1100000000L, 2, 10, 1, -1, 1, 0.1));
        // a range that is not a number is HIGH_STDDEV with caller std devs too (a single tag cannot skip maxRangeIn)
        assertEquals(KineticPoseEstimator.HIGH_STDDEV, est.addVision(21, 20, 0, 1100000000L, 1, Double.NaN, 1, 1, 1,
                0.1));
        assertEquals(KineticPoseEstimator.HIGH_STDDEV, est.addVision(21, 20, 0, 1100000000L, 2,
                Double.POSITIVE_INFINITY, 1, 1, 1, 0.1));
        est.minArea(0.5);
        assertEquals(KineticPoseEstimator.LOW_AREA, est.addVision(21, 20, 0, 1100000000L, 2, 10, Double.NaN));
        est.minArea(Double.NaN); // ignored: still 0.5
        assertEquals(KineticPoseEstimator.LOW_AREA, est.addVision(21, 20, 0, 1100000000L, 2, 10, 0.1));
        assertEquals(20, est.x(), 0);
        assertEquals(20, est.y(), 0);
        assertEquals(0, est.heading(), 0);
        est.reset(Double.NaN, 1, 1); // ignored
        assertEquals(20, est.x(), 0);
        // configuration that is not a number is ignored
        est.maxAgeMs(Double.NaN).maxJumpIn(Double.NaN, -1).bufferSeconds(Double.NaN).bufferSeconds(-1)
                .odometryStdDevs(Double.NaN, 1, 1).visionStdDevs(1, Double.NaN, 1).multiTagScale(Double.NaN)
                .fieldBounds(Double.NaN, 72, 6);
        est.minArea(0);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(21, 20, 0, 1100000000L, 2, 10, 1));
        assertTrue(est.x() > 20 && est.x() < 21);
    }

    @Test
    public void captureOnAnotherClockIsRefusedAndDoesNotBlockLaterFrames() {
        KineticPoseEstimator est = new KineticPoseEstimator("C").frame("pedro").visionFrame("pedro").maxJumpIn(0, 3);
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.addOdometry(20, 20, 0, 1020000000L);
        // a capture a few milliseconds after the newest odometry pose is fine (read later in the same loop)
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(21, 20, 0, 1025000000L, 2, 10, 1, 1, 1, 0.1));
        // a capture far in the future (another clock) is refused, so it cannot make every later frame OUT_OF_ORDER
        assertEquals(KineticPoseEstimator.TOO_OLD_FOR_BUFFER, est.addVision(21, 20, 0, Long.MAX_VALUE, 2, 10, 1, 1,
                1, 0.1));
        assertEquals(KineticPoseEstimator.TOO_OLD_FOR_BUFFER, est.addVision(21, 20, 0, 1020000000L + 2000000000L,
                2, 10, 1, 1, 1, 0.1));
        assertEquals(KineticPoseEstimator.TOO_OLD_FOR_BUFFER, est.addVision(21, 20, 0, Long.MIN_VALUE, 2, 10, 1, 1,
                1, 0.1));
        est.addOdometry(20, 20, 0, 1040000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(21, 20, 0, 1035000000L, 2, 10, 1, 1, 1, 0.1));
    }

    @Test
    public void outputAlwaysCarriesItsFrame() {
        // frame(null) with no setFieldFrame: the estimator works in pedro and says so in meta.frame
        KineticPoseEstimator est = new KineticPoseEstimator("M");
        est.reset(10, 10, 0);
        est.addOdometry(10, 10, 0, 1000000000L);
        est.send();
        assertEquals("pedro", meta("Field/M", "frame"));
        try {
            Kinetic.setFieldFrame("ftc");
            est.send();
            assertEquals("ftc", meta("Field/M", "frame"));
            est.frame("pedro");
            est.send();
            assertEquals("pedro", meta("Field/M", "frame"));
        } finally {
            Kinetic.setFieldFrame("pedro");
        }
    }

    @Test
    public void frameFollowsSetFieldFrameWhenNull() {
        try {
            Kinetic.setFieldFrame("ftc");
            KineticPoseEstimator est = new KineticPoseEstimator("F").visionFrame("pedro").maxHeadingJumpDeg(0);
            est.reset(0, 0, 0);
            est.addOdometry(0, 0, 0, 1000000000L);
            // pedro (72, 80) is ftc (-8, 0): the estimator follows the global ftc frame
            assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(72, 80, Math.PI / 2, 1000000000L, 2, 10, 1, 0, 0,
                    0));
            assertEquals(-8, est.x(), 0.01);
            assertEquals(0, est.y(), 0.01);
            assertEquals(Math.PI, Math.abs(est.heading()), 0.01);
        } finally {
            Kinetic.setFieldFrame("pedro");
        }
    }

    @Test
    public void bufferSecondsKeepsTheNewestPoses() {
        KineticPoseEstimator est = new KineticPoseEstimator("B").frame("pedro").visionFrame("pedro").maxAgeMs(0)
                .maxSpinDegPerSec(0).maxJumpIn(0, 3);
        est.reset(0, 0, 0);
        for (int i = 0; i <= 100; i++) est.addOdometry(i, 0, 0, 1000000000L + i * 10000000L);
        // 1.5 s buffer: a frame 0.9 s old is fine; shrink to 0.5 s (50 entries) and it is too old
        long now = 2000000000L;
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(10, 0, 0, now - 900000000L, 2, 10, 1, 1, 1, 0.1));
        est.bufferSeconds(0.5);
        assertEquals(KineticPoseEstimator.TOO_OLD_FOR_BUFFER, est.addVision(10, 0, 0, now - 600000000L, 2, 10, 1));
        double x = est.x();
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(65, 0, 0, now - 400000000L, 2, 10, 1, 1, 1, 0.1));
        assertNotEquals(x, est.x());
    }

    @Test
    public void defaultNameIsFused() {
        assertEquals("Fused", new KineticPoseEstimator(null).name());
        assertEquals("Fused", new KineticPoseEstimator("").name());
        assertEquals(-1, new KineticPoseEstimator("X").lastDecision());
    }

    // ------------------------------------------------------------------------------------------------ allocation

    static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    /** Bytes the runnable allocates over {@code loops} calls, best of three, after a warm-up. */
    static long allocated(com.sun.management.ThreadMXBean bean, Runnable r, int loops) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) r.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long b1 = bean.getThreadAllocatedBytes(id);
        long overhead = b1 - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < loops; i++) r.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void unchangedLoopAllocatesNothing() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final KineticPoseEstimator est = new KineticPoseEstimator("Alloc").frame("pedro").visionFrame("ftc")
                .tunable(true).allowedTags(new int[]{1, 2, 3});
        est.reset(40, 40, 0);
        final long[] t = {1000000000L};
        Runnable loop = new Runnable() {
            @Override
            public void run() {
                t[0] += 20000000L;
                est.addOdometry(40, 40, 0, t[0]);
                est.send();
            }
        };
        long used = allocated(bean, loop, 100000);
        assertTrue("100 000 unchanged loops allocated " + used + " bytes", used < 1024);
    }

    @Test
    public void ignoredOdometryAllocatesNothing() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final KineticPoseEstimator est = new KineticPoseEstimator("AllocN").frame("pedro");
        est.reset(40, 40, 0);
        est.addOdometry(40, 40, 0, 5000000000L);
        final long[] t = {1000000000L};
        Runnable loop = new Runnable() {
            @Override
            public void run() {
                t[0] += 20000000L;
                est.addOdometry(Double.NaN, 40, 0, t[0]); // not a number: warned once, then ignored
                est.addOdometry(40, 40, 0, t[0] % 1000000000L); // before the newest pose: warned once, then ignored
            }
        };
        long used = allocated(bean, loop, 100000);
        assertTrue("100 000 loops of ignored odometry allocated " + used + " bytes", used < 1024);
        assertEquals(40, est.x(), 0);
    }

    @Test
    public void visionMathAllocatesNothing() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final KineticPoseEstimator est = new KineticPoseEstimator("AllocV").frame("pedro").visionFrame("ftc")
                .fieldBounds(72, 72, 6).allowedTags(new int[]{1, 2, 3}).minIntervalMs(10);
        est.reset(40, 40, 0);
        final int[] tags = {1, 2};
        final long[] t = {1000000000L};
        final int[] i = {0};
        Runnable loop = new Runnable() {
            @Override
            public void run() {
                t[0] += 20000000L;
                i[0]++;
                double wobble = (i[0] % 7) * 0.01;
                est.addOdometry(40 + wobble, 40, 0.01 * wobble, t[0]);
                est.visionTags(tags, 2);
                // ftc (-32, -32) = pedro (40, 40): accepted, then counted
                est.addVision(-32 + wobble, -32, -Math.PI / 2, t[0] - 30000000L, 2, 40, 1);
                est.addVision(-32, -32, -Math.PI / 2, t[0] - 1000000000L, 2, 40, 1); // stale
                est.x();
                est.correctionX();
                est.correctedThisLoop();
            }
        };
        long used = allocated(bean, loop, 100000);
        assertTrue("100 000 loops of vision math allocated " + used + " bytes", used < 1024);
    }

    @Test
    public void sendPublishesTheModeAndStdDevs() {
        // W14-e: the Vision page's Fusion card reads <name>/mode and <name>/stdDevs
        KineticPoseEstimator est = new KineticPoseEstimator("S").frame("pedro").visionFrame("pedro")
                .odometryStdDevs(1.5, 2, 0.04).visionStdDevs(6, 7, 0.4);
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.send();
        assertEquals("shadow", value("S/mode"));
        assertEquals("S", meta("S/mode", "group"));
        assertEquals("in, in, rad, in, in, rad", meta("S/stdDevs", "units"));
        // before an accepted frame: the base vision std devs, then the odometry ones
        assertArrayEquals(new double[]{6, 7, 0.4, 1.5, 2, 0.04}, (double[]) value("S/stdDevs"), 1e-12);
        // an unchanged send keeps the same value (sent only on change)
        Object before = value("S/stdDevs");
        est.send();
        assertTrue("an unchanged stdDevs is not replaced", before == value("S/stdDevs"));
        // an accepted multi-tag frame at 60 in: base x factor(60 in) x multiTagScale
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(21, 20, 0, 1000000000L, 2, 60, 1));
        est.send();
        double f = est.distanceFactor(60) * 0.25;
        assertArrayEquals(new double[]{6 * f, 7 * f, 0.4 * f, 1.5, 2, 0.04}, (double[]) value("S/stdDevs"), 1e-12);
        // caller-supplied std devs are what the frame used
        est.addOdometry(20, 20, 0, 1100000000L);
        assertEquals(KineticPoseEstimator.ACCEPTED, est.addVision(20.5, 20, 0, 1100000000L, 1, 20, 1, 3, 4, 0.2));
        est.send();
        assertArrayEquals(new double[]{3, 4, 0.2, 1.5, 2, 0.04}, (double[]) value("S/stdDevs"), 1e-12);
        // a rejected frame keeps the last accepted std devs
        assertEquals(KineticPoseEstimator.NO_TAGS, est.addVision(20.5, 20, 0, 1100000000L, 0, 20, 1));
        est.send();
        assertArrayEquals(new double[]{3, 4, 0.2, 1.5, 2, 0.04}, (double[]) value("S/stdDevs"), 1e-12);
        // the mode follows mode(...)
        est.mode(KineticPoseEstimator.APPLY);
        est.send();
        assertEquals("apply", value("S/mode"));
        est.mode(7); // ignored
        est.send();
        assertEquals("apply", value("S/mode"));
        est.mode(KineticPoseEstimator.SHADOW);
        est.send();
        assertEquals("shadow", value("S/mode"));
        // reset: back to the base vision std devs
        est.reset(20, 20, 0);
        est.send();
        assertArrayEquals(new double[]{6, 7, 0.4, 1.5, 2, 0.04}, (double[]) value("S/stdDevs"), 1e-12);
    }

    @Test
    public void modeAndStdDevsAreNotPublishedInCompetitionMode() {
        Kinetic.competitionMode(true);
        KineticPoseEstimator est = new KineticPoseEstimator("SC").frame("pedro");
        est.reset(20, 20, 0);
        est.addOdometry(20, 20, 0, 1000000000L);
        est.send();
        assertNull(store().get("SC/mode"));
        assertNull(store().get("SC/stdDevs"));
    }

    // ------------------------------------------------------------------------------------------------ helpers

    /** {RMS, max, final position error, final heading error} of the fused poses against the truth rows. */
    static double[] errors(double[][] truth, double[][] fused) {
        double sum = 0, max = 0, last = 0;
        for (int i = 0; i < truth.length; i++) {
            last = Math.hypot(fused[i][0] - truth[i][1], fused[i][1] - truth[i][2]);
            max = Math.max(max, last);
            sum += last * last;
        }
        int n = truth.length - 1;
        return new double[]{Math.sqrt(sum / truth.length), max, last,
                Math.abs(KineticPoseEstimator.wrap(fused[n][2] - truth[n][3]))};
    }

    static double[][] rows(Map<String, Object> f, String key) {
        List<Object> l = list(f.get(key));
        double[][] out = new double[l.size()][];
        for (int i = 0; i < out.length; i++) out[i] = nums(l.get(i));
        return out;
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> vision(Map<String, Object> f) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        for (Object o : list(f.get("vision"))) out.add((Map<String, Object>) o);
        return out;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object o) {
        return (List<Object>) o;
    }

    static double[] nums(Object o) {
        List<Object> l = list(o);
        double[] out = new double[l.size()];
        for (int i = 0; i < out.length; i++) out[i] = ((Number) l.get(i)).doubleValue();
        return out;
    }

    static int[] ints(Object o) {
        List<Object> l = list(o);
        int[] out = new int[l.size()];
        for (int i = 0; i < out.length; i++) out[i] = ((Number) l.get(i)).intValue();
        return out;
    }

    static double dbl(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).doubleValue();
    }

    static long lng(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).longValue();
    }
}
