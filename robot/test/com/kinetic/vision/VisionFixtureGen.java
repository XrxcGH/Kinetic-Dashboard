package com.kinetic.vision;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * Writes the synthetic pose-estimator fixtures. Not a test (the JUnit
 * runner only picks *Test).
 * <pre>
 *   powershell robot\test\run-tests.ps1          (compiles everything into robot/test/out)
 *   java -cp robot/test/out com.kinetic.vision.VisionFixtureGen robot/test/fixtures/vision
 * </pre>
 * The files in robot/test/fixtures/vision are the only copy: the Java estimator tests and the app's TypeScript parity
 * test read that folder. Every stream comes from a fixed seed, uses StrictMath, and prints numbers with a fixed
 * formatter, so a run rewrites the files byte for byte. VisionFixturesTest checks that, and checks that every frame's
 * intent holds under its fixture's gates.
 * <p>
 * Units: inches, radians (CCW-positive, wrapped to -pi..pi), and nanoseconds (a nanoTime-like clock that starts at
 * {@link #T0_NS}). Synthetic data only: no team code, no measured field CAD, and generic tag ids 1 to 8.
 */
public final class VisionFixtureGen {
    private VisionFixtureGen() {
    }

    static final Charset UTF8 = StandardCharsets.UTF_8;

    public static final int FORMAT_VERSION = 1;
    /** Fixture names; each is written as NAME.json. */
    public static final String[] FIXTURES = {"truth", "drift", "latency", "bump", "spin", "out-of-order",
            "out-of-field", "pedro-ftc", "gates"};
    /** Decision names; the index is the KineticPoseEstimator constant (ACCEPTED = 0 ... DISABLED = 13). */
    public static final String[] REASONS = {"ACCEPTED", "NO_TAGS", "STALE", "TOO_OLD_FOR_BUFFER", "OUT_OF_ORDER",
            "JUMP", "SPINNING", "MOVING", "LOW_AREA", "TAG_NOT_ALLOWED", "HIGH_STDDEV", "OUT_OF_FIELD", "RATE_LIMIT",
            "DISABLED"};
    /** Columns of the truth and odometry rows. */
    public static final String[] COLUMNS = {"tNs", "xIn", "yIn", "headingRad"};
    /** Clock of the first odometry row. */
    public static final long T0_NS = 5000000000L;
    /** Loop period (50 Hz); each later loop time moves by up to {@link #JITTER_US} either way. */
    public static final long TICK_NS = 20000000L;
    static final int JITTER_US = 2000;
    public static final double FIELD_IN = 144;
    /** The spec's distance scale (PhotonVision's 30 m² heuristic in square inches). */
    static final double KD_IN2 = 46500;
    /** Synthetic tag layout in pedro inches: ids 1 to 8, two on each wall. Not an official layout. */
    static final double[][] TAGS = {{48, 144}, {96, 144}, {144, 96}, {144, 48}, {96, 0}, {48, 0}, {0, 48}, {0, 96}};
    /** A tag id outside the layout, for TAG_NOT_ALLOWED. */
    static final int STRAY_TAG = 11;

    // ------------------------------------------------------------------------------------------------ generate

    /** Every fixture file name and its exact text, in {@link #FIXTURES} order. */
    public static Map<String, String> generate() {
        Map<String, String> out = new LinkedHashMap<String, String>();
        for (String name : FIXTURES) out.put(name + ".json", generate(name));
        return out;
    }

    /** The exact text of one fixture. */
    public static String generate(String name) {
        Fx f;
        if ("truth".equals(name)) f = truth();
        else if ("drift".equals(name)) f = drift();
        else if ("latency".equals(name)) f = latency();
        else if ("bump".equals(name)) f = bump();
        else if ("spin".equals(name)) f = spin();
        else if ("out-of-order".equals(name)) f = outOfOrder();
        else if ("out-of-field".equals(name)) f = outOfField();
        else if ("pedro-ftc".equals(name)) f = pedroFtc();
        else if ("gates".equals(name)) f = gates();
        else throw new IllegalArgumentException("unknown fixture " + name);
        return write(f.toJson());
    }

    // ------------------------------------------------------------------------------------------------ fixtures

    static Fx truth() {
        Fx f = new Fx("truth", 7101, "Perfect odometry and vision with small noise on a slow loop. Every frame is inside "
                + "every gate, so every decision is ACCEPTED and the fused pose stays on the truth.");
        f.path = new Ellipse(72, 72, 36, 28, 0.6, 0);
        f.durationS = 4;
        f.build();
        for (int k = 15; k < f.t.length; k += 3) f.add(f.frame(k, 30, "ACCEPTED"));
        return f;
    }

    static Fx drift() {
        Fx f = new Fx("drift", 7102, "Odometry that drifts (5% scale, 1% heading scale, and 0.025 rad/s heading drift) on a "
                + "loop, with vision at 12.5 Hz. Every frame is ACCEPTED; the fused error should stay under the "
                + "odometry-only error in stats.");
        f.path = new Ellipse(72, 72, 40, 30, 0.8, 0);
        f.durationS = 10;
        f.translationScale = 0.05;
        f.headingScale = 0.01;
        f.headingDrift = 0.025;
        f.gates.put("maxJumpIn", 24.0);
        f.build();
        for (int k = 15; k < f.t.length; k += 4) f.add(f.frame(k, 40 + 10 * f.noise.nextDouble(), "ACCEPTED"));
        return f;
    }

    static Fx latency() {
        Fx f = new Fx("latency", 7103, "Vision with exactly 100 ms latency while the robot drives a loop at about 40 in/s "
                + "from a start pose that is 2.8 in off. Frames carry caller std devs (the ten-argument addVision). "
                + "After a 760 ms gap with no frames, two frames are 400 ms old (STALE).");
        f.path = new Ellipse(72, 72, 45, 35, 1.0, 0);
        f.durationS = 5;
        f.startOffset = new double[]{2, -2, 0};
        f.withStd = true;
        f.build();
        int k = 15;
        for (; f.sec(f.t[k]) < 3.0; k += 3) f.add(f.frame(k, 100, "ACCEPTED"));
        k += 35;
        f.add(f.frame(k, 400, "STALE"));
        k += 6;
        f.add(f.frame(k, 400, "STALE"));
        for (k += 6; k < f.t.length; k += 3) f.add(f.frame(k, 100, "ACCEPTED"));
        return f;
    }

    static Fx bump() {
        Fx f = new Fx("bump", 7104, "The robot is bumped 11.3 in and 0.2 rad at 3.0 s and the odometry does not see it. "
                + "The first nine frames after the bump are JUMP; they agree with each other while the robot drives, so "
                + "the tenth is ACCEPTED (recovery). Later frames have no intent while the fused pose settles.");
        f.path = new Keyframes(new double[][]{{0, 30, 36, 0.6}, {6, 110, 96, 0.6}});
        f.durationS = 6;
        f.bumpAtS = 3.0;
        f.bump = new double[]{8, -8, 0.2};
        f.translationScale = 0.01;
        f.gates.put("maxJumpIn", 6.0);
        f.gates.put("recoverFrames", 3L);
        f.build();
        int after = 0;
        for (int k = 15; k < f.t.length; k += 4) {
            double capture = f.sec(f.t[k]) - 0.040;
            String intent = "ACCEPTED";
            if (capture >= f.bumpAtS) {
                after++;
                intent = after <= 9 ? "JUMP" : after == 10 ? "ACCEPTED" : null; // moving: 3 x recoverFrames
            }
            f.add(f.frame(k, 40, intent));
        }
        return f;
    }

    static Fx spin() {
        Fx f = new Fx("spin", 7105, "The robot drives, stops, spins one full turn in place at 360 deg/s (crossing pi), "
                + "and drives on. Odometry heading has a 3% scale error. Frames inside the spin are SPINNING and "
                + "carry 0.15 rad of motion-blur heading error; frames near the start or end of the spin have no "
                + "intent.");
        double tau = 2 * StrictMath.PI;
        f.path = new Keyframes(new double[][]{{0, 30, 40, 0}, {1.5, 60, 40, 0}, {1.8, 60, 40, 0},
                {2.8, 60, 40, tau}, {3.1, 60, 40, tau}, {5.0, 60, 78, tau}});
        f.durationS = 5;
        f.translationScale = 0.01;
        f.headingScale = 0.03;
        f.build();
        double margin = 0.15;
        for (int k = 15; k < f.t.length; k += 4) {
            double arrival = f.sec(f.t[k]);
            double capture = arrival - 0.040;
            String intent;
            boolean inside = capture >= 1.8 + margin && arrival <= 2.8 - margin;
            if (inside) intent = "SPINNING";
            else if (arrival > 1.8 - margin && capture < 2.8 + margin) intent = null;
            else intent = "ACCEPTED";
            Map<String, Object> m = f.frame(k, 40, intent, inside ? 1.5 : 0.4, inside ? 0.15 : 0);
            f.add(m);
        }
        return f;
    }

    static Fx outOfOrder() {
        Fx f = new Fx("out-of-order", 7106, "Vision at 25 Hz with 60 to 80 ms latency. Three times a late frame captured "
                + "before the frame just accepted arrives one loop after it (OUT_OF_ORDER). After a 1.6 s gap, one "
                + "frame is 1.4 s old: inside maxAgeMs but older than the 0.5 s buffer (TOO_OLD_FOR_BUFFER).");
        f.path = new Keyframes(new double[][]{{0, 40, 40, 0}, {2.5, 100, 60, 0.4}, {5.0, 80, 100, 0.8}});
        f.durationS = 5;
        f.translationScale = 0.01;
        f.gates.put("bufferSeconds", 0.5);
        f.gates.put("maxAgeMs", 2000.0);
        f.build();
        int k = 15;
        while (k < 150) {
            if (k == 51 || k == 85 || k == 119) {
                f.add(f.frame(k, 60, "ACCEPTED"));
                f.add(f.frame(k + 1, 100, "OUT_OF_ORDER"));
            } else {
                f.add(f.frame(k, 60 + 20 * f.noise.nextDouble(), "ACCEPTED"));
            }
            k += 2;
        }
        k = 231;
        f.add(f.frame(k, 1400, "TOO_OLD_FOR_BUFFER"));
        for (k += 2; k < f.t.length; k += 2) f.add(f.frame(k, 60 + 20 * f.noise.nextDouble(), "ACCEPTED"));
        return f;
    }

    static Fx outOfField() {
        Fx f = new Fx("out-of-field", 7107, "FTC-frame odometry and vision while the robot drives along the +x wall. "
                + "Glitch frames put the robot past the wall or past the far corner (OUT_OF_FIELD); one frame at "
                + "x = 75 in is inside the 6 in margin and is ACCEPTED.");
        f.frame = "ftc";
        f.visionFrame = "ftc";
        double up = StrictMath.PI / 2;
        f.path = new Keyframes(new double[][]{{0, 63, -50, up}, {5.5, 63, 60, up}, {6.0, 63, 60, up}});
        f.durationS = 6;
        f.translationScale = 0.01;
        f.gates.put("maxJumpIn", 24.0);
        f.gates.put("fieldBounds", nums(72, 72, 6));
        f.build();
        int i = 0;
        for (int k = 15; k < f.t.length; k += 4, i++) {
            Map<String, Object> m;
            if (i == 8 || i == 9 || i == 20 || i == 21) {
                m = f.frame(k, 40, "OUT_OF_FIELD");
                m.put("x", r4(81.5 + StrictMath.abs(f.clampedGauss()) * 0.4));
            } else if (i == 14) {
                m = f.frame(k, 40, "ACCEPTED");
                m.put("x", 75.0);
            } else if (f.sec(f.t[k]) >= 5.8 && f.sec(f.t[k]) < 5.88) {
                m = f.frame(k, 40, "OUT_OF_FIELD");
                m.put("y", 79.5);
            } else {
                m = f.frame(k, 40, "ACCEPTED");
            }
            f.add(m);
        }
        return f;
    }

    static Fx pedroFtc() {
        Fx f = new Fx("pedro-ftc", 7108, "Pedro-frame odometry (2% scale, 0.015 rad/s heading drift, start pose 3.6 in "
                + "off) with FTC-frame vision, in the quarter of the field where FTC coordinates are negative. Each "
                + "vision pose must be converted to pedro before any gate: unconverted, every frame would be out of "
                + "field. The last glitch frame is past the wall in both frames (OUT_OF_FIELD).");
        f.frame = "pedro";
        f.visionFrame = "ftc";
        f.path = new Keyframes(new double[][]{{0, 40, 96, 0}, {2.5, 60, 120, 0.5}, {5.0, 36, 124, 1.2},
                {7.0, 56, 134, StrictMath.PI / 2}, {8.0, 56, 134, StrictMath.PI / 2}});
        f.durationS = 8;
        f.startOffset = new double[]{3, -2, 0.05};
        f.translationScale = 0.02;
        f.headingDrift = 0.015;
        f.gates.put("maxJumpIn", 30.0);
        f.gates.put("fieldBounds", nums(72, 72, 6));
        f.build();
        for (int k = 15; k < f.t.length; k += 4) {
            double s = f.sec(f.t[k]);
            if (s >= 7.6 && s < 7.68) {
                Map<String, Object> m = f.frame(k, 50, "OUT_OF_FIELD");
                m.put("x", -80.0);
                f.add(m);
            } else {
                f.add(f.frame(k, 50, "ACCEPTED"));
            }
        }
        return f;
    }

    static Fx gates() {
        Fx f = new Fx("gates", 7109, "Every threshold gate on (maxSpeedInPerSec, minArea, allowedTags, minIntervalMs, "
                + "maxRangeIn, and maxAgeMs), vision at 8 Hz. Pairs of frames each fail one gate (NO_TAGS, LOW_AREA, "
                + "TAG_NOT_ALLOWED, HIGH_STDDEV, DISABLED, RATE_LIMIT, and STALE) between ACCEPTED frames, then a "
                + "60 in/s dash is MOVING.");
        f.path = new Keyframes(new double[][]{{0, 36, 36, 0}, {5.0, 36, 111, 0}, {7.0, 90, 111, 0.5},
                {7.5, 90, 111, 0.5}, {8.7, 90, 39, 0.5}, {10.0, 90, 39, 0.5}});
        f.durationS = 10;
        f.gates.put("maxSpeedInPerSec", 40.0);
        f.gates.put("minArea", 0.1);
        List<Object> allowed = new ArrayList<Object>();
        for (int id = 1; id <= TAGS.length; id++) allowed.add((long) id);
        f.gates.put("allowedTags", allowed);
        f.gates.put("minIntervalMs", 100.0);
        f.build();
        double lat = 50;
        int k = 15;
        k = f.run(k, 4, lat);
        String[] pairs = {"NO_TAGS", "LOW_AREA", "TAG_NOT_ALLOWED", "HIGH_STDDEV", "DISABLED"};
        for (String reason : pairs) {
            for (int j = 0; j < 2; j++, k += 6) {
                Map<String, Object> m = f.frame(k, lat, reason);
                if ("NO_TAGS".equals(reason)) {
                    m.put("tagCount", 0L);
                    m.put("tags", new ArrayList<Object>());
                } else if ("LOW_AREA".equals(reason)) {
                    m.put("area", 0.04);
                } else if ("TAG_NOT_ALLOWED".equals(reason)) {
                    m.put("tagCount", 1L);
                    m.put("tags", longs(STRAY_TAG));
                } else if ("HIGH_STDDEV".equals(reason)) {
                    m.put("tagCount", 1L);
                    m.put("tags", longs(f.farthestTag(k)));
                    m.put("rangeIn", 140.0);
                    m.put("area", 0.2);
                } else {
                    m.put("enabled", Boolean.FALSE);
                }
                f.add(m);
            }
            k = f.run(k, 2, lat);
        }
        for (int j = 0; j < 2; j++) {
            f.add(f.frame(k, lat, "ACCEPTED"));
            f.add(f.frame(k + 2, lat, "RATE_LIMIT"));
            k += 12;
            k = f.run(k, 2, lat);
        }
        k += 35;
        for (int j = 0; j < 2; j++, k += 6) f.add(f.frame(k, 400, "STALE"));
        double dashStart = 7.5, dashEnd = 8.7, margin = 0.2;
        for (; k < f.t.length; k += 6) {
            double arrival = f.sec(f.t[k]);
            double capture = arrival - lat / 1000;
            String intent;
            if (capture >= dashStart + margin && arrival <= dashEnd - margin) intent = "MOVING";
            else if (arrival > dashStart - margin && capture < dashEnd + margin) intent = null;
            else intent = "ACCEPTED";
            f.add(f.frame(k, lat, intent));
        }
        return f;
    }

    // ------------------------------------------------------------------------------------------------ fixture model

    static Map<String, Object> defaultGates() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("bufferSeconds", 1.5);
        m.put("maxAgeMs", 250.0);
        m.put("maxRangeIn", 120.0);
        m.put("maxJumpIn", 12.0);
        m.put("recoverFrames", 3L);
        m.put("maxSpinDegPerSec", 180.0);
        m.put("maxSpeedInPerSec", 0.0);
        m.put("minArea", 0.0);
        m.put("allowedTags", null);
        m.put("fieldBounds", null);
        m.put("minIntervalMs", 0.0);
        return m;
    }

    static Map<String, Object> defaultWeights() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("odometryStdDevs", nums(1, 1, 0.05));
        m.put("visionStdDevs", nums(8, 8, 0.5));
        m.put("multiTagScale", 0.25);
        m.put("distanceScaleIn2", KD_IN2);
        return m;
    }

    /** One fixture: the truth path, the odometry error model, the loop clock, and the vision frames. */
    static final class Fx {
        final String name;
        final long seed;
        final String description;
        String frame = "pedro";
        String visionFrame = "pedro";
        final Map<String, Object> gates = defaultGates();
        final Map<String, Object> weights = defaultWeights();
        Path path;
        double durationS;
        double bumpAtS = Double.NaN;
        double[] bump = new double[3];
        double[] startOffset = new double[3];
        double translationScale;
        double headingScale;
        double headingDrift;
        boolean withStd;
        double sigmaIn = 0.4;
        double sigmaRad = 0.01;
        long[] t;
        double[][] truth;
        double[][] odo;
        final List<Map<String, Object>> vision = new ArrayList<Map<String, Object>>();
        Random noise;

        Fx(String name, long seed, String description) {
            this.name = name;
            this.seed = seed;
            this.description = description;
        }

        double sec(long ns) {
            return (ns - T0_NS) / 1e9;
        }

        boolean perfect() {
            return translationScale == 0 && headingScale == 0 && headingDrift == 0 && startOffset[0] == 0
                    && startOffset[1] == 0 && startOffset[2] == 0;
        }

        /** The loop clock, the truth rows, and the odometry rows (dead reckoning of the path without the bump). */
        void build() {
            Random jitter = new Random(seed);
            noise = new Random(seed + 1);
            int n = (int) Math.round(durationS * 1e9 / TICK_NS) + 1;
            t = new long[n];
            truth = new double[n][];
            odo = new double[n][];
            double[] prev = new double[3];
            double[] cur = new double[3];
            double ox = 0, oy = 0, oh = 0;
            boolean perfect = perfect();
            for (int i = 0; i < n; i++) {
                long j = i == 0 ? 0 : (long) (jitter.nextInt(2 * JITTER_US + 1) - JITTER_US) * 1000L;
                t[i] = T0_NS + i * TICK_NS + j;
                double s = sec(t[i]);
                path.at(s, cur);
                if (i == 0) {
                    ox = cur[0] + startOffset[0];
                    oy = cur[1] + startOffset[1];
                    oh = cur[2] + startOffset[2];
                } else if (perfect) {
                    ox = cur[0];
                    oy = cur[1];
                    oh = cur[2];
                } else {
                    double dxw = cur[0] - prev[0];
                    double dyw = cur[1] - prev[1];
                    double dh = cur[2] - prev[2];
                    double hm = (prev[2] + cur[2]) / 2;
                    double c = StrictMath.cos(hm), sn = StrictMath.sin(hm);
                    double fx = c * dxw + sn * dyw;
                    double fy = -sn * dxw + c * dyw;
                    double dt = (t[i] - t[i - 1]) / 1e9;
                    double ohNew = oh + dh * (1 + headingScale) + headingDrift * dt;
                    double om = (oh + ohNew) / 2;
                    double k = 1 + translationScale;
                    ox += k * (StrictMath.cos(om) * fx - StrictMath.sin(om) * fy);
                    oy += k * (StrictMath.sin(om) * fx + StrictMath.cos(om) * fy);
                    oh = ohNew;
                }
                double[] tr = truthAt(s);
                truth[i] = new double[]{r4(tr[0]), r4(tr[1]), r4(wrap(tr[2]))};
                odo[i] = new double[]{r4(ox), r4(oy), r4(wrap(oh))};
                System.arraycopy(cur, 0, prev, 0, 3);
            }
        }

        /** Truth at a time (the path plus the bump after bumpAtS), heading unwrapped, in the odometry frame. */
        double[] truthAt(double s) {
            double[] p = new double[3];
            path.at(s, p);
            if (s >= bumpAtS) {
                p[0] += bump[0];
                p[1] += bump[1];
                p[2] += bump[2];
            }
            return p;
        }

        /** Odometry-frame point to pedro inches (for tag ranges). */
        double[] pedroOf(double x, double y) {
            return "ftc".equals(frame) ? new double[]{y + FIELD_IN / 2, FIELD_IN / 2 - x} : new double[]{x, y};
        }

        double clampedGauss() {
            double g = noise.nextGaussian();
            return g > 3 ? 3 : g < -3 ? -3 : g;
        }

        Map<String, Object> frame(int tick, double latencyMs, String intent) {
            return frame(tick, latencyMs, intent, sigmaIn, 0);
        }

        /**
         * A frame that arrives on loop {@code tick}: the truth at capture time plus clamped Gaussian noise (sigma grows
         * with range and shrinks for two tags), the nearest one or two tags, and an area from the range.
         */
        Map<String, Object> frame(int tick, double latencyMs, String intent, double sigma, double headingBias) {
            long arrival = t[tick];
            long capture = arrival - Math.round(latencyMs * 1e6);
            double[] tr = truthAt(sec(capture));
            double[] pp = pedroOf(tr[0], tr[1]);
            int count = noise.nextDouble() < 0.4 ? 2 : 1;
            int[] order = tagsByDistance(pp);
            List<Object> tags = new ArrayList<Object>();
            double range = 0;
            for (int i = 0; i < count; i++) {
                tags.add((long) (order[i] + 1));
                range += dist(pp, TAGS[order[i]]);
            }
            range /= count;
            double scale = (1 + range * range / KD_IN2) * (count >= 2 ? 0.6 : 1);
            double x = tr[0] + clampedGauss() * sigma * scale;
            double y = tr[1] + clampedGauss() * sigma * scale;
            double h = tr[2] + headingBias + clampedGauss() * sigmaRad;
            double[] v = toVisionFrame(x, y, h);
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("t", arrival);
            m.put("capture", capture);
            m.put("x", r4(v[0]));
            m.put("y", r4(v[1]));
            m.put("heading", r4(wrap(v[2])));
            m.put("tagCount", (long) count);
            m.put("tags", tags);
            m.put("rangeIn", r4(range));
            m.put("area", r4(2.5 * (30 / range) * (30 / range)));
            m.put("std", withStd ? nums(1.5 * scale, 1.5 * scale, 0.06) : null);
            m.put("enabled", Boolean.TRUE);
            m.put("intent", intent);
            return m;
        }

        double[] toVisionFrame(double x, double y, double h) {
            boolean fromFtc = "ftc".equals(frame);
            boolean toFtc = "ftc".equals(visionFrame);
            if (fromFtc == toFtc) return new double[]{x, y, h};
            double half = FIELD_IN / 2;
            if (toFtc) return new double[]{half - y, x - half, h + StrictMath.PI / 2};
            return new double[]{y + half, half - x, h - StrictMath.PI / 2};
        }

        int[] tagsByDistance(double[] pp) {
            Integer[] idx = new Integer[TAGS.length];
            for (int i = 0; i < idx.length; i++) idx[i] = i;
            final double[] d = new double[TAGS.length];
            for (int i = 0; i < d.length; i++) d[i] = dist(pp, TAGS[i]);
            Arrays.sort(idx, new java.util.Comparator<Integer>() {
                @Override
                public int compare(Integer a, Integer b) {
                    int c = Double.compare(d[a], d[b]);
                    return c != 0 ? c : a - b;
                }
            });
            int[] out = new int[idx.length];
            for (int i = 0; i < out.length; i++) out[i] = idx[i];
            return out;
        }

        long farthestTag(int tick) {
            double[] tr = truthAt(sec(t[tick]));
            int[] order = tagsByDistance(pedroOf(tr[0], tr[1]));
            return order[order.length - 1] + 1;
        }

        /** Adds {@code n} ACCEPTED frames six loops apart from {@code k}; returns the next free loop. */
        int run(int k, int n, double latencyMs) {
            for (int i = 0; i < n; i++, k += 6) add(frame(k, latencyMs, "ACCEPTED"));
            return k;
        }

        void add(Map<String, Object> m) {
            vision.add(m);
        }

        Map<String, Object> toJson() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("fixture", name);
            m.put("formatVersion", (long) FORMAT_VERSION);
            m.put("description", description);
            m.put("generator", "robot/test/com/kinetic/vision/VisionFixtureGen.java");
            m.put("seed", seed);
            m.put("frame", frame);
            m.put("visionFrame", visionFrame);
            m.put("fieldSizeIn", FIELD_IN);
            List<Object> targets = new ArrayList<Object>();
            for (String r : REASONS) {
                for (Map<String, Object> v : vision) {
                    if (r.equals(v.get("intent"))) {
                        targets.add(r);
                        break;
                    }
                }
            }
            m.put("targets", targets);
            m.put("gates", gates);
            m.put("weights", weights);
            Map<String, Object> model = new LinkedHashMap<String, Object>();
            model.put("startOffset", nums(startOffset[0], startOffset[1], startOffset[2]));
            model.put("translationScale", translationScale);
            model.put("headingScale", headingScale);
            model.put("headingDriftRadPerSec", headingDrift);
            model.put("bumpAtNs", Double.isNaN(bumpAtS) ? null : (Object) (T0_NS + Math.round(bumpAtS * 1e9)));
            model.put("bump", nums(bump[0], bump[1], bump[2]));
            model.put("visionSigmaIn", sigmaIn);
            model.put("visionSigmaRad", sigmaRad);
            model.put("clampSigmas", 3L);
            m.put("model", model);
            m.put("start", nums(odo[0][0], odo[0][1], odo[0][2]));
            m.put("stats", stats());
            m.put("columns", Arrays.<Object>asList((Object[]) COLUMNS));
            m.put("truth", rows(truth));
            m.put("odometry", rows(odo));
            m.put("vision", vision);
            return m;
        }

        /** Odometry-only error against the truth on the loop rows. */
        Map<String, Object> stats() {
            double sum = 0, max = 0, last = 0;
            for (int i = 0; i < t.length; i++) {
                double e = StrictMath.hypot(odo[i][0] - truth[i][0], odo[i][1] - truth[i][1]);
                sum += e * e;
                if (e > max) max = e;
                last = e;
            }
            int n = t.length - 1;
            Map<String, Object> s = new LinkedHashMap<String, Object>();
            s.put("odometryRmsErrorIn", r4(StrictMath.sqrt(sum / t.length)));
            s.put("odometryMaxErrorIn", r4(max));
            s.put("odometryFinalErrorIn", r4(last));
            s.put("odometryFinalHeadingErrorRad", r4(StrictMath.abs(wrap(odo[n][2] - truth[n][2]))));
            s.put("loops", (long) t.length);
            s.put("visionFrames", (long) vision.size());
            return s;
        }

        List<Object> rows(double[][] p) {
            List<Object> out = new ArrayList<Object>(t.length);
            for (int i = 0; i < t.length; i++) {
                List<Object> row = new ArrayList<Object>(4);
                row.add(t[i]);
                row.add(p[i][0]);
                row.add(p[i][1]);
                row.add(p[i][2]);
                out.add(row);
            }
            return out;
        }
    }

    // ------------------------------------------------------------------------------------------------ paths

    /** A truth path in the fixture's odometry frame; the heading is continuous (not wrapped). */
    interface Path {
        void at(double tSec, double[] out);
    }

    /** An ellipse driven at a constant angular rate, the robot facing its direction of travel. */
    static final class Ellipse implements Path {
        final double cx, cy, a, b, w, phase;

        Ellipse(double cx, double cy, double a, double b, double w, double phase) {
            this.cx = cx;
            this.cy = cy;
            this.a = a;
            this.b = b;
            this.w = w;
            this.phase = phase;
        }

        @Override
        public void at(double tSec, double[] out) {
            double th = phase + w * tSec;
            double c = StrictMath.cos(th), s = StrictMath.sin(th);
            out[0] = cx + a * c;
            out[1] = cy + b * s;
            double base = th + StrictMath.PI / 2;
            out[2] = base + wrap(StrictMath.atan2(b * c, -a * s) - base);
        }
    }

    /** Straight segments between {t, x, y, heading} keyframes (heading interpolated linearly, not wrapped). */
    static final class Keyframes implements Path {
        final double[][] k;

        Keyframes(double[][] k) {
            this.k = k;
        }

        @Override
        public void at(double tSec, double[] out) {
            double[] a = k[0];
            double[] b = k[0];
            if (tSec >= k[k.length - 1][0]) {
                a = k[k.length - 1];
                b = a;
            } else if (tSec > k[0][0]) {
                for (int i = 1; i < k.length; i++) {
                    if (tSec <= k[i][0]) {
                        a = k[i - 1];
                        b = k[i];
                        break;
                    }
                }
            }
            double u = b[0] > a[0] ? (tSec - a[0]) / (b[0] - a[0]) : 0;
            out[0] = a[1] + (b[1] - a[1]) * u;
            out[1] = a[2] + (b[2] - a[2]) * u;
            out[2] = a[3] + (b[3] - a[3]) * u;
        }
    }

    // ------------------------------------------------------------------------------------------------ math

    /** Wraps to [-pi, pi). */
    static double wrap(double a) {
        double tau = 2 * StrictMath.PI;
        return a - tau * StrictMath.floor((a + StrictMath.PI) / tau);
    }

    static double r4(double v) {
        return Math.round(v * 10000.0) / 10000.0;
    }

    static double dist(double[] p, double[] q) {
        return StrictMath.hypot(p[0] - q[0], p[1] - q[1]);
    }

    static List<Object> nums(double... v) {
        List<Object> out = new ArrayList<Object>(v.length);
        for (double d : v) out.add(r4(d));
        return out;
    }

    static List<Object> longs(long... v) {
        List<Object> out = new ArrayList<Object>(v.length);
        for (long d : v) out.add(d);
        return out;
    }

    // ------------------------------------------------------------------------------------------------ JSON text

    /**
     * Stable JSON text: top-level keys one per line, a top-level object's keys one per line, every row of a list on
     * its own line, everything else inline. Doubles print with at most four decimals and no exponent.
     */
    static String write(Map<String, Object> m) {
        StringBuilder sb = new StringBuilder(1 << 16);
        sb.append("{\n");
        int i = 0;
        for (Map.Entry<String, Object> e : m.entrySet()) {
            sb.append("  ");
            str(sb, e.getKey());
            sb.append(": ");
            block(sb, e.getValue(), "  ");
            if (++i < m.size()) sb.append(',');
            sb.append('\n');
        }
        sb.append("}\n");
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    private static void block(StringBuilder sb, Object v, String indent) {
        if (v instanceof Map && !((Map<String, Object>) v).isEmpty()) {
            Map<String, Object> m = (Map<String, Object>) v;
            sb.append("{\n");
            int i = 0;
            for (Map.Entry<String, Object> e : m.entrySet()) {
                sb.append(indent).append("  ");
                str(sb, e.getKey());
                sb.append(": ");
                inline(sb, e.getValue());
                if (++i < m.size()) sb.append(',');
                sb.append('\n');
            }
            sb.append(indent).append('}');
            return;
        }
        if (v instanceof List && !scalars((List<Object>) v)) {
            List<Object> l = (List<Object>) v;
            sb.append("[\n");
            for (int i = 0; i < l.size(); i++) {
                sb.append(indent).append("  ");
                inline(sb, l.get(i));
                if (i < l.size() - 1) sb.append(',');
                sb.append('\n');
            }
            sb.append(indent).append(']');
            return;
        }
        inline(sb, v);
    }

    private static boolean scalars(List<Object> l) {
        for (Object o : l) {
            if (o instanceof Map || o instanceof List) return false;
        }
        return true;
    }

    @SuppressWarnings("unchecked")
    private static void inline(StringBuilder sb, Object v) {
        if (v == null) {
            sb.append("null");
        } else if (v instanceof String) {
            str(sb, (String) v);
        } else if (v instanceof Boolean) {
            sb.append(((Boolean) v).booleanValue() ? "true" : "false");
        } else if (v instanceof Double) {
            num(sb, (Double) v);
        } else if (v instanceof Long || v instanceof Integer) {
            sb.append(((Number) v).longValue());
        } else if (v instanceof Map) {
            sb.append('{');
            int i = 0;
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) {
                if (i++ > 0) sb.append(", ");
                str(sb, e.getKey());
                sb.append(": ");
                inline(sb, e.getValue());
            }
            sb.append('}');
        } else if (v instanceof List) {
            sb.append('[');
            int i = 0;
            for (Object o : (List<Object>) v) {
                if (i++ > 0) sb.append(", ");
                inline(sb, o);
            }
            sb.append(']');
        } else {
            throw new IllegalArgumentException("no JSON form for " + v.getClass());
        }
    }

    /** At most four decimals, trailing zeros dropped, never an exponent (exact, so the text never depends on the JDK). */
    static void num(StringBuilder sb, double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) throw new IllegalArgumentException("not finite: " + v);
        long m = Math.round(v * 10000.0);
        if (m < 0) {
            sb.append('-');
            m = -m;
        }
        sb.append(m / 10000);
        long frac = m % 10000;
        if (frac != 0) {
            String f = Long.toString(frac + 10000).substring(1);
            int end = f.length();
            while (f.charAt(end - 1) == '0') end--;
            sb.append('.').append(f, 0, end);
        }
    }

    private static void str(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c < 0x20 || c > 0x7e) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
        }
        sb.append('"');
    }

    // ------------------------------------------------------------------------------------------------ main

    public static void main(String[] args) throws IOException {
        if (args.length > 1) {
            System.err.println("Usage: VisionFixtureGen [fixture dir]");
            System.exit(2);
        }
        File dir = new File(args.length > 0 ? args[0] : "robot/test/fixtures/vision");
        Files.createDirectories(dir.toPath());
        Map<String, String> files = generate();
        for (Map.Entry<String, String> e : files.entrySet()) {
            Files.write(new File(dir, e.getKey()).toPath(), e.getValue().getBytes(UTF8));
        }
        System.out.println("Wrote " + files.size() + " vision fixtures to " + dir.getPath());
    }
}
