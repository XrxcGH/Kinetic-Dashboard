package com.kinetic;

import com.kinetic.auto.AutoFixtureGen;
import com.kinetic.auto.KineticFrames;
import com.kinetic.core.Json;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.kinetic.KineticPoseEstimatorTest.FIXTURES;
import static com.kinetic.KineticPoseEstimatorTest.configure;
import static com.kinetic.KineticPoseEstimatorTest.dbl;
import static com.kinetic.KineticPoseEstimatorTest.ints;
import static com.kinetic.KineticPoseEstimatorTest.lng;
import static com.kinetic.KineticPoseEstimatorTest.load;
import static com.kinetic.KineticPoseEstimatorTest.nums;
import static com.kinetic.KineticPoseEstimatorTest.rows;
import static com.kinetic.KineticPoseEstimatorTest.vision;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The Java side of the TypeScript port's parity test (item 11 S36, VISION-TOOLS-SPEC §3.4 and §9 V30, PS3 amendment
 * R40). It replays the nine vision fixtures through KineticPoseEstimator in SHADOW, and in APPLY with a team that calls
 * setPose(fused) on every correction, and compares the result with robot/test/fixtures/vision/parity-expected.json,
 * the only copy: app/tests/vision/poseFusion.test.mjs replays the same fixtures through app/src/tuning/poseFusion.ts
 * and must match it (exact reason codes, values within 1e-6).
 *
 * <p>Per SHADOW frame the file also holds the R40 innovation (vision minus the fused pose at capture time) and d²
 * (the sum of e² / (q + r) over x, y, and heading, with the estimator's own q and r), for frames that reach the JUMP
 * check. The estimator does not publish them, so this test works them out from its public state and the replayed rows,
 * and checks them against the estimator: an accepted frame moves the fused pose by gain(q, r) x e on each axis.
 *
 * <p>After a change to the estimator math, regenerate the file (then update the TypeScript port to match):
 * <pre>
 *   powershell robot\test\run-tests.ps1
 *   java -cp robot/test/out com.kinetic.KineticPoseEstimatorParityTest robot/test/fixtures/vision
 * </pre>
 */
public class KineticPoseEstimatorParityTest {
    static final String FILE = "parity-expected.json";
    static final int FORMAT_VERSION = 1;
    /** Values are written with this many decimals; the comparison allows half a unit in the last place and more. */
    static final double SCALE = 1e8;
    static final double TOLERANCE = 1e-7;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        Kinetic.competitionMode(false);
    }

    @After
    public void tearDown() {
        KineticTestSupport.reset();
    }

    // ------------------------------------------------------------------------------------------------ tests

    @Test
    public void expectedFileMatchesTheJavaEstimator() throws IOException {
        File f = new File(KineticPoseEstimatorTest.fixtureDir(), FILE);
        assertTrue(FILE + " is missing; regenerate it (see this class)", f.isFile());
        Object expected = Json.parse(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        Object actual = Json.parse(AutoFixtureGen.pretty(generate()));
        compare(FILE, expected, actual);
    }

    @Test
    public void innovationMatchesTheCorrectionOfEveryAcceptedFrame() throws IOException {
        int checked = 0;
        for (String name : FIXTURES) {
            Map<String, Object> f = load(name);
            Run run = run(f, KineticPoseEstimator.SHADOW, false);
            for (int i = 0; i < run.decisions.length; i++) {
                if (run.decisions[i] != KineticPoseEstimator.ACCEPTED) continue;
                double[] e = run.innovation[i], q = run.q[i], r = run.r[i], moved = run.moved[i];
                for (int k = 0; k < 3; k++) {
                    double want = KineticPoseEstimator.gain(q[k], r[k]) * e[k];
                    assertEquals(name + " frame " + i + " axis " + k, want, moved[k], 1e-9);
                }
                checked++;
            }
        }
        assertTrue("accepted frames checked: " + checked, checked > 400);
    }

    @Test
    public void everyFixtureIsInTheFile() throws IOException {
        Map<String, Object> gen = generate();
        @SuppressWarnings("unchecked")
        Map<String, Object> fixtures = (Map<String, Object>) gen.get("fixtures");
        for (String name : FIXTURES) assertNotNull(name, fixtures.get(name));
        assertEquals(1 + 3600.0 / 46500.0, ((Number) gen.get("distanceFactor60")).doubleValue(), 1e-12);
    }

    // ------------------------------------------------------------------------------------------------ generation

    /** The file's content: format, the distance factor at 60 in, and per fixture the SHADOW and APPLY replays. */
    static Map<String, Object> generate() throws IOException {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("formatVersion", (long) FORMAT_VERSION);
        out.put("description", "KineticPoseEstimator on every fixture, for the TypeScript port's parity test "
                + "(app/tests/vision/poseFusion.test.mjs). shadow: SHADOW replay. apply: APPLY with a team that calls "
                + "setPose(fused) when correctedThisLoop() is true. decisions: one reason code per vision frame. fused: "
                + "[x, y, heading] after each odometry row. innovation and d2: per frame that reaches the JUMP check "
                + "(else null). counts: frames per reason.");
        out.put("generator", "robot/test/com/kinetic/KineticPoseEstimatorParityTest.java");
        out.put("distanceFactor60", new KineticPoseEstimator("Fused").distanceFactor(60));
        Map<String, Object> fixtures = new LinkedHashMap<String, Object>();
        for (String name : FIXTURES) {
            Map<String, Object> f = load(name);
            Map<String, Object> one = new LinkedHashMap<String, Object>();
            one.put("shadow", json(run(f, KineticPoseEstimator.SHADOW, false), true));
            one.put("apply", json(run(f, KineticPoseEstimator.APPLY, true), false));
            fixtures.put(name, one);
        }
        out.put("fixtures", fixtures);
        return out;
    }

    static Map<String, Object> json(Run run, boolean withInnovation) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        List<Object> decisions = new ArrayList<Object>();
        for (int d : run.decisions) decisions.add((long) d);
        m.put("decisions", decisions);
        List<Object> counts = new ArrayList<Object>();
        for (int i = 0; i < KineticPoseEstimatorTest.REASONS.length; i++) counts.add(run.est.count(i));
        m.put("counts", counts);
        if (withInnovation) {
            List<Object> inn = new ArrayList<Object>(), d2 = new ArrayList<Object>();
            for (int i = 0; i < run.decisions.length; i++) {
                inn.add(run.innovation[i] == null ? null : r8(run.innovation[i]));
                d2.add(run.innovation[i] == null ? null : (Object) r8(run.d2[i]));
            }
            m.put("innovation", inn);
            m.put("d2", d2);
        }
        List<Object> fused = new ArrayList<Object>();
        for (double[] p : run.fused) fused.add(r8(p));
        m.put("fused", fused);
        return m;
    }

    /** One replay: decisions, fused pose per loop, and (SHADOW) the innovation, q, r, d², and movement per frame. */
    static final class Run {
        final KineticPoseEstimator est;
        final int[] decisions;
        final double[][] fused, innovation, q, r, moved;
        final double[] d2;

        Run(KineticPoseEstimator est, int frames, int loops) {
            this.est = est;
            decisions = new int[frames];
            fused = new double[loops][];
            innovation = new double[frames][];
            q = new double[frames][];
            r = new double[frames][];
            moved = new double[frames][];
            d2 = new double[frames];
        }
    }

    /**
     * Replays a fixture as KineticPoseEstimatorTest.replay does. In SHADOW it also works out each frame's innovation
     * before addVision, and keeps it when the decision is ACCEPTED or JUMP (the frames that reach the JUMP check).
     */
    static Run run(Map<String, Object> f, int mode, boolean teamApplies) {
        KineticPoseEstimator est = configure(new KineticPoseEstimator("Fused"), f, null).mode(mode);
        double[] start = nums(f.get("start"));
        est.reset(start[0], start[1], start[2]);
        double[][] odo = rows(f, "odometry");
        List<Map<String, Object>> frames = vision(f);
        Run run = new Run(est, frames.size(), odo.length);
        boolean shadow = mode == KineticPoseEstimator.SHADOW;
        String estFrame = (String) f.get("frame"), visFrame = (String) f.get("visionFrame");
        @SuppressWarnings("unchecked")
        Map<String, Object> g = (Map<String, Object>) f.get("gates");
        @SuppressWarnings("unchecked")
        Map<String, Object> w = (Map<String, Object>) f.get("weights");
        double s = g.get("fieldBounds") == null ? 144 : 2 * nums(g.get("fieldBounds"))[0];
        double[] odoStd = nums(w.get("odometryStdDevs")), visStd = nums(w.get("visionStdDevs"));
        double multiTagScale = dbl(w, "multiTagScale");
        long corrBase = (long) odo[0][0]; // reset, then the first odometry pose
        double sx = 0, sy = 0, sh = 0; // what the team applied to its localizer
        int next = 0;
        for (int i = 0; i < odo.length; i++) {
            long t = (long) odo[i][0];
            est.addOdometry(odo[i][1] + sx, odo[i][2] + sy, KineticPoseEstimator.wrap(odo[i][3] + sh), t);
            while (next < frames.size() && lng(frames.get(next), "t") == t) {
                Map<String, Object> v = frames.get(next);
                est.enabled(Boolean.TRUE.equals(v.get("enabled")));
                est.visionTags(ints(v.get("tags")), (int) lng(v, "tagCount"));
                long c = lng(v, "capture");
                int tc = (int) lng(v, "tagCount");
                double vx = dbl(v, "x"), vy = dbl(v, "y"), vh = dbl(v, "heading"), range = dbl(v, "rangeIn");
                double[] before = {est.x(), est.y(), est.heading()};
                if (shadow) {
                    // vision in the estimator's frame (KineticPoseEstimator step 2)
                    double[] p = {vx, vy};
                    double h = vh;
                    if (!KineticFrames.sameFrame(visFrame, estFrame)) {
                        double[] pp = KineticFrames.toPedro(visFrame, s, vx, vy);
                        p = KineticFrames.fromPedro(estFrame, s, pp[0], pp[1]);
                        double hp = KineticFrames.isFtc(visFrame) ? vh - Math.PI / 2 : vh;
                        h = KineticFrames.isFtc(estFrame) ? hp + Math.PI / 2 : hp;
                    }
                    // the fused pose at capture: odometry interpolated at the capture plus today's offset
                    double[] at = interpolate(odo, i, Math.min(c, t));
                    double fx = at[0] + (before[0] - odo[i][1]), fy = at[1] + (before[1] - odo[i][2]);
                    double fh = KineticPoseEstimator.wrap(at[2]
                            + KineticPoseEstimator.wrap(before[2] - KineticPoseEstimator.wrap(odo[i][3])));
                    double[] e = {p[0] - fx, p[1] - fy, KineticPoseEstimator.wrap(KineticPoseEstimator.wrap(h) - fh)};
                    double grow = 1 + Math.max(0, c - corrBase) / 1e9;
                    double[] std;
                    if (v.get("std") != null) {
                        std = nums(v.get("std"));
                    } else {
                        double k = est.distanceFactor(range) * (tc >= 2 ? multiTagScale : 1);
                        std = new double[]{visStd[0] * k, visStd[1] * k, visStd[2] * k};
                    }
                    double[] q = new double[3], r = new double[3];
                    double d2 = 0;
                    for (int a = 0; a < 3; a++) {
                        q[a] = odoStd[a] * odoStd[a] * grow;
                        r[a] = std[a] * std[a];
                        d2 += e[a] * e[a] / (q[a] + r[a]);
                    }
                    run.innovation[next] = e;
                    run.q[next] = q;
                    run.r[next] = r;
                    run.d2[next] = d2;
                }
                int d;
                if (v.get("std") == null) {
                    d = est.addVision(vx, vy, vh, c, tc, range, dbl(v, "area"));
                } else {
                    double[] st = nums(v.get("std"));
                    d = est.addVision(vx, vy, vh, c, tc, range, dbl(v, "area"), st[0], st[1], st[2]);
                }
                run.decisions[next] = d;
                if (d == KineticPoseEstimator.ACCEPTED) corrBase = c;
                if (d != KineticPoseEstimator.ACCEPTED && d != KineticPoseEstimator.JUMP) {
                    run.innovation[next] = null;
                } else if (shadow) {
                    run.moved[next] = new double[]{est.x() - before[0], est.y() - before[1],
                            KineticPoseEstimator.wrap(est.heading() - before[2])};
                }
                next++;
            }
            if (teamApplies && est.correctedThisLoop()) {
                double lx = odo[i][1] + sx, ly = odo[i][2] + sy, lh = odo[i][3] + sh;
                sx += est.x() - lx;
                sy += est.y() - ly;
                sh += KineticPoseEstimator.wrap(est.heading() - lh);
            }
            run.fused[i] = new double[]{est.x(), est.y(), est.heading()};
        }
        // no JUnit call here: main() regenerates the file with only robot/test/out on the class path
        if (next != frames.size()) {
            throw new IllegalStateException("replayed " + next + " of " + frames.size() + " frames");
        }
        return run;
    }

    /**
     * The odometry pose at time t from rows 0..newest, as the estimator's ring buffer interpolates it (SHADOW: the
     * buffer holds the rows as given, headings wrapped). The fixtures never ask for a time before the buffer.
     */
    static double[] interpolate(double[][] odo, int newest, long t) {
        if (t >= (long) odo[newest][0]) {
            return new double[]{odo[newest][1], odo[newest][2], KineticPoseEstimator.wrap(odo[newest][3])};
        }
        for (int i = newest; i > 0; i--) {
            int j = i - 1;
            long tj = (long) odo[j][0], ti = (long) odo[i][0];
            if (tj <= t) {
                double u = (double) (t - tj) / (double) (ti - tj);
                double hj = KineticPoseEstimator.wrap(odo[j][3]), hi = KineticPoseEstimator.wrap(odo[i][3]);
                return new double[]{odo[j][1] + (odo[i][1] - odo[j][1]) * u, odo[j][2] + (odo[i][2] - odo[j][2]) * u,
                        KineticPoseEstimator.wrap(hj + KineticPoseEstimator.wrap(hi - hj) * u)};
            }
        }
        return new double[]{odo[0][1], odo[0][2], KineticPoseEstimator.wrap(odo[0][3])};
    }

    // ------------------------------------------------------------------------------------------------ numbers

    static double r8(double v) {
        double r = Math.rint(v * SCALE) / SCALE;
        return r == 0 ? 0 : r; // no -0
    }

    static List<Object> r8(double[] v) {
        List<Object> out = new ArrayList<Object>(v.length);
        for (double d : v) out.add(r8(d));
        return out;
    }

    @SuppressWarnings("unchecked")
    static void compare(String where, Object expected, Object actual) {
        if (expected instanceof Number && actual instanceof Number) {
            double b = ((Number) expected).doubleValue(), a = ((Number) actual).doubleValue();
            if (!(Math.abs(a - b) <= TOLERANCE * Math.max(1, Math.abs(b)))) {
                fail(where + ": expected " + b + " but got " + a + "; regenerate " + FILE + " (see this class)");
            }
            return;
        }
        if (expected instanceof Map && actual instanceof Map) {
            Map<String, Object> me = (Map<String, Object>) expected, ma = (Map<String, Object>) actual;
            assertEquals(where + " keys", me.keySet(), ma.keySet());
            for (Map.Entry<String, Object> e : me.entrySet()) compare(where + "." + e.getKey(), e.getValue(),
                    ma.get(e.getKey()));
            return;
        }
        if (expected instanceof List && actual instanceof List) {
            List<Object> le = (List<Object>) expected, la = (List<Object>) actual;
            assertEquals(where + " length", le.size(), la.size());
            for (int i = 0; i < le.size(); i++) compare(where + "[" + i + "]", le.get(i), la.get(i));
            return;
        }
        assertEquals(where, expected, actual);
    }

    // ------------------------------------------------------------------------------------------------ main

    /** Writes parity-expected.json into args[0] (robot/test/fixtures/vision). */
    public static void main(String[] args) throws IOException {
        if (args.length != 1) {
            System.err.println("Usage: KineticPoseEstimatorParityTest <robot/test/fixtures/vision>");
            System.exit(2);
        }
        KineticTestSupport.reset();
        File out = new File(args[0], FILE);
        Files.write(out.toPath(), AutoFixtureGen.pretty(generate()).getBytes(StandardCharsets.UTF_8));
        System.out.println("Wrote " + out);
    }
}
