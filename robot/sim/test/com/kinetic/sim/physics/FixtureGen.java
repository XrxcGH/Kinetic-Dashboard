// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.Json;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;

/**
 * Known-truth fixture generator (MECHANISM-TOOLS-SPEC §5.4; a generator, not a {@code *Test}). Skeleton: the shared
 * pieces every fixture uses (a seed, loop timing at 5, 20, and 50 ms with jitter, 1 ms physics substeps, the motor,
 * battery, and encoder models, and JSON out) plus one section, {@code motor-step}, a catalog motor spinning a known
 * inertia from rest. The drive plant adds its own {@link Section} to {@link #SECTIONS}:
 * {@code com.kinetic.sim.DriveFixtures} (every Drive Tuning test end to end, {@code drive-*.json}). The mechanisms'
 * section is {@link #MECHANISMS}, {@code com.kinetic.sim.MechanismFixtures} (HOLD_PROBE, RAMP, and STEP end to end on
 * known plants, {@code lift-*.json}, {@code arm-*.json}, {@code flywheel-*.json}, and {@code characterize-index.json},
 * for {@code app/tests/fixtures/characterize}); {@link #generate} writes it after motor-step and before the drive.
 *
 * <p>Run it with {@code robot/sim/run-sim-tests.ps1 --fixtures <dir> [--seed N]} (or {@code .sh}). Every value is
 * synthetic; no team data. The same seed writes the same files.
 */
public final class FixtureGen {
    /** Loop periods every section sweeps (s). */
    public static final double[] LOOP_DTS = {0.005, 0.020, 0.050};
    /** Loop period jitter: each period is dt times (1 +- this), uniform. */
    public static final double JITTER = 0.2;
    /** Physics substep (s). */
    public static final double SUBSTEP = 0.001;
    public static final long DEFAULT_SEED = 1L;

    /** One kind of fixture: writes its files into {@code dir}, returns their names. */
    public interface Section {
        String name();

        List<String> write(File dir, long seed) throws IOException;
    }

    /** The sections {@link #main} runs, in order ({@link #MECHANISMS} runs too, just before the drive). */
    public static final List<Section> SECTIONS = new ArrayList<Section>();

    static {
        SECTIONS.add(new Section() {
            @Override
            public String name() {
                return "motor-step";
            }

            @Override
            public List<String> write(File dir, long seed) throws IOException {
                List<String> names = new ArrayList<String>();
                for (int i = 0; i < LOOP_DTS.length; i++) {
                    double dt = LOOP_DTS[i];
                    Map<String, Object> f = motorStep(MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID),
                            new BatteryModel(), 0.01, 0.8, 1.0, dt, JITTER, seed + i);
                    String name = String.format(Locale.US, "motor-step-dt%d.json", Math.round(dt * 1000));
                    writeJson(new File(dir, name), f);
                    names.add(name);
                }
                return names;
            }
        });
        SECTIONS.add(new com.kinetic.sim.DriveFixtures());
    }

    /**
     * The mechanisms' section. It stays out of {@link #SECTIONS}, whose drive section is second and last (its tests read
     * that order); {@link #generate} writes it just before the drive section.
     */
    public static final Section MECHANISMS = new com.kinetic.sim.MechanismFixtures();

    private FixtureGen() {
    }

    /**
     * Loop sample times from 0 to {@code durationS}: each period is {@code dt * (1 + jitter * u)}, u uniform in -1..1,
     * drawn from {@code new Random(seed)}. The first sample is at 0.
     */
    public static double[] loopTimes(long seed, double dt, double jitter, double durationS) {
        if (!(dt > 0)) throw new IllegalArgumentException("The loop period must be more than zero, got " + dt + " s.");
        if (!(jitter >= 0 && jitter < 1)) {
            throw new IllegalArgumentException("The loop jitter must be from 0 up to (not including) 1, got " + jitter + ".");
        }
        Random r = new Random(seed);
        List<Double> out = new ArrayList<Double>();
        double t = 0;
        while (t <= durationS + 1e-12) {
            out.add(t);
            t += dt * (1 + jitter * (2 * r.nextDouble() - 1));
        }
        double[] a = new double[out.size()];
        for (int i = 0; i < a.length; i++) a[i] = out.get(i);
        return a;
    }

    /**
     * A motor (with the battery coupled) spinning a pure inertia {@code inertia} (kg·m², at the shaft) from rest at
     * {@code power}, sampled at jittered loop times. Rows: t (s), power, battery volts, encoder position (counts),
     * hub velocity (counts/s, quantized and wrapped), true velocity (counts/s).
     */
    public static Map<String, Object> motorStep(MotorModel motor, BatteryModel battery, double inertia, double power,
                                                double durationS, double dt, double jitter, long seed) {
        if (!(inertia > 0)) throw new IllegalArgumentException("The inertia must be more than zero, got " + inertia + ".");
        EncoderModel enc = new EncoderModel(motor.countsPerShaftRev());
        double[] times = loopTimes(seed, dt, jitter, durationS);
        MotorModel[] ms = {motor};
        double[] ps = {power};
        double[] ws = {0};
        double t = 0, theta = 0, w = 0;
        enc.update(0, 0);
        List<Object> rows = new ArrayList<Object>();
        double countsPerRad = motor.countsPerShaftRev() / (2 * Math.PI);
        for (double sampleT : times) {
            while (t < sampleT - 1e-12) {
                double h = Math.min(SUBSTEP, sampleT - t);
                ws[0] = w;
                double v = battery.solve(ms, ps, ws, 0);
                double torque = motor.torqueNm(MotorModel.volts(power, v), w);
                w += torque / inertia * h;
                theta += w * h;
                t += h;
                enc.update(t, theta);
            }
            ws[0] = w;
            double volts = battery.solve(ms, ps, ws, 0);
            rows.add(new double[]{round(t, 6), power, round(volts, 4), enc.position(), enc.hubVelocity(),
                    round(w * countsPerRad, 3)});
        }
        Map<String, Object> truth = new LinkedHashMap<String, Object>();
        truth.put("motor", motor.toJson());
        truth.put("inertiaKgM2", inertia);
        truth.put("power", power);
        truth.put("openCircuitVolts", battery.openCircuitVolts());
        truth.put("batteryOhms", battery.totalOhms());
        truth.put("encoderCountsPerRev", motor.countsPerShaftRev());
        truth.put("velocityWindowS", enc.windowS());
        truth.put("velocityQuantumCps", EncoderModel.DEFAULT_QUANTUM_CPS);
        truth.put("velocityWrapBits", EncoderModel.DEFAULT_WRAP_BITS);
        Map<String, Object> f = new LinkedHashMap<String, Object>();
        f.put("kind", "motorStep");
        f.put("synthetic", true);
        f.put("seed", seed);
        f.put("loopDtS", dt);
        f.put("jitter", jitter);
        f.put("substepS", SUBSTEP);
        f.put("truth", truth);
        List<Object> cols = new ArrayList<Object>();
        for (String c : new String[]{"t", "power", "volts", "position", "velocity", "trueVelocity"}) cols.add(c);
        f.put("columns", cols);
        f.put("rows", rows);
        return f;
    }

    static double round(double v, int places) {
        double s = Math.pow(10, places);
        return Math.round(v * s) / s;
    }

    public static void writeJson(File file, Object value) throws IOException {
        Writer w = new OutputStreamWriter(new FileOutputStream(file), "UTF-8");
        try {
            w.write(Json.write(value));
            w.write("\n");
        } finally {
            w.close();
        }
    }

    /** Writes every section into {@code dir}; returns the file names. */
    public static List<String> generate(File dir, long seed) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create the folder " + dir);
        List<String> all = new ArrayList<String>();
        boolean mechanisms = false;
        for (Section s : SECTIONS) {
            if (!mechanisms && "drive".equals(s.name())) {
                all.addAll(MECHANISMS.write(dir, seed));
                mechanisms = true;
            }
            all.addAll(s.write(dir, seed));
        }
        // no drive section: the mechanisms are still written, last
        if (!mechanisms) all.addAll(MECHANISMS.write(dir, seed));
        return all;
    }

    /** {@code FixtureGen <dir> [--seed N]}. */
    public static void main(String[] args) throws IOException {
        File dir = null;
        long seed = DEFAULT_SEED;
        for (int i = 0; i < args.length; i++) {
            if (args[i].equals("--seed") && i + 1 < args.length) {
                try {
                    seed = Long.parseLong(args[++i].trim());
                } catch (NumberFormatException e) {
                    System.err.println("--seed needs a whole number, got \"" + args[i] + "\".");
                    System.exit(2);
                }
            } else if (dir == null) {
                dir = new File(args[i]);
            } else {
                System.err.println("Unknown argument: " + args[i]);
                System.exit(2);
            }
        }
        if (dir == null) {
            System.err.println("Usage: FixtureGen <output folder> [--seed N]");
            System.exit(2);
        }
        List<String> names = generate(dir, seed);
        System.out.println("FixtureGen: wrote " + names.size() + " files to " + dir.getAbsolutePath() + " (seed " + seed + ")");
    }
}
