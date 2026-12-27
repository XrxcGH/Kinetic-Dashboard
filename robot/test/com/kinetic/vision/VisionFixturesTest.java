package com.kinetic.vision;

import com.kinetic.auto.KineticFrames;
import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The vision fixtures: the files match the generator byte for byte, the streams are well formed, every
 * decision has a fixture, and every frame's intent holds under its fixture's gates (a frame built for one reason
 * fails that gate by a margin and passes every other gate by a margin, so the estimator's gate order never matters).
 */
public class VisionFixturesTest {
    /** robot/test/fixtures/vision, found from the compiled classes (robot/test/out) or the working directory. */
    static File fixtureDir() {
        String prop = System.getProperty("kinetic.visionFixtures");
        if (prop != null) return new File(prop);
        try {
            File out = new File(VisionFixturesTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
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

    static String read(File f) throws IOException {
        return new String(Files.readAllBytes(f.toPath()), VisionFixtureGen.UTF8).replace("\r\n", "\n");
    }

    static Map<String, Object> load(String name) throws IOException {
        return Json.parseObject(read(new File(fixtureDir(), name + ".json")));
    }

    // ------------------------------------------------------------------------------------------------ files

    @Test
    public void filesMatchTheGeneratorByteForByte() throws IOException {
        File dir = fixtureDir();
        Map<String, String> gen = VisionFixtureGen.generate();
        List<String> jsons = new ArrayList<String>();
        String[] names = dir.list();
        assertNotNull(names);
        for (String n : names) {
            // parity-expected.json is KineticPoseEstimatorParityTest's output, not a fixture
            if (n.endsWith(".json") && !n.equals("parity-expected.json")) jsons.add(n);
        }
        String[] have = jsons.toArray(new String[0]);
        String[] want = gen.keySet().toArray(new String[0]);
        Arrays.sort(have);
        Arrays.sort(want);
        assertArrayEquals("fixture files; run VisionFixtureGen (see README.md)", want, have);
        for (Map.Entry<String, String> e : gen.entrySet()) {
            assertEquals(e.getKey() + " differs from VisionFixtureGen; regenerate it (see README.md)", e.getValue(),
                    read(new File(dir, e.getKey())));
        }
        assertTrue("README.md", new File(dir, "README.md").isFile());
    }

    @Test
    public void generatorIsDeterministic() {
        assertEquals(VisionFixtureGen.generate(), VisionFixtureGen.generate());
    }

    @Test
    public void numbersPrintWithoutExponentsOrNoise() {
        assertEquals("0.0001", num(0.0001));
        assertEquals("-12.5", num(-12.5));
        assertEquals("0", num(-0.00004));
        assertEquals("46500", num(46500));
        assertEquals("3.1416", num(Math.PI));
    }

    private static String num(double v) {
        StringBuilder sb = new StringBuilder();
        VisionFixtureGen.num(sb, v);
        return sb.toString();
    }

    // ------------------------------------------------------------------------------------------------ shape

    @Test
    public void streamsAreWellFormed() throws IOException {
        for (String name : VisionFixtureGen.FIXTURES) {
            Map<String, Object> f = load(name);
            assertEquals(name, f.get("fixture"));
            assertEquals(name, (long) VisionFixtureGen.FORMAT_VERSION, f.get("formatVersion"));
            assertTrue(name, "pedro".equals(f.get("frame")) || "ftc".equals(f.get("frame")));
            assertTrue(name, "pedro".equals(f.get("visionFrame")) || "ftc".equals(f.get("visionFrame")));
            double[][] truth = rows(f, "truth");
            double[][] odo = rows(f, "odometry");
            assertEquals(name, truth.length, odo.length);
            for (int i = 0; i < odo.length; i++) {
                assertEquals(name + " row " + i, truth[i][0], odo[i][0], 0);
                if (i > 0) assertTrue(name + " clock goes forward at " + i, odo[i][0] > odo[i - 1][0]);
                assertTrue(name, Math.abs(truth[i][3]) <= Math.PI + 1e-3 && Math.abs(odo[i][3]) <= Math.PI + 1e-3);
            }
            double[] start = nums(f.get("start"));
            assertEquals(name, odo[0][1], start[0], 0);
            assertEquals(name, odo[0][2], start[1], 0);
            assertEquals(name, odo[0][3], start[2], 0);
            Set<Long> ticks = new LinkedHashSet<Long>();
            for (double[] r : odo) ticks.add((long) r[0]);
            long lastT = 0;
            for (Map<String, Object> v : vision(f)) {
                long t = lng(v, "t");
                long c = lng(v, "capture");
                assertTrue(name + " frame arrives on a loop: " + t, ticks.contains(t));
                assertTrue(name + " frames are in arrival order", t >= lastT);
                assertTrue(name + " capture before arrival", c <= t);
                lastT = t;
                List<Object> tags = list(v.get("tags"));
                assertEquals(name + " tag count", tags.size(), lng(v, "tagCount"));
                Object intent = v.get("intent");
                assertTrue(name + " intent " + intent, intent == null || reasonIndex((String) intent) >= 0);
                assertTrue(name, Math.abs(dbl(v, "heading")) <= Math.PI + 1e-3);
                Object std = v.get("std");
                assertTrue(name, std == null || nums(std).length == 3);
            }
        }
    }

    @Test
    public void everyDecisionHasAFixtureAndTargetsListThem() throws IOException {
        Set<String> seen = new LinkedHashSet<String>();
        for (String name : VisionFixtureGen.FIXTURES) {
            Map<String, Object> f = load(name);
            List<Object> targets = new ArrayList<Object>();
            for (String r : VisionFixtureGen.REASONS) {
                for (Map<String, Object> v : vision(f)) {
                    if (r.equals(v.get("intent"))) {
                        targets.add(r);
                        seen.add(r);
                        break;
                    }
                }
            }
            assertEquals(name + " targets", targets, f.get("targets"));
        }
        for (String r : VisionFixtureGen.REASONS) assertTrue("no fixture frame is built for " + r, seen.contains(r));
    }

    @Test
    public void statsMatchTheRows() throws IOException {
        for (String name : VisionFixtureGen.FIXTURES) {
            Map<String, Object> f = load(name);
            double[][] truth = rows(f, "truth");
            double[][] odo = rows(f, "odometry");
            double max = 0, last = 0, sum = 0;
            for (int i = 0; i < odo.length; i++) {
                last = Math.hypot(odo[i][1] - truth[i][1], odo[i][2] - truth[i][2]);
                max = Math.max(max, last);
                sum += last * last;
            }
            int n = odo.length - 1;
            @SuppressWarnings("unchecked")
            Map<String, Object> s = (Map<String, Object>) f.get("stats");
            assertEquals(name, Math.sqrt(sum / odo.length), dbl(s, "odometryRmsErrorIn"), 1e-4);
            assertEquals(name, max, dbl(s, "odometryMaxErrorIn"), 1e-4);
            assertEquals(name, last, dbl(s, "odometryFinalErrorIn"), 1e-4);
            assertEquals(name, Math.abs(wrap(odo[n][3] - truth[n][3])), dbl(s, "odometryFinalHeadingErrorRad"), 1e-4);
            assertEquals(name, odo.length, lng(s, "loops"));
            assertEquals(name, vision(f).size(), lng(s, "visionFrames"));
        }
    }

    // ------------------------------------------------------------------------------------------------ meaning

    @Test
    public void driftAndBumpLeaveOdometryWrongEnoughToMatter() throws IOException {
        @SuppressWarnings("unchecked")
        Map<String, Object> drift = (Map<String, Object>) load("drift").get("stats");
        assertTrue("drift should end several inches off", dbl(drift, "odometryFinalErrorIn") > 5);
        @SuppressWarnings("unchecked")
        Map<String, Object> bump = (Map<String, Object>) load("bump").get("stats");
        assertTrue("the bump should leave odometry about 11 in off", dbl(bump, "odometryFinalErrorIn") > 10);
        Map<String, Object> truth = load("truth");
        double[][] t = rows(truth, "truth");
        double[][] o = rows(truth, "odometry");
        for (int i = 0; i < t.length; i++) assertArrayEquals("truth fixture odometry is perfect", t[i], o[i], 0);
    }

    @Test
    public void latencyFixtureIsExactlyOneHundredMs() throws IOException {
        int n = 0;
        for (Map<String, Object> v : vision(load("latency"))) {
            long age = lng(v, "t") - lng(v, "capture");
            if ("STALE".equals(v.get("intent"))) {
                assertEquals(400000000L, age);
            } else {
                assertEquals(100000000L, age);
                n++;
            }
            assertNotNull("latency frames carry caller std devs", v.get("std"));
        }
        assertTrue(n > 40);
    }

    @Test
    public void pedroFtcVisionMatchesKineticFramesAndFailsUnconverted() throws IOException {
        Map<String, Object> f = load("pedro-ftc");
        assertEquals("pedro", f.get("frame"));
        assertEquals("ftc", f.get("visionFrame"));
        double[][] truth = rows(f, "truth");
        int checked = 0;
        for (Map<String, Object> v : vision(f)) {
            if (!"ACCEPTED".equals(v.get("intent"))) continue;
            double x = dbl(v, "x"), y = dbl(v, "y"), h = dbl(v, "heading");
            double[] p = KineticFrames.toPedro("ftc", 144, x, y);
            double hp = Math.toRadians(KineticFrames.rotationToPedro("ftc", Math.toDegrees(h)));
            double[] tr = interp(truth, lng(v, "capture"));
            assertTrue("converted x near truth", Math.abs(p[0] - tr[1]) < 2.5);
            assertTrue("converted y near truth", Math.abs(p[1] - tr[2]) < 2.5);
            assertTrue("converted heading near truth", Math.abs(wrap(hp - tr[3])) < 0.05);
            // unconverted, the FTC numbers read as pedro would be out of the field (bounds 0..144, margin 6)
            assertTrue("unconverted would be out of field", x < -7 || y < -7);
            checked++;
        }
        assertTrue(checked > 80);
    }

    /** The validator: every frame with an intent fails exactly that gate (with a margin) and passes the rest. */
    @Test
    public void intentsHoldUnderTheGates() throws IOException {
        List<String> problems = new ArrayList<String>();
        for (String name : VisionFixtureGen.FIXTURES) check(name, load(name), problems);
        if (!problems.isEmpty()) {
            StringBuilder sb = new StringBuilder(problems.size() + " intent problems:");
            for (int i = 0; i < Math.min(40, problems.size()); i++) sb.append("\n  ").append(problems.get(i));
            fail(sb.toString());
        }
    }

    @SuppressWarnings("unchecked")
    static void check(String name, Map<String, Object> f, List<String> problems) {
        Map<String, Object> g = (Map<String, Object>) f.get("gates");
        double bufferS = dbl(g, "bufferSeconds");
        double maxAgeMs = dbl(g, "maxAgeMs");
        double maxRange = dbl(g, "maxRangeIn");
        double maxJump = dbl(g, "maxJumpIn");
        int recover = (int) lng(g, "recoverFrames");
        double maxSpin = dbl(g, "maxSpinDegPerSec");
        double maxSpeed = dbl(g, "maxSpeedInPerSec");
        double minArea = dbl(g, "minArea");
        double minInterval = dbl(g, "minIntervalMs");
        Set<Long> allowed = null;
        if (g.get("allowedTags") != null) {
            allowed = new LinkedHashSet<Long>();
            for (Object o : list(g.get("allowedTags"))) allowed.add(((Number) o).longValue());
        }
        double[] bounds = g.get("fieldBounds") == null ? null : nums(g.get("fieldBounds"));
        String frame = (String) f.get("frame");
        String visionFrame = (String) f.get("visionFrame");
        double[][] odo = rows(f, "odometry");
        List<Map<String, Object>> frames = vision(f);
        int ring = (int) Math.round(100 * bufferS);
        double maxAcceptedCapture = Double.NEGATIVE_INFINITY;
        for (int i = 0; i < frames.size(); i++) {
            Map<String, Object> v = frames.get(i);
            String intent = (String) v.get("intent");
            if (intent == null) {
                maxAcceptedCapture = Math.max(maxAcceptedCapture, lng(v, "capture"));
                continue;
            }
            String where = name + " frame " + i + " (" + intent + ")";
            long t = lng(v, "t");
            long c = lng(v, "capture");
            double ageMs = (t - c) / 1e6;
            int tagCount = (int) lng(v, "tagCount");
            double range = dbl(v, "rangeIn");
            double area = dbl(v, "area");
            boolean enabled = Boolean.TRUE.equals(v.get("enabled"));
            double[] pose = odomFrame(visionFrame, frame, dbl(v, "x"), dbl(v, "y"), dbl(v, "heading"));
            double[] atCapture = interp(odo, c);
            double jump = Math.hypot(pose[0] - atCapture[1], pose[1] - atCapture[2]);
            boolean want;

            want = "NO_TAGS".equals(intent);
            expect(problems, where, "NO_TAGS", want, tagCount == 0, tagCount >= 1);

            want = "STALE".equals(intent);
            expect(problems, where, "STALE", want, ageMs > maxAgeMs + 20, ageMs < maxAgeMs - 20);

            want = "TOO_OLD_FOR_BUFFER".equals(intent);
            int arrivalIdx = indexOf(odo, t);
            boolean beyondRing = arrivalIdx - ring < 0 ? c < odo[0][0] : c < odo[arrivalIdx - ring][0];
            expect(problems, where, "TOO_OLD_FOR_BUFFER", want, ageMs > bufferS * 1000 + 50 && beyondRing,
                    ageMs < bufferS * 1000 - 50 && c > odo[0][0]);

            want = "OUT_OF_ORDER".equals(intent);
            boolean prevAccepted = i > 0 && "ACCEPTED".equals(frames.get(i - 1).get("intent"));
            expect(problems, where, "OUT_OF_ORDER", want, prevAccepted && c < maxAcceptedCapture,
                    c > maxAcceptedCapture);

            want = "JUMP".equals(intent);
            boolean recovering = jump >= maxJump - 1 && "ACCEPTED".equals(intent) && recovers(frames, i,
                    3 * recover, maxJump, visionFrame, frame); // the robot drives: three times the frames
            expect(problems, where, "JUMP", want, jump > maxJump + 1, jump < maxJump - 1 || recovering);

            want = "SPINNING".equals(intent);
            double spinC = Math.abs(rate(odo, c)[1]), spinT = Math.abs(rate(odo, t)[1]);
            expect(problems, where, "SPINNING", want, Math.min(spinC, spinT) > maxSpin * 1.2,
                    Math.max(spinC, spinT) < maxSpin * 0.8);

            if (maxSpeed > 0 || "MOVING".equals(intent)) {
                want = "MOVING".equals(intent);
                double vC = rate(odo, c)[0], vT = rate(odo, t)[0];
                expect(problems, where, "MOVING", want, maxSpeed > 0 && Math.min(vC, vT) > maxSpeed * 1.2,
                        Math.max(vC, vT) < maxSpeed * 0.8);
            }

            if (minArea > 0 || "LOW_AREA".equals(intent)) {
                want = "LOW_AREA".equals(intent);
                expect(problems, where, "LOW_AREA", want, minArea > 0 && area < minArea * 0.8, area > minArea * 1.2);
            }

            boolean stray = false;
            if (allowed != null) {
                for (Object o : list(v.get("tags"))) stray |= !allowed.contains(((Number) o).longValue());
            }
            expect(problems, where, "TAG_NOT_ALLOWED", "TAG_NOT_ALLOWED".equals(intent), stray, !stray);

            want = "HIGH_STDDEV".equals(intent);
            expect(problems, where, "HIGH_STDDEV", want, tagCount == 1 && range > maxRange + 5,
                    tagCount != 1 || range < maxRange - 5);

            if (bounds != null || "OUT_OF_FIELD".equals(intent)) {
                want = "OUT_OF_FIELD".equals(intent);
                double[] ftc = odomFrame(frame, "ftc", pose[0], pose[1], 0);
                double over = bounds == null ? -1 : Math.max(Math.abs(ftc[0]) - bounds[0] - bounds[2],
                        Math.abs(ftc[1]) - bounds[1] - bounds[2]);
                expect(problems, where, "OUT_OF_FIELD", want, bounds != null && over > 1, over < -1);
            }

            if (minInterval > 0 || "RATE_LIMIT".equals(intent)) {
                want = "RATE_LIMIT".equals(intent);
                Map<String, Object> p = i > 0 ? frames.get(i - 1) : null;
                double dt = p == null ? 1e9 : (t - lng(p, "t")) / 1e6;
                double dc = p == null ? 1e9 : (c - lng(p, "capture")) / 1e6;
                boolean prevOk = p != null && "ACCEPTED".equals(p.get("intent"));
                expect(problems, where, "RATE_LIMIT", want,
                        minInterval > 0 && prevOk && Math.max(dt, dc) < minInterval - 10,
                        Math.min(dt, dc) > minInterval + 10);
            }

            expect(problems, where, "DISABLED", "DISABLED".equals(intent), !enabled, enabled);

            if ("ACCEPTED".equals(intent)) maxAcceptedCapture = Math.max(maxAcceptedCapture, c);
        }
    }

    /** A JUMP recovery: the previous {@code n} frames are JUMP and each agrees with the next within maxJumpIn. */
    static boolean recovers(List<Map<String, Object>> frames, int i, int n, double maxJump, String visionFrame,
            String frame) {
        if (i < n) return false;
        for (int j = i - n; j <= i; j++) {
            if (j < i && !"JUMP".equals(frames.get(j).get("intent"))) return false;
            if (j > i - n) {
                double[] a = odomFrame(visionFrame, frame, dbl(frames.get(j - 1), "x"), dbl(frames.get(j - 1), "y"), 0);
                double[] b = odomFrame(visionFrame, frame, dbl(frames.get(j), "x"), dbl(frames.get(j), "y"), 0);
                if (Math.hypot(a[0] - b[0], a[1] - b[1]) > maxJump - 1) return false;
            }
        }
        return true;
    }

    /** {@code fails} must hold for the frame built for this gate, {@code passes} for every other frame. */
    static void expect(List<String> problems, String where, String gate, boolean built, boolean fails,
            boolean passes) {
        if (built && !fails) problems.add(where + ": does not clearly fail " + gate);
        if (!built && !passes) problems.add(where + ": does not clearly pass " + gate);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    static int reasonIndex(String s) {
        return Arrays.asList(VisionFixtureGen.REASONS).indexOf(s);
    }

    /** A pose in frame {@code from} as frame {@code to} (independent of the generator; checked against KineticFrames). */
    static double[] odomFrame(String from, String to, double x, double y, double h) {
        if (KineticFrames.sameFrame(from, to)) return new double[]{x, y, h};
        double[] p = KineticFrames.convertPoint(from, to, 144, x, y);
        double hd = KineticFrames.convertRotation(from, to, Math.toDegrees(h));
        return new double[]{p[0], p[1], Math.toRadians(hd)};
    }

    static int indexOf(double[][] rows, long t) {
        for (int i = 0; i < rows.length; i++) {
            if ((long) rows[i][0] == t) return i;
        }
        return -1;
    }

    /** Linear interpolation of {t, x, y, heading} rows at a time (heading on the short way), clamped at the ends. */
    static double[] interp(double[][] rows, double t) {
        if (t <= rows[0][0]) return rows[0].clone();
        if (t >= rows[rows.length - 1][0]) return rows[rows.length - 1].clone();
        int i = 1;
        while (rows[i][0] < t) i++;
        double[] a = rows[i - 1], b = rows[i];
        double u = (t - a[0]) / (b[0] - a[0]);
        return new double[]{t, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + wrap(b[3] - a[3]) * u};
    }

    /** {speed in/s, heading rate deg/s} from the rows over 50 ms either side of a time. */
    static double[] rate(double[][] rows, double t) {
        double[] a = interp(rows, t - 50e6);
        double[] b = interp(rows, t + 50e6);
        double dt = (b[0] - a[0]) / 1e9;
        if (dt <= 0) return new double[]{0, 0};
        return new double[]{Math.hypot(b[1] - a[1], b[2] - a[2]) / dt, Math.toDegrees(wrap(b[3] - a[3])) / dt};
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a < -Math.PI) a += 2 * Math.PI;
        return a;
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

    static double dbl(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).doubleValue();
    }

    static long lng(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).longValue();
    }
}
