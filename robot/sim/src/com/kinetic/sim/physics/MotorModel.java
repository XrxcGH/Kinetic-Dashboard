// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.Json;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A brushed DC gearmotor at its gearbox output shaft (MECHANISM-TOOLS-SPEC §5.1): free speed, stall torque, stall and
 * free current, the winding resistance they imply, how many motors share the load ({@link #count}), and any extra
 * gearing after the gearbox ({@link #gearing}, output turns slower by this factor). Values come from the motor catalog
 * ({@code app/shared/motorCatalog.json}, MECHANISM-TOOLS-SPEC §3.9) through {@link Catalog}; a missing or unreadable
 * catalog falls back to built-in rows tagged {@link #ESTIMATE}.
 *
 * <p>Model (per motor, at the gearbox output): {@code I = (V - w / kV) / R} and {@code T = kT * I - kT * Ifree * sign(w)},
 * with {@code R = Vnominal / Istall}, {@code kT = Tstall / Istall}, and {@code kV = wfree / (Vnominal - Ifree * R)}. So at
 * the nominal voltage the motor stalls at exactly the stall torque and current and spins freely at exactly the free speed
 * and current. The free-current term acts as the gearbox's friction. The voltage a motor sees is its power times the
 * simulated battery volts ({@link #volts}), so output torque scales with battery sag. Java 8, SDK-free, immutable.
 */
public final class MotorModel {
    /** {@link #provenance}: values read from the vendor's page. */
    public static final String DATASHEET = "datasheet";
    /** {@link #provenance}: values not checked against a vendor page (every built-in row). */
    public static final String ESTIMATE = "estimate";
    /** 1 kg·cm in N·m (vendors list stall torque in kg·cm; the catalog stores N·m). */
    public static final double NM_PER_KG_CM = 0.0980665;

    public final String id, vendor, model, source, provenance;
    public final double freeRpm, stallTorqueNm, stallCurrentA, freeCurrentA, nominalVolts, encoderCountsPerRev;
    /** Motors sharing the load (2 for a two-motor lift); torque and current scale with it. */
    public final int count;
    /** Extra reduction after the gearbox: the mechanism turns {@code gearing} times slower than the gearbox output. */
    public final double gearing;
    /** Derived per motor: winding resistance (ohm), torque per amp (N·m/A), and speed per volt (rad/s per V). */
    public final double resistanceOhm, ktNmPerAmp, kvRadPerSecPerVolt;

    public MotorModel(String id, String vendor, String model, double freeRpm, double stallTorqueNm, double stallCurrentA,
                      double freeCurrentA, double nominalVolts, double encoderCountsPerRev, String source,
                      String provenance, int count, double gearing) {
        this.id = require(id, "id");
        this.vendor = vendor == null ? "" : vendor;
        this.model = model == null ? "" : model;
        this.source = source == null ? "" : source;
        this.provenance = DATASHEET.equals(provenance) ? DATASHEET : ESTIMATE;
        positive(freeRpm, "free speed (RPM)");
        positive(stallTorqueNm, "stall torque (N·m)");
        positive(stallCurrentA, "stall current (A)");
        positive(nominalVolts, "nominal voltage (V)");
        positive(encoderCountsPerRev, "encoder counts per revolution");
        positive(gearing, "gearing ratio");
        if (!(freeCurrentA >= 0) || Double.isInfinite(freeCurrentA)) {
            throw new IllegalArgumentException("Motor " + id + ": the free current (A) must be zero or more, got "
                    + freeCurrentA + ".");
        }
        if (freeCurrentA >= stallCurrentA) {
            throw new IllegalArgumentException("Motor " + id + ": the free current (" + freeCurrentA
                    + " A) must be less than the stall current (" + stallCurrentA + " A).");
        }
        if (count < 1) {
            throw new IllegalArgumentException("Motor " + id + ": the motor count must be 1 or more, got " + count + ".");
        }
        this.freeRpm = freeRpm;
        this.stallTorqueNm = stallTorqueNm;
        this.stallCurrentA = stallCurrentA;
        this.freeCurrentA = freeCurrentA;
        this.nominalVolts = nominalVolts;
        this.encoderCountsPerRev = encoderCountsPerRev;
        this.count = count;
        this.gearing = gearing;
        this.resistanceOhm = nominalVolts / stallCurrentA;
        this.ktNmPerAmp = stallTorqueNm / stallCurrentA;
        this.kvRadPerSecPerVolt = rpmToRadPerSec(freeRpm) / (nominalVolts - freeCurrentA * resistanceOhm);
    }

    private static String require(String s, String what) {
        if (s == null || s.trim().isEmpty()) throw new IllegalArgumentException("A motor needs an " + what + ".");
        return s;
    }

    private void positive(double v, String what) {
        if (!(v > 0) || Double.isInfinite(v)) {
            throw new IllegalArgumentException("Motor " + id + ": the " + what + " must be more than zero, got " + v + ".");
        }
    }

    /** The same motor with {@code n} motors sharing the load. */
    public MotorModel withCount(int n) {
        return new MotorModel(id, vendor, model, freeRpm, stallTorqueNm, stallCurrentA, freeCurrentA, nominalVolts,
                encoderCountsPerRev, source, provenance, n, gearing);
    }

    /** The same motor with an extra reduction {@code g} after the gearbox. */
    public MotorModel withGearing(double g) {
        return new MotorModel(id, vendor, model, freeRpm, stallTorqueNm, stallCurrentA, freeCurrentA, nominalVolts,
                encoderCountsPerRev, source, provenance, count, g);
    }

    public static double rpmToRadPerSec(double rpm) {
        return rpm * 2 * Math.PI / 60;
    }

    /** The voltage across the motor for a power command: power (clamped to -1..1, NaN = 0) times the battery volts. */
    public static double volts(double power, double batteryVolts) {
        if (Double.isNaN(power)) return 0;
        return Math.max(-1, Math.min(1, power)) * batteryVolts;
    }

    /** Free speed of the mechanism shaft at {@code volts} (rad/s, after {@link #gearing}); never negative. */
    public double freeSpeedRadPerSec(double volts) {
        double v = Math.abs(volts);
        double w = kvRadPerSecPerVolt * Math.max(0, v - freeCurrentA * resistanceOhm);
        return w / gearing;
    }

    /** Current of ONE motor (A, signed) at {@code volts} with the mechanism shaft at {@code shaftRadPerSec}. */
    public double currentPerMotorA(double volts, double shaftRadPerSec) {
        double motorW = shaftRadPerSec * gearing;
        return (volts - motorW / kvRadPerSecPerVolt) / resistanceOhm;
    }

    /** Current of all {@link #count} motors together (A, signed). */
    public double currentA(double volts, double shaftRadPerSec) {
        return count * currentPerMotorA(volts, shaftRadPerSec);
    }

    /**
     * Torque on the mechanism shaft (N·m) from all motors: electrical torque times {@link #gearing}, minus the gearbox
     * friction implied by the free current. At rest the friction is zero here; plants add their own static friction.
     */
    public double torqueNm(double volts, double shaftRadPerSec) {
        double perMotor = ktNmPerAmp * currentPerMotorA(volts, shaftRadPerSec)
                - ktNmPerAmp * freeCurrentA * Math.signum(shaftRadPerSec);
        return count * gearing * perMotor;
    }

    /** Encoder counts per mechanism-shaft revolution (the catalog's output-shaft resolution times {@link #gearing}). */
    public double countsPerShaftRev() {
        return encoderCountsPerRev * gearing;
    }

    /** A catalog row as JSON (the catalog's own field names). */
    public Map<String, Object> toJson() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("id", id);
        m.put("vendor", vendor);
        m.put("model", model);
        m.put("freeRpm", freeRpm);
        m.put("stallTorqueNm", stallTorqueNm);
        m.put("stallCurrentA", stallCurrentA);
        m.put("freeCurrentA", freeCurrentA);
        m.put("nominalVolts", nominalVolts);
        m.put("encoderCountsPerRev", encoderCountsPerRev);
        m.put("source", source);
        m.put("provenance", provenance);
        return m;
    }

    @Override
    public String toString() {
        return id + " (" + provenance + ")";
    }

    // ------------------------------------------------------------------------------------------------ catalog

    /**
     * The built-in fallback rows, all tagged {@link #ESTIMATE} (MECHANISM-TOOLS-SPEC §5.1). The goBILDA 5203 19.2:1 values
     * (312 RPM, 24.3 kg·cm, 9.2 A, 0.25 A) are the ones §3.9 lists; the encoder resolution is not on that list.
     */
    public static List<MotorModel> builtIn() {
        List<MotorModel> out = new ArrayList<MotorModel>();
        out.add(new MotorModel("gobilda-5203-312", "goBILDA", "5203 series 19.2:1 (312 RPM)", 312,
                24.3 * NM_PER_KG_CM, 9.2, 0.25, 12, 537.7,
                "https://www.gobilda.com/5203-series-yellow-jacket-planetary-gear-motor-19-2-1-ratio-24mm-length-8mm-rex-shaft-312-rpm-3-3-5v-encoder/",
                ESTIMATE, 1, 1));
        return out;
    }

    /** The row a missing id falls back to. */
    public static final String FALLBACK_ID = "gobilda-5203-312";

    /**
     * The motor catalog: rows by id, read once. {@link #load} never throws: a missing, unreadable, or invalid file gives
     * the built-in rows plus a plain-language warning; invalid rows are skipped with a warning each.
     */
    public static final class Catalog {
        private final Map<String, MotorModel> byId;
        private final List<String> warnings;
        /** Where the rows came from: the file path, or "built-in". */
        public final String origin;

        Catalog(Map<String, MotorModel> byId, List<String> warnings, String origin) {
            this.byId = byId;
            this.warnings = Collections.unmodifiableList(warnings);
            this.origin = origin;
        }

        /** Only the built-in rows. */
        public static Catalog builtInOnly() {
            return fromRows(builtIn(), new ArrayList<String>(), "built-in");
        }

        private static Catalog fromRows(List<MotorModel> rows, List<String> warnings, String origin) {
            Map<String, MotorModel> m = new LinkedHashMap<String, MotorModel>();
            for (MotorModel r : rows) {
                if (m.containsKey(r.id)) warnings.add("Motor catalog: the id " + r.id + " is listed twice; the first row is used.");
                else m.put(r.id, r);
            }
            return new Catalog(m, warnings, origin);
        }

        /** Reads {@code file} (null = built-in rows only). */
        public static Catalog load(File file) {
            if (file == null) return builtInOnly();
            List<String> warnings = new ArrayList<String>();
            String text;
            try {
                text = readUtf8(file);
            } catch (IOException e) {
                warnings.add("Motor catalog " + file.getPath() + " could not be read (" + e.getMessage()
                        + "); using built-in estimates.");
                return fromRows(builtIn(), warnings, "built-in");
            }
            return parse(text, file.getPath(), warnings);
        }

        /** Parses catalog JSON: an array of rows, or an object with a {@code motors} array. */
        public static Catalog parse(String json, String origin, List<String> warnings) {
            if (warnings == null) warnings = new ArrayList<String>();
            Object root;
            try {
                root = Json.parse(json);
            } catch (RuntimeException e) {
                warnings.add("Motor catalog " + origin + " is not valid JSON (" + e.getMessage()
                        + "); using built-in estimates.");
                return fromRows(builtIn(), warnings, "built-in");
            }
            Object rows = root;
            if (root instanceof Map) rows = ((Map<?, ?>) root).get("motors");
            if (!(rows instanceof List)) {
                warnings.add("Motor catalog " + origin + " has no list of motors; using built-in estimates.");
                return fromRows(builtIn(), warnings, "built-in");
            }
            List<MotorModel> out = new ArrayList<MotorModel>();
            int i = 0;
            for (Object o : (List<?>) rows) {
                i++;
                if (!(o instanceof Map)) {
                    warnings.add("Motor catalog row " + i + " is not an object; skipped.");
                    continue;
                }
                try {
                    out.add(fromJson(asMap(o)));
                } catch (IllegalArgumentException e) {
                    warnings.add("Motor catalog row " + i + " skipped: " + e.getMessage());
                }
            }
            if (out.isEmpty()) {
                warnings.add("Motor catalog " + origin + " has no usable rows; using built-in estimates.");
                return fromRows(builtIn(), warnings, "built-in");
            }
            return fromRows(out, warnings, origin);
        }

        @SuppressWarnings("unchecked")
        private static Map<String, Object> asMap(Object o) {
            return (Map<String, Object>) o;
        }

        /** The row with this id, or null. */
        public MotorModel find(String id) {
            return id == null ? null : byId.get(id);
        }

        /**
         * The row with this id; an unknown id gives the built-in fallback row, tagged {@link #ESTIMATE}, under the asked
         * id (so callers can show which motor was asked for and that its values are estimates).
         */
        public MotorModel get(String id) {
            MotorModel m = find(id);
            if (m != null) return m;
            MotorModel f = byId.get(FALLBACK_ID);
            if (f == null) f = builtIn().get(0);
            String asked = id == null || id.trim().isEmpty() ? f.id : id;
            return new MotorModel(asked, f.vendor, f.model, f.freeRpm, f.stallTorqueNm, f.stallCurrentA, f.freeCurrentA,
                    f.nominalVolts, f.encoderCountsPerRev, f.source, ESTIMATE, 1, 1);
        }

        public List<MotorModel> rows() {
            return Collections.unmodifiableList(new ArrayList<MotorModel>(byId.values()));
        }

        public int size() {
            return byId.size();
        }

        public List<String> warnings() {
            return warnings;
        }

        /** One line for the simulator's console. */
        public String summary() {
            int datasheet = 0;
            for (MotorModel m : byId.values()) if (DATASHEET.equals(m.provenance)) datasheet++;
            int estimates = byId.size() - datasheet;
            return "Motor catalog: " + byId.size() + (byId.size() == 1 ? " motor" : " motors") + " from " + origin
                    + " (" + datasheet + " from datasheets, " + estimates + (estimates == 1 ? " estimate)" : " estimates)");
        }
    }

    /** One catalog row; throws with a plain-language reason. */
    public static MotorModel fromJson(Map<String, Object> m) {
        String id = Json.str(m, "id");
        return new MotorModel(id, Json.str(m, "vendor"), Json.str(m, "model"), need(m, "freeRpm", id),
                need(m, "stallTorqueNm", id), need(m, "stallCurrentA", id), need(m, "freeCurrentA", id),
                m.containsKey("nominalVolts") ? need(m, "nominalVolts", id) : 12, need(m, "encoderCountsPerRev", id),
                Json.str(m, "source"), Json.str(m, "provenance"), 1, 1);
    }

    private static double need(Map<String, Object> m, String key, String id) {
        Double d = Json.num(m, key);
        if (d == null) {
            throw new IllegalArgumentException("motor " + (id == null ? "(no id)" : id) + " has no number for " + key + ".");
        }
        return d;
    }

    static String readUtf8(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            String s = new String(bo.toByteArray(), "UTF-8");
            // drop a byte order mark (Windows editors add one)
            return !s.isEmpty() && s.charAt(0) == 0xFEFF ? s.substring(1) : s;
        } finally {
            in.close();
        }
    }
}
