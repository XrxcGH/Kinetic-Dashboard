// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.tuning.KineticTestRunner;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * Runs Drive Tuning tests end to end on the simulator's drive (a {@link KineticSim.DriveRig}: {@code DrivePlant},
 * {@code SimDriveIO}, and the same {@code KineticTestRunner.forDrive} the robot runs), the way the app does: a
 * {@code testStart} command, a held heartbeat every loop, and the {@code testSamples}, {@code testProgress}, and
 * {@code testResult} messages collected. Loops are {@code dt} seconds with optional jitter (each loop
 * {@code dt × (1 ± jitter)}), like FixtureGen's. A helper for the tests and FixtureGen, not a test itself.
 */
public final class DriveHarness {
    /** Collects every message the runner sends. */
    public static final class Sink implements TestHandler.Sink {
        public final List<Map<String, Object>> msgs = new ArrayList<Map<String, Object>>();

        @Override
        public synchronized void send(String json, boolean droppable) {
            msgs.add(Json.parseObject(json));
        }

        public synchronized List<Map<String, Object>> of(String t) {
            List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
            for (Map<String, Object> m : msgs) if (t.equals(m.get("t"))) out.add(m);
            return out;
        }

        public synchronized Map<String, Object> last(String t) {
            List<Map<String, Object>> l = of(t);
            return l.isEmpty() ? null : l.get(l.size() - 1);
        }

        public synchronized void clear() {
            msgs.clear();
        }
    }

    /** One finished test: the result message and the sample table. */
    public static final class Run {
        public final String test;
        public final Map<String, Object> params;
        public final Map<String, Object> result;
        public final String[] columns;
        public final List<double[]> rows;

        Run(String test, Map<String, Object> params, Map<String, Object> result, String[] columns, List<double[]> rows) {
            this.test = test;
            this.params = params;
            this.result = result;
            this.columns = columns;
            this.rows = rows;
        }

        public boolean ok() {
            return Boolean.TRUE.equals(result.get("ok"));
        }

        public String message() {
            Object m = result.get("message");
            return m == null ? null : String.valueOf(m);
        }

        @SuppressWarnings("unchecked")
        public Map<String, Object> values() {
            Object v = result.get("values");
            return v instanceof Map ? (Map<String, Object>) v : Collections.<String, Object>emptyMap();
        }

        @SuppressWarnings("unchecked")
        public Map<String, Object> fault() {
            Object f = result.get("fault");
            return f instanceof Map ? (Map<String, Object>) f : null;
        }

        /** The index of a column, or -1. */
        public int col(String name) {
            for (int i = 0; i < columns.length; i++) if (columns[i].equals(name)) return i;
            return -1;
        }

        /** One column as an array (NaN where the row had no number). */
        public double[] column(String name) {
            int c = col(name);
            if (c < 0) throw new IllegalArgumentException("No column " + name + " in " + java.util.Arrays.toString(columns));
            double[] out = new double[rows.size()];
            for (int i = 0; i < out.length; i++) out[i] = rows.get(i)[c];
            return out;
        }

        @Override
        public String toString() {
            return test + " " + Json.write(result);
        }
    }

    public final KineticSim.DriveRig rig;
    public final Sink sink = new Sink();
    public double dt = 0.02, jitter;
    private final Random loopRnd;
    /** Simulated time of the last {@link #start} (s). */
    public double startedAt;

    /** A harness over a new rig on {@code truth}, its hub reader the plant's battery. */
    public DriveHarness(DrivePlant.Truth truth, long seed) {
        this(truth, seed, null, null);
    }

    /**
     * A harness whose power guard reads {@code hubs} (null: the plant's battery), with gamepad1 {@code pad} (may be
     * null): LOCALIZATION and the hand tests read it.
     */
    public DriveHarness(DrivePlant.Truth truth, long seed, HubReader hubs, GamepadSource pad) {
        KineticSim.DriveRig r;
        if (hubs == null) {
            // the rig builds the plant, so the reader is bound to it after
            final DrivePlant[] holder = new DrivePlant[1];
            HubReader lazy = new HubReader() {
                @Override
                public List<String> hubNames() {
                    return Collections.singletonList("Control Hub");
                }

                @Override
                public double inputVolts(String hub) {
                    return holder[0] == null ? 12.5 : holder[0].batteryVoltsExact();
                }

                @Override
                public boolean notResponding(String hub) {
                    return false;
                }

                @Override
                public double motorAmps(String motor) {
                    return Double.NaN;
                }

                @Override
                public List<String> warnings() {
                    return null;
                }
            };
            r = new KineticSim.DriveRig(truth, null, seed, lazy, pad);
            holder[0] = r.plant;
        } else {
            r = new KineticSim.DriveRig(truth, null, seed, hubs, pad);
        }
        rig = r;
        rig.attach(sink);
        loopRnd = new Random(seed * 31 + 7);
    }

    public DrivePlant plant() {
        return rig.plant;
    }

    public KineticTestRunner runner() {
        return rig.runner();
    }

    /** The next loop period. */
    double nextDt() {
        return jitter <= 0 ? dt : dt * (1 + jitter * (2 * loopRnd.nextDouble() - 1));
    }

    /** Sends {@code testStart}; returns what the runner answered (it throws with a message on a refusal). */
    public Object start(String test, Map<String, Object> params) throws Exception {
        sink.clear();
        startedAt = plant().time();
        return rig.handle("testStart", Json.obj("t", "testStart", "test", test, "target",
                Json.obj("kind", "drive", "group", "sim"), "params", params == null ? Json.obj() : params));
    }

    /** One loop: a held heartbeat, then the plant and the runner ({@code KineticSim.driveStep}'s order). */
    public void loop(double loopDt) {
        rig.runner().heartbeat(true);
        rig.step(loopDt, true);
    }

    /**
     * Runs {@code test} until it ends, or for {@code maxS} of simulated time and then STOP as the app sends it (the
     * normal end of LOCALIZATION and the hand OTOS turns); returns the run.
     */
    public Run run(String test, Map<String, Object> params, double maxS) throws Exception {
        start(test, params);
        double t0 = plant().time();
        while (rig.runner().running() && plant().time() - t0 < maxS) loop(nextDt());
        if (rig.runner().running()) rig.handle("testStop", Json.obj("t", "testStop")); // STOP in the app
        return collect(test, params);
    }

    /** The samples and result the sink holds now. */
    public Run collect(String test, Map<String, Object> params) {
        Map<String, Object> result = sink.last("testResult");
        if (result == null) result = Json.obj("t", "testResult", "test", test, "ok", false, "message", "no result");
        String[] columns = new String[0];
        List<double[]> rows = new ArrayList<double[]>();
        Map<Integer, Map<String, Object>> bySeq = new LinkedHashMap<Integer, Map<String, Object>>();
        for (Map<String, Object> m : sink.of("testSamples")) bySeq.put(((Number) m.get("seq")).intValue(), m);
        for (int seq = 0; bySeq.containsKey(seq); seq++) {
            Map<String, Object> m = bySeq.get(seq);
            Object cols = m.get("columns");
            if (cols instanceof List) {
                List<?> l = (List<?>) cols;
                columns = new String[l.size()];
                for (int i = 0; i < columns.length; i++) columns[i] = String.valueOf(l.get(i));
            }
            for (Object r : (List<?>) m.get("rows")) {
                List<?> l = (List<?>) r;
                double[] d = new double[l.size()];
                for (int i = 0; i < d.length; i++) {
                    Object o = l.get(i);
                    d[i] = o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
                }
                rows.add(d);
            }
        }
        return new Run(test, params, result, columns, rows);
    }

    // ------------------------------------------------------------------------------------------------ fits

    /** Least squares y = a + b·x over the finite pairs: {a, b}. */
    public static double[] line(double[] x, double[] y) {
        double n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (int i = 0; i < x.length; i++) {
            if (!finite(x[i]) || !finite(y[i])) continue;
            n++;
            sx += x[i];
            sy += y[i];
            sxx += x[i] * x[i];
            sxy += x[i] * y[i];
        }
        double den = n * sxx - sx * sx;
        double b = (n * sxy - sx * sy) / den;
        return new double[]{(sy - b * sx) / n, b};
    }

    /** Least squares d = a·v + b·v² (no intercept) over the pairs: {a, b}. */
    public static double[] brakeFit(double[] v, double[] d) {
        double s11 = 0, s12 = 0, s22 = 0, r1 = 0, r2 = 0;
        for (int i = 0; i < v.length; i++) {
            double x1 = v[i], x2 = v[i] * v[i];
            s11 += x1 * x1;
            s12 += x1 * x2;
            s22 += x2 * x2;
            r1 += x1 * d[i];
            r2 += x2 * d[i];
        }
        double det = s11 * s22 - s12 * s12;
        return new double[]{(r1 * s22 - r2 * s12) / det, (s11 * r2 - s12 * r1) / det};
    }

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> trials(Run r) {
        Object t = r.values().get("trials");
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        if (t instanceof List) for (Object o : (List<?>) t) out.add((Map<String, Object>) o);
        return out;
    }

    public static double num(Map<String, Object> m, String k) {
        Object o = m.get(k);
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }
}
