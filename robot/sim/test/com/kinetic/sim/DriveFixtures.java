// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.Json;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.FixtureGen;
import com.kinetic.sim.physics.SimFaults;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * FixtureGen's drive section (plan item 7 S9; DRIVE-TUNING-SPEC §6, §8): every Phase 1 Drive Tuning test run end to
 * end on the simulated drive through the real runner, written as {@code drive-*.json} with the plant's true values, the
 * test's params, the sample table exactly as {@code testSamples} sent it, and the {@code testResult}. Variants: every
 * kind at a 20 ms loop with jitter; the ramps, VMAX, DECEL, and PUSH_FORWARD also at 5 and 50 ms; a coarse encoder
 * ({@code lowres}); a seeded realistic robot with sensor noise ({@code realistic}); a sagging battery ({@code sag}); and
 * a tank drive (drive encoders; the forward and angular ramps also on Pinpoint pods); and FF_CHECK's turn variant (ideal,
 * realistic, and tank). {@code drive-index.json} lists them. Synthetic: no team data; the same seed writes the same files.
 */
public final class DriveFixtures implements FixtureGen.Section {
    /** The loop period of the base set (s). */
    static final double BASE_DT = 0.020;
    /** Kinds also written at every loop period in {@link FixtureGen#LOOP_DTS}. */
    static final List<String> DT_SWEEP = Arrays.asList("RAMP_FORWARD", "RAMP_ANGULAR", "VMAX", "DECEL", "PUSH_FORWARD");
    /** Simulated-time cap per test (s); LOCALIZATION runs this long and is then stopped, as a student would. */
    static final double MAX_S = 120, LOCALIZATION_S = 8;
    /** STOP after the scripted hand turns of the OTOS angular fixture (3 turns at 1.2 s each, then a pause). */
    static final double HAND_TURNS_S = 5;

    /** One fixture to write. */
    static final class Spec {
        final String name, test, variant;
        final Map<String, Object> params;
        final DrivePlant.Truth truth;
        final double dt;
        final String[] faults;

        Spec(String name, String test, String variant, Map<String, Object> params, DrivePlant.Truth truth, double dt,
                String... faults) {
            this.name = name;
            this.test = test;
            this.variant = variant;
            this.params = params;
            this.truth = truth;
            this.dt = dt;
            this.faults = faults;
        }
    }

    @Override
    public String name() {
        return "drive";
    }

    static String ms(double dt) {
        return "dt" + Math.round(dt * 1000);
    }

    static String slug(String test) {
        return test.toLowerCase(Locale.US).replace('_', '-');
    }

    static DrivePlant.Truth otos() {
        DrivePlant.Truth t = new DrivePlant.Truth();
        t.localizer = DrivePlant.OTOS;
        return t;
    }

    /** Every fixture, in order. */
    static List<Spec> specs(long seed) {
        List<Spec> out = new ArrayList<Spec>();
        DrivePlant.Truth ideal = new DrivePlant.Truth();
        Map<String, Object> none = Json.obj();
        // the base set: every Phase 1 kind at 20 ms
        String[] base = {"IMU", "DIRECTIONS", "PUSH_FORWARD", "PUSH_LATERAL", "SPIN_OFFSETS", "RAMP_FORWARD",
                "RAMP_LATERAL", "RAMP_ANGULAR", "VMAX", "DECEL", "HEADING_BRAKE", "HEADING_ID", "BRAKE",
                "TRANSLATIONAL_ID", "FF_CHECK", "FEEDBACK", "ODOMETRY_CHECK", "LOCALIZATION", "VALIDATE"};
        for (String k : base) {
            out.add(new Spec("drive-" + slug(k) + "-" + ms(BASE_DT), k, "ideal", baseParams(k, ideal), ideal, BASE_DT));
        }
        out.add(new Spec("drive-validate-square-" + ms(BASE_DT), "VALIDATE", "ideal", Json.obj("run", "Square"), ideal,
                BASE_DT));
        out.add(new Spec("drive-brake-left-" + ms(BASE_DT), "BRAKE", "ideal", Json.obj("direction", "left"), ideal, BASE_DT));
        out.add(new Spec("drive-decel-left-" + ms(BASE_DT), "DECEL", "ideal", Json.obj("direction", "left"), ideal, BASE_DT));
        out.add(new Spec("drive-spin-offsets-hand-" + ms(BASE_DT), "SPIN_OFFSETS", "ideal", Json.obj("hand", true), ideal,
                BASE_DT));
        out.add(new Spec("drive-otos-angular-" + ms(BASE_DT), "OTOS", "ideal", Json.obj("mode", "angular", "turns", 3.0),
                otos(), BASE_DT));
        out.add(new Spec("drive-otos-linear-" + ms(BASE_DT), "OTOS", "ideal", Json.obj("mode", "linear"), otos(), BASE_DT));
        // the loop-period sweep
        for (double dt : FixtureGen.LOOP_DTS) {
            if (dt == BASE_DT) continue;
            for (String k : DT_SWEEP) out.add(new Spec("drive-" + slug(k) + "-" + ms(dt), k, "ideal", none, ideal, dt));
        }
        // a coarse encoder: 145.1 counts per turn (a fast motor's), on drive encoders
        DrivePlant.Truth lowres = new DrivePlant.Truth();
        lowres.wheelCountsPerRev = 145.1;
        lowres.wheelInPerTick = Math.PI * 104 / 25.4 / 145.1;
        lowres.localizer = DrivePlant.DRIVE_ENCODERS;
        for (String k : new String[]{"PUSH_FORWARD", "RAMP_FORWARD", "RAMP_ANGULAR"}) {
            out.add(new Spec("drive-" + slug(k) + "-lowres-" + ms(BASE_DT), k, "lowres", none, lowres, BASE_DT));
        }
        // the seeded realistic robot (values within about 15%, sensor noise on)
        DrivePlant.Truth real = DrivePlant.Truth.realistic(seed);
        for (String k : new String[]{"PUSH_FORWARD", "PUSH_LATERAL", "SPIN_OFFSETS", "RAMP_FORWARD", "RAMP_LATERAL",
                "RAMP_ANGULAR", "VMAX", "DECEL", "HEADING_BRAKE", "BRAKE", "TRANSLATIONAL_ID", "HEADING_ID"}) {
            out.add(new Spec("drive-" + slug(k) + "-realistic-" + ms(BASE_DT), k, "realistic", none, real, BASE_DT));
        }
        // a sagging battery
        for (String k : new String[]{"VMAX", "RAMP_FORWARD"}) {
            out.add(new Spec("drive-" + slug(k) + "-sag-" + ms(BASE_DT), k, "sag", none, ideal, BASE_DT,
                    SimFaults.BATTERY_SAG));
        }
        // a tank drive on its drive encoders
        DrivePlant.Truth tank = new DrivePlant.Truth();
        tank.tank = true;
        tank.localizer = DrivePlant.DRIVE_ENCODERS;
        Map<String, Object> tankMotors = Json.obj("motors", Json.obj("left", Arrays.asList("left1", "left2"),
                "right", Arrays.asList("right1", "right2")));
        for (String k : new String[]{"RAMP_FORWARD", "RAMP_ANGULAR", "VMAX"}) {
            out.add(new Spec("drive-" + slug(k) + "-tank-" + ms(BASE_DT), k, "tank", tankMotors, tank, BASE_DT));
        }
        // the same tank drive on Pinpoint pods: the dead-wheel track width (feedforward side) against the drive encoders
        DrivePlant.Truth tankPods = tank.copy();
        tankPods.localizer = DrivePlant.PINPOINT;
        for (String k : new String[]{"RAMP_FORWARD", "RAMP_ANGULAR"}) {
            out.add(new Spec("drive-" + slug(k) + "-tank-pinpoint-" + ms(BASE_DT), k, "tank", tankMotors, tankPods,
                    BASE_DT));
        }
        // FF_CHECK's turn variant (item 11 S44, Phase 3): the in-place turn the app fits angular kA and the MOI from, on
        // the ideal mecanum robot, the seeded realistic one, and the tank drive
        out.add(new Spec("drive-ff-check-turn-" + ms(BASE_DT), "FF_CHECK", "ideal", ffTurnParams(ideal, none), ideal,
                BASE_DT));
        out.add(new Spec("drive-ff-check-turn-realistic-" + ms(BASE_DT), "FF_CHECK", "realistic",
                ffTurnParams(real, none), real, BASE_DT));
        out.add(new Spec("drive-ff-check-turn-tank-" + ms(BASE_DT), "FF_CHECK", "tank", ffTurnParams(tank, tankMotors),
                tank, BASE_DT));
        return out;
    }

    /** The robot mass the turn fixtures' project states (lb); the plant has none, so the MOI truth is derived from it. */
    static final double TURN_MASS_LB = 30;

    /**
     * FF_CHECK turn params as the app sends them: variant "turn", the plant's kS and kV in volts with the linear kA as
     * the first guess (the app's starting point before an angular kA is known), four passes, and a project with the
     * plant's track width, wheelbase, drivetrain, and a stated mass (the library turns with the project's lever).
     */
    static Map<String, Object> ffTurnParams(DrivePlant.Truth t, Map<String, Object> extra) {
        Map<String, Object> robot = Json.obj("drivetrain", t.tank ? "tank" : "mecanum", "trackWidthIn", t.trackWidthIn,
                "wheelbaseIn", t.wheelbaseIn, "massLb", TURN_MASS_LB);
        Map<String, Object> p = Json.obj("variant", "turn",
                "feedforward", Json.obj("kV", t.kV, "kA", t.kA, "kStatic", t.kS, "units", "volts"),
                "passes", 4.0, "project", Json.obj("version", 1.0, "robot", robot));
        p.putAll(extra);
        return p;
    }

    /**
     * Params of the base set: the follower tests need a feedforward (the true one, in volts) or a run, and stop after
     * two passes; the others run on their defaults.
     */
    static Map<String, Object> baseParams(String test, DrivePlant.Truth t) {
        if ("FF_CHECK".equals(test)) {
            return Json.obj("feedforward", Json.obj("kV", t.kV, "kA", t.kA, "kStatic", t.kS, "units", "volts"),
                    "passes", 2.0);
        }
        if ("FEEDBACK".equals(test)) return Json.obj("passes", 2.0);
        if ("VALIDATE".equals(test)) return Json.obj("run", "Line");
        return Json.obj();
    }

    /** Gamepad1 for LOCALIZATION: forward, then left, then a turn, then A (a mark), then idle sticks. */
    static GamepadSource localizationPad(final DriveHarness[] h) {
        return new GamepadSource() {
            @Override
            public String sample(int slot, double[] out) {
                if (slot != 1 || h[0] == null) return null;
                GamepadSnapshot.clear(out);
                if (!"LOCALIZATION".equals(h[0].runner().runningTest())) return "";
                double s = h[0].plant().time() - h[0].startedAt;
                if (s > 0.5 && s < 2) out[GamepadSnapshot.LEFT_STICK_Y] = -0.6;
                else if (s > 2.5 && s < 4) out[GamepadSnapshot.LEFT_STICK_X] = -0.6;
                else if (s > 4.5 && s < 5.5) out[GamepadSnapshot.RIGHT_STICK_X] = -0.5;
                else if (s > 6 && s < 6.3) out[GamepadSnapshot.BUTTONS] = GamepadSnapshot.BIT_A;
                return "";
            }
        };
    }

    /** When the student presses STOP: LOCALIZATION and the hand OTOS turns end that way; the others end on their own. */
    static double stopAfterS(Spec s) {
        if ("LOCALIZATION".equals(s.test)) return LOCALIZATION_S;
        if ("OTOS".equals(s.test) && "angular".equals(s.params.get("mode")) && !Boolean.FALSE.equals(s.params.get("hand"))) {
            return HAND_TURNS_S;
        }
        return MAX_S;
    }

    /** Runs one spec; returns the fixture. */
    static Map<String, Object> fixture(Spec s, long seed) throws Exception {
        final DriveHarness[] holder = new DriveHarness[1];
        DriveHarness h = new DriveHarness(s.truth, seed, null, localizationPad(holder));
        holder[0] = h;
        h.dt = s.dt;
        h.jitter = FixtureGen.JITTER;
        for (String f : s.faults) h.rig.simHandler().simFault(f, true, Double.NaN);
        DriveHarness.Run r = h.run(s.test, s.params, stopAfterS(s));
        Map<String, Object> f = new LinkedHashMap<String, Object>();
        f.put("kind", "driveTest");
        f.put("synthetic", true);
        f.put("name", s.name);
        f.put("test", s.test);
        f.put("variant", s.variant);
        f.put("params", s.params);
        f.put("seed", seed);
        f.put("loopDtS", s.dt);
        f.put("jitter", FixtureGen.JITTER);
        f.put("substepS", DrivePlant.SUBSTEP_S);
        f.put("faults", Arrays.asList(s.faults));
        Map<String, Object> truth = s.truth.toJson();
        truth.put("sagOhms", s.faults.length > 0 ? SimFaults.flag(SimFaults.BATTERY_SAG).defaultValue : 0.0);
        f.put("truth", truth);
        f.put("columns", Arrays.asList(r.columns));
        List<Object> rows = new ArrayList<Object>(r.rows.size());
        for (double[] row : r.rows) {
            double[] q = new double[row.length];
            for (int i = 0; i < row.length; i++) q[i] = round(row[i]);
            rows.add(q);
        }
        f.put("rows", rows);
        Map<String, Object> result = new LinkedHashMap<String, Object>();
        result.put("ok", r.ok());
        result.put("message", r.message());
        result.put("values", r.values());
        result.put("fault", r.fault());
        f.put("result", result);
        return f;
    }

    /** Four decimals (whole ticks stay whole); NaN stays NaN (written as null). */
    static double round(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return v;
        return Math.round(v * 1e4) / 1e4;
    }

    @Override
    public List<String> write(File dir, long seed) throws IOException {
        List<String> names = new ArrayList<String>();
        List<Object> index = new ArrayList<Object>();
        for (Spec s : specs(seed)) {
            Map<String, Object> f;
            try {
                f = fixture(s, seed);
            } catch (Exception e) {
                throw new IOException("The drive fixture " + s.name + " failed: " + e.getMessage(), e);
            }
            String file = s.name + ".json";
            FixtureGen.writeJson(new File(dir, file), f);
            names.add(file);
            @SuppressWarnings("unchecked")
            Map<String, Object> result = (Map<String, Object>) f.get("result");
            index.add(Json.obj("file", file, "test", s.test, "variant", s.variant, "loopDtS", s.dt, "ok", result.get("ok"),
                    "rows", ((List<?>) f.get("rows")).size()));
        }
        FixtureGen.writeJson(new File(dir, "drive-index.json"), Json.obj("kind", "driveIndex", "synthetic", true,
                "seed", seed, "fixtures", index));
        names.add("drive-index.json");
        return names;
    }
}
