// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The robot block of kinetic.project.json (TS KRobotConfig). Inches, degrees, pounds. NaN stands for null. Lossless
 * (MECHANISM-TOOLS-SPEC T2): keys this version does not know are kept in {@link #extras} (and in
 * {@link Mechanism#extras}) and written back after the known keys.
 */
public final class KineticRobotConfig {
    /** A mechanism (for example a shooter) on the robot, from the frame center; x forward, y left. */
    public static final class Mechanism {
        public final String name;
        public final double xIn;
        public final double yIn;
        public final double headingDeg;
        /**
         * The mechanism tools' object (MECHANISM-TOOLS-SPEC §3.8), opaque here and kept as is on every save; null when
         * absent. Unmodifiable, insertion-ordered.
         */
        public final Map<String, Object> kinetic;
        /** Keys this version does not know, in file order (unmodifiable; empty when none). */
        public final Map<String, Object> extras;

        public Mechanism(String name, double xIn, double yIn, double headingDeg) {
            this(name, xIn, yIn, headingDeg, null, null);
        }

        public Mechanism(String name, double xIn, double yIn, double headingDeg, Map<String, Object> kinetic,
                Map<String, Object> extras) {
            this.name = name;
            this.xIn = xIn;
            this.yIn = yIn;
            this.headingDeg = headingDeg;
            this.kinetic = kinetic == null ? null : AutoJson.frozenExtras(kinetic);
            this.extras = AutoJson.frozenExtras(extras);
        }

        public Map<String, Object> toJson() {
            Map<String, Object> m = Json.obj("name", name, "xIn", xIn, "yIn", yIn, "headingDeg", headingDeg);
            if (kinetic != null) m.put("kinetic", AutoJson.copy(kinetic));
            return AutoJson.putExtras(m, extras);
        }
    }

    /** The provenance vocabulary (AUTO-BUILDER-SPEC, MECHANISM-TOOLS-SPEC §3.8); other values are dropped. */
    public static final String[] PROVENANCE = {"measured", "datasheet", "typed", "estimated"};

    public static final String[] DRIVETRAINS = {"mecanum", "xdrive", "swerve", "tank"};

    public final double widthIn;
    public final double lengthIn;
    public final double bumperIn;
    /** mecanum, xdrive, swerve, or tank. */
    public final String drivetrain;
    public final double trackWidthIn;
    public final double wheelbaseIn;
    public final double wheelDiameterIn;
    /** in/s at the wheel surface (the physical cap). */
    public final double maxWheelSpeedIn;
    /** NaN = no motor block. */
    public final double motorRpm;
    /** Motor turns per wheel turn; NaN = no motor block. */
    public final double gearRatio;
    public final double massLb;
    /** NaN = unknown. */
    public final double moiLbIn2;
    public final double trackingOffsetXIn;
    public final double trackingOffsetYIn;
    public final List<Mechanism> mechanisms;
    /** KineticMecanum strafe correction; NaN = absent (1, not written). */
    public final double strafeMultiplier;
    /**
     * Where each numeric robot value came from, keyed by its field name ({"maxWheelSpeedIn": "measured"}); values from
     * {@link #PROVENANCE}. Null when the file has no provenance block. Unmodifiable, insertion-ordered.
     */
    public final Map<String, String> provenance;
    /** Keys this version does not know, in file order (unmodifiable; empty when none). */
    public final Map<String, Object> extras;

    public KineticRobotConfig(double widthIn, double lengthIn, double bumperIn, String drivetrain, double trackWidthIn,
            double wheelbaseIn, double wheelDiameterIn, double maxWheelSpeedIn, double motorRpm, double gearRatio,
            double massLb, double moiLbIn2, double trackingOffsetXIn, double trackingOffsetYIn,
            List<Mechanism> mechanisms) {
        this(widthIn, lengthIn, bumperIn, drivetrain, trackWidthIn, wheelbaseIn, wheelDiameterIn, maxWheelSpeedIn,
                motorRpm, gearRatio, massLb, moiLbIn2, trackingOffsetXIn, trackingOffsetYIn, mechanisms, Double.NaN, null,
                null);
    }

    /** With the optional strafe multiplier (NaN = absent), provenance (null = absent), and unknown keys. */
    public KineticRobotConfig(double widthIn, double lengthIn, double bumperIn, String drivetrain, double trackWidthIn,
            double wheelbaseIn, double wheelDiameterIn, double maxWheelSpeedIn, double motorRpm, double gearRatio,
            double massLb, double moiLbIn2, double trackingOffsetXIn, double trackingOffsetYIn,
            List<Mechanism> mechanisms, double strafeMultiplier, Map<String, String> provenance,
            Map<String, Object> extras) {
        this.widthIn = widthIn;
        this.lengthIn = lengthIn;
        this.bumperIn = bumperIn;
        this.drivetrain = drivetrain;
        this.trackWidthIn = trackWidthIn;
        this.wheelbaseIn = wheelbaseIn;
        this.wheelDiameterIn = wheelDiameterIn;
        this.maxWheelSpeedIn = maxWheelSpeedIn;
        this.motorRpm = motorRpm;
        this.gearRatio = gearRatio;
        this.massLb = massLb;
        this.moiLbIn2 = moiLbIn2;
        this.trackingOffsetXIn = trackingOffsetXIn;
        this.trackingOffsetYIn = trackingOffsetYIn;
        this.mechanisms = mechanisms == null ? Collections.<Mechanism>emptyList() : AutoJson.frozen(mechanisms);
        this.strafeMultiplier = strafeMultiplier;
        this.provenance = provenance == null ? null : provenanceOf(provenance);
        this.extras = AutoJson.frozenExtras(extras);
    }

    /** Wheel surface speed (in/s) from motor RPM, gear ratio (motor turns per wheel turn), and wheel diameter. */
    public static double motorWheelSpeedIn(double rpm, double gearRatio, double wheelDiameterIn) {
        return ((rpm / 60) * Math.PI * wheelDiameterIn) / gearRatio;
    }

    /** 18 x 18 in mecanum, 312 RPM motors, 4.094 in wheels. */
    public static KineticRobotConfig defaults() {
        return new KineticRobotConfig(18, 18, 0, "mecanum", 14, 13, 4.094, motorWheelSpeedIn(312, 1, 4.094), 312, 1,
                30, Double.NaN, 0, 0, null);
    }

    public boolean isTank() {
        return "tank".equals(drivetrain);
    }

    /** Half the bumper length (front to back), bumpers included. */
    public double halfLengthIn() {
        return lengthIn / 2 + bumperIn;
    }

    /** Half the bumper width (side to side), bumpers included. */
    public double halfWidthIn() {
        return widthIn / 2 + bumperIn;
    }

    /** The named mechanism, or null. */
    public Mechanism mechanism(String name) {
        if (name == null) return null;
        for (int i = 0; i < mechanisms.size(); i++) {
            if (name.equals(mechanisms.get(i).name)) return mechanisms.get(i);
        }
        return null;
    }

    /** The strafe multiplier KineticMecanum uses: the project's, or 1 when absent. */
    public double strafeMultiplierOrDefault() {
        return Double.isNaN(strafeMultiplier) ? 1.0 : strafeMultiplier;
    }

    /** The provenance tag of a robot key ("measured", "datasheet", "typed", "estimated"), or null. */
    public String provenance(String key) {
        return provenance == null || key == null ? null : provenance.get(key);
    }

    /** Known keys of the robot block (anything else is kept in {@link #extras}). */
    static final String[] KEYS = {"widthIn", "lengthIn", "bumperIn", "drivetrain", "trackWidthIn", "wheelbaseIn",
            "wheelDiameterIn", "maxWheelSpeedIn", "motor", "massLb", "moiLbIn2", "trackingOffset", "mechanisms",
            "strafeMultiplier", "provenance"};
    static final String[] MECHANISM_KEYS = {"name", "xIn", "yIn", "headingDeg", "kinetic"};
    /** A kinetic value that is not an object is kept as an unknown key (model.ts does the same). */
    static final String[] MECHANISM_BASE_KEYS = {"name", "xIn", "yIn", "headingDeg"};

    static KineticRobotConfig fromJson(Object v) {
        KineticRobotConfig d = defaults();
        if (v == null) return d;
        Map<String, Object> o = AutoJson.obj(v, "robot");
        double rpm = Double.NaN;
        double gear = Double.NaN;
        if (AutoJson.isObj(o.get("motor"))) {
            Map<String, Object> m = AutoJson.obj(o.get("motor"), "robot.motor");
            rpm = AutoJson.pos(m.get("rpm"), "robot.motor.rpm");
            gear = AutoJson.pos(m.get("gearRatio"), "robot.motor.gearRatio");
        }
        Map<String, Object> to = AutoJson.isObj(o.get("trackingOffset"))
                ? AutoJson.obj(o.get("trackingOffset"), "robot.trackingOffset") : Json.obj();
        double bumperIn = AutoJson.numOr(o.get("bumperIn"), d.bumperIn, "robot.bumperIn");
        if (bumperIn < 0) throw new IllegalArgumentException("robot.bumperIn must not be negative");
        List<Object> ms = AutoJson.arr(o.get("mechanisms"), "robot.mechanisms");
        List<Mechanism> mechs = new ArrayList<Mechanism>();
        for (int i = 0; i < ms.size(); i++) {
            String w = "robot.mechanisms[" + i + "]";
            Map<String, Object> mo = AutoJson.obj(ms.get(i), w);
            boolean kin = AutoJson.isObj(mo.get("kinetic"));
            mechs.add(new Mechanism(AutoJson.strOr(mo.get("name"), "Mechanism " + (i + 1)),
                    AutoJson.numOr(mo.get("xIn"), 0, w + ".xIn"),
                    AutoJson.numOr(mo.get("yIn"), 0, w + ".yIn"),
                    AutoJson.numOr(mo.get("headingDeg"), 0, w + ".headingDeg"),
                    kin ? AutoJson.obj(mo.get("kinetic"), w + ".kinetic") : null,
                    AutoJson.extras(mo, kin ? MECHANISM_KEYS : MECHANISM_BASE_KEYS)));
        }
        Object sm = o.get("strafeMultiplier");
        Map<String, Object> prov = AutoJson.isObj(o.get("provenance")) ? AutoJson.obj(o.get("provenance"), "robot.provenance")
                : null;
        Object moi = o.get("moiLbIn2");
        return new KineticRobotConfig(
                posOrDefault(o, "widthIn", d.widthIn),
                posOrDefault(o, "lengthIn", d.lengthIn),
                bumperIn,
                AutoJson.oneOf(o.get("drivetrain"), DRIVETRAINS, d.drivetrain),
                posOrDefault(o, "trackWidthIn", d.trackWidthIn),
                posOrDefault(o, "wheelbaseIn", d.wheelbaseIn),
                posOrDefault(o, "wheelDiameterIn", d.wheelDiameterIn),
                posOrDefault(o, "maxWheelSpeedIn", d.maxWheelSpeedIn),
                rpm, gear,
                posOrDefault(o, "massLb", d.massLb),
                moi == null ? Double.NaN : AutoJson.pos(moi, "robot.moiLbIn2"),
                AutoJson.numOr(to.get("xIn"), 0, "robot.trackingOffset.xIn"),
                AutoJson.numOr(to.get("yIn"), 0, "robot.trackingOffset.yIn"),
                mechs,
                sm == null ? Double.NaN : AutoJson.pos(sm, "robot.strafeMultiplier"),
                prov == null ? null : provenanceOf(prov),
                AutoJson.extras(o, KEYS));
    }

    /** Only the {@link #PROVENANCE} tags, in order (unmodifiable); other values are dropped (model.ts does the same). */
    private static Map<String, String> provenanceOf(Map<String, ?> m) {
        Map<String, String> out = new LinkedHashMap<String, String>();
        for (Map.Entry<String, ?> e : m.entrySet()) {
            String tag = AutoJson.oneOf(e.getValue(), PROVENANCE, null);
            if (tag != null) out.put(e.getKey(), tag);
        }
        return Collections.unmodifiableMap(out);
    }

    /** Absent key = default; present (even null) = must be a positive number (same as model.ts). */
    private static double posOrDefault(Map<String, Object> o, String key, double def) {
        return o.containsKey(key) ? AutoJson.pos(o.get(key), "robot." + key) : def;
    }

    public Map<String, Object> toJson() {
        List<Object> ms = new ArrayList<Object>();
        for (Mechanism m : mechanisms) ms.add(m.toJson());
        Map<String, Object> m = Json.obj("widthIn", widthIn, "lengthIn", lengthIn, "bumperIn", bumperIn,
                "drivetrain", drivetrain,
                "trackWidthIn", trackWidthIn, "wheelbaseIn", wheelbaseIn, "wheelDiameterIn", wheelDiameterIn,
                "maxWheelSpeedIn", maxWheelSpeedIn,
                "motor", Double.isNaN(motorRpm) || Double.isNaN(gearRatio) ? null
                        : Json.obj("rpm", motorRpm, "gearRatio", gearRatio),
                "massLb", massLb, "moiLbIn2", AutoJson.nanToNull(moiLbIn2),
                "trackingOffset", Json.obj("xIn", trackingOffsetXIn, "yIn", trackingOffsetYIn),
                "mechanisms", ms);
        if (!Double.isNaN(strafeMultiplier)) m.put("strafeMultiplier", strafeMultiplier);
        if (provenance != null) m.put("provenance", new LinkedHashMap<String, Object>(provenance));
        return AutoJson.putExtras(m, extras);
    }
}
