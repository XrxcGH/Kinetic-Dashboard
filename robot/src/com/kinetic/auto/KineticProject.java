// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * kinetic.project.json (TS KProject): field, robot, default constraints, alliance flip, gains, and no-go areas. Lossless
 * (MECHANISM-TOOLS-SPEC T2): keys this version does not know, at the top level ({@link #extras}), in the controller
 * block ({@link Gains#extras}), in robot, and in each mechanism, are kept and written back after the known keys.
 */
public final class KineticProject {
    /** Controller gains (TS KControllerGains). */
    public static final class Gains {
        /** Feedforward units: power per in/s, per in/s², and static power (the default; not written). */
        public static final String UNITS_POWER = "power";
        /** Feedforward units: volts per in/s, per in/s², and static volts (power = volts / battery volts). */
        public static final String UNITS_VOLTS = "volts";

        public final double translationKP;
        public final double translationKI;
        public final double translationKD;
        public final double rotationKP;
        public final double rotationKI;
        public final double rotationKD;
        public final double kV;
        public final double kA;
        public final double kStatic;
        /** {@link #UNITS_POWER} (default) or {@link #UNITS_VOLTS}: the units of kV, kA, and kStatic. */
        public final String feedforwardUnits;
        /** Unknown keys of the controller block, in file order (unmodifiable; empty when none). */
        public final Map<String, Object> extras;

        public Gains(double translationKP, double translationKI, double translationKD, double rotationKP,
                double rotationKI, double rotationKD, double kV, double kA, double kStatic) {
            this(translationKP, translationKI, translationKD, rotationKP, rotationKI, rotationKD, kV, kA, kStatic,
                    UNITS_POWER, null);
        }

        /** With the feedforward units ({@code "power"} or {@code "volts"}; anything else is power) and unknown keys. */
        public Gains(double translationKP, double translationKI, double translationKD, double rotationKP,
                double rotationKI, double rotationKD, double kV, double kA, double kStatic, String feedforwardUnits,
                Map<String, Object> extras) {
            this.translationKP = translationKP;
            this.translationKI = translationKI;
            this.translationKD = translationKD;
            this.rotationKP = rotationKP;
            this.rotationKI = rotationKI;
            this.rotationKD = rotationKD;
            this.kV = kV;
            this.kA = kA;
            this.kStatic = kStatic;
            this.feedforwardUnits = UNITS_VOLTS.equals(feedforwardUnits) ? UNITS_VOLTS : UNITS_POWER;
            this.extras = AutoJson.frozenExtras(extras);
        }

        /** True when kV, kA, and kStatic are in volts (power = volts / battery volts). */
        public boolean isVolts() {
            return UNITS_VOLTS.equals(feedforwardUnits);
        }

        public static Gains defaults() {
            return new Gains(3, 0, 0, 3, 0, 0, 0, 0, 0);
        }

        public Map<String, Object> toJson() {
            Map<String, Object> ff = Json.obj("kV", kV, "kA", kA, "kStatic", kStatic);
            if (isVolts()) ff.put("units", UNITS_VOLTS);
            Map<String, Object> m = Json.obj(
                    "translation", Json.obj("kP", translationKP, "kI", translationKI, "kD", translationKD),
                    "rotation", Json.obj("kP", rotationKP, "kI", rotationKI, "kD", rotationKD),
                    "feedforward", ff);
            return AutoJson.putExtras(m, extras);
        }
    }

    /** Editor preview hints for a named command (TS KNamedCommandInfo). */
    public static final class NamedCommandInfo {
        /** NaN = not set. */
        public final double previewSeconds;
        /** Null = not set. */
        public final String description;

        public NamedCommandInfo(double previewSeconds, String description) {
            this.previewSeconds = previewSeconds;
            this.description = description;
        }

        public Map<String, Object> toJson() {
            Map<String, Object> m = Json.obj();
            if (!Double.isNaN(previewSeconds)) m.put("previewSeconds", previewSeconds);
            if (description != null) m.put("description", description);
            return m;
        }
    }

    public static final String DEFAULT_FIELD_PRESET = "biobuzz-2026";
    public static final double DEFAULT_FIELD_SIZE_IN = 141.348;
    public static final String[] FRAMES = {"pedro", "ftc"};
    public static final String[] FLIPS = {"none", "mirrorX", "mirrorY", "rotate180"};
    public static final String[] ALLIANCES = {"red", "blue"};
    public static final String[] COLLISION_MODES = {"warn", "refuse"};

    public final String frame;
    public final String fieldPreset;
    public final double fieldSizeIn;
    public final int fieldTiles;
    public final KineticRobotConfig robot;
    public final boolean holonomic;
    public final KineticConstraints defaultConstraints;
    /** 0.5..1, scales the physical caps. */
    public final double batteryScale;
    /** none, mirrorX, mirrorY, or rotate180. */
    public final String allianceFlip;
    /** red or blue: the alliance the files are drawn for. */
    public final String defaultAlliance;
    public final Gains controller;
    /** Shared waypoint positions (project frame), unmodifiable. */
    public final Map<String, double[]> linkedWaypoints;
    public final List<KineticKeepOut> keepOut;
    public final double wallMarginIn;
    /** warn or refuse. */
    public final String collisionMode;
    public final Map<String, NamedCommandInfo> namedCommands;
    /** Unknown top-level keys, in file order (unmodifiable; empty when none). */
    public final Map<String, Object> extras;

    /** Known top-level keys (anything else is kept in {@link #extras}). */
    static final String[] KEYS = {"version", "frame", "fieldPreset", "fieldSizeIn", "fieldTiles", "robot", "holonomic",
            "defaultConstraints", "batteryScale", "allianceFlip", "defaultAlliance", "controller", "linkedWaypoints",
            "keepOut", "wallMarginIn", "collisionMode", "namedCommands"};
    static final String[] CONTROLLER_KEYS = {"translation", "rotation", "feedforward"};

    public KineticProject(String frame, String fieldPreset, double fieldSizeIn, int fieldTiles,
            KineticRobotConfig robot, boolean holonomic, KineticConstraints defaultConstraints, double batteryScale,
            String allianceFlip, String defaultAlliance, Gains controller, Map<String, double[]> linkedWaypoints,
            List<KineticKeepOut> keepOut, double wallMarginIn, String collisionMode,
            Map<String, NamedCommandInfo> namedCommands) {
        this(frame, fieldPreset, fieldSizeIn, fieldTiles, robot, holonomic, defaultConstraints, batteryScale,
                allianceFlip, defaultAlliance, controller, linkedWaypoints, keepOut, wallMarginIn, collisionMode,
                namedCommands, null);
    }

    /** With the unknown top-level keys (null = none). */
    public KineticProject(String frame, String fieldPreset, double fieldSizeIn, int fieldTiles,
            KineticRobotConfig robot, boolean holonomic, KineticConstraints defaultConstraints, double batteryScale,
            String allianceFlip, String defaultAlliance, Gains controller, Map<String, double[]> linkedWaypoints,
            List<KineticKeepOut> keepOut, double wallMarginIn, String collisionMode,
            Map<String, NamedCommandInfo> namedCommands, Map<String, Object> extras) {
        this.frame = frame;
        this.fieldPreset = fieldPreset;
        this.fieldSizeIn = fieldSizeIn;
        this.fieldTiles = fieldTiles;
        this.robot = robot;
        this.holonomic = holonomic;
        this.defaultConstraints = defaultConstraints;
        this.batteryScale = batteryScale;
        this.allianceFlip = allianceFlip;
        this.defaultAlliance = defaultAlliance;
        this.controller = controller;
        this.linkedWaypoints = linkedWaypoints == null ? Collections.<String, double[]>emptyMap()
                : Collections.unmodifiableMap(new LinkedHashMap<String, double[]>(linkedWaypoints));
        this.keepOut = keepOut == null ? Collections.<KineticKeepOut>emptyList() : AutoJson.frozen(keepOut);
        this.wallMarginIn = wallMarginIn;
        this.collisionMode = collisionMode;
        this.namedCommands = namedCommands == null ? Collections.<String, NamedCommandInfo>emptyMap()
                : Collections.unmodifiableMap(new LinkedHashMap<String, NamedCommandInfo>(namedCommands));
        this.extras = AutoJson.frozenExtras(extras);
    }

    /** The default project (no keep-outs). */
    public static KineticProject defaults() {
        return new KineticProject("pedro", DEFAULT_FIELD_PRESET, DEFAULT_FIELD_SIZE_IN, 6, KineticRobotConfig.defaults(),
                true, KineticConstraints.defaults(), 1, "mirrorX", "red", Gains.defaults(), null, null, 0, "warn",
                null);
    }

    /** Parses kinetic.project.json text. Throws IllegalArgumentException with the same messages as model.ts. */
    public static KineticProject parse(String json) {
        return parse(json, null);
    }

    public static KineticProject parse(String json, List<String> warnings) {
        return fromJson(AutoJson.parseText(json), warnings);
    }

    public static KineticProject fromJson(Map<String, Object> o, List<String> warnings) {
        if (warnings == null) warnings = new ArrayList<String>();
        if (!KineticAutoFile.isVersion1(o.get("version"))) throw new IllegalArgumentException("version must be 1");
        KineticProject d = defaults();
        KineticRobotConfig robot = KineticRobotConfig.fromJson(o.get("robot"));
        Map<String, Object> c = AutoJson.isObj(o.get("controller")) ? AutoJson.obj(o.get("controller"), "controller")
                : Json.obj();
        Map<String, Object> ff = AutoJson.isObj(c.get("feedforward"))
                ? AutoJson.obj(c.get("feedforward"), "controller.feedforward") : Json.obj();
        double[] tr = pid(c.get("translation"), "controller.translation");
        double[] ro = pid(c.get("rotation"), "controller.rotation");
        Gains gains = new Gains(tr[0], tr[1], tr[2], ro[0], ro[1], ro[2],
                AutoJson.numOr(ff.get("kV"), 0, "controller.feedforward.kV"),
                AutoJson.numOr(ff.get("kA"), 0, "controller.feedforward.kA"),
                AutoJson.numOr(ff.get("kStatic"), 0, "controller.feedforward.kStatic"),
                AutoJson.strOr(ff.get("units"), Gains.UNITS_POWER), AutoJson.extras(c, CONTROLLER_KEYS));

        Map<String, double[]> linked = new LinkedHashMap<String, double[]>();
        if (AutoJson.isObj(o.get("linkedWaypoints"))) {
            for (Map.Entry<String, Object> e : AutoJson.obj(o.get("linkedWaypoints"), "linkedWaypoints").entrySet()) {
                linked.put(e.getKey(), AutoJson.point(e.getValue(), "linkedWaypoints." + e.getKey()));
            }
        }
        Map<String, NamedCommandInfo> named = new LinkedHashMap<String, NamedCommandInfo>();
        if (AutoJson.isObj(o.get("namedCommands"))) {
            for (Map.Entry<String, Object> e : AutoJson.obj(o.get("namedCommands"), "namedCommands").entrySet()) {
                if (!AutoJson.isObj(e.getValue())) continue;
                Map<String, Object> v = AutoJson.obj(e.getValue(), "namedCommands." + e.getKey());
                double ps = Double.NaN;
                Object pv = v.get("previewSeconds");
                if (pv instanceof Number) {
                    double p = ((Number) pv).doubleValue();
                    if (!Double.isNaN(p) && !Double.isInfinite(p) && p >= 0) ps = p;
                }
                String desc = v.get("description") instanceof String ? (String) v.get("description") : null;
                named.put(e.getKey(), new NamedCommandInfo(ps, desc));
            }
        }
        List<Object> ks = AutoJson.arr(o.get("keepOut"), "keepOut");
        List<KineticKeepOut> keepOut = new ArrayList<KineticKeepOut>();
        for (int i = 0; i < ks.size(); i++) keepOut.add(KineticKeepOut.fromJson(ks.get(i), i));
        Set<String> ids = new HashSet<String>();
        for (int i = 0; i < keepOut.size(); i++) {
            KineticKeepOut k = keepOut.get(i);
            if (ids.contains(k.id)) {
                int n = 2;
                while (ids.contains(k.id + "-" + n)) n++;
                warnings.add("Two no-go areas had the id \"" + k.id + "\"; one was renamed.");
                k = k.withId(k.id + "-" + n);
                keepOut.set(i, k);
            }
            ids.add(k.id);
        }
        double batteryScale = AutoJson.numOr(o.get("batteryScale"), 1, "batteryScale");
        double fieldSize = o.containsKey("fieldSizeIn") ? AutoJson.pos(o.get("fieldSizeIn"), "fieldSizeIn")
                : d.fieldSizeIn;
        int tiles = o.containsKey("fieldTiles")
                ? (int) Math.max(1, Math.round(AutoJson.pos(o.get("fieldTiles"), "fieldTiles"))) : d.fieldTiles;
        return new KineticProject(
                AutoJson.oneOf(o.get("frame"), FRAMES, d.frame),
                AutoJson.strOr(o.get("fieldPreset"), d.fieldPreset),
                fieldSize,
                tiles,
                robot,
                AutoJson.boolOr(o.get("holonomic"), !robot.isTank()),
                KineticConstraints.fromJsonOr(o.get("defaultConstraints"), "defaultConstraints", d.defaultConstraints),
                Math.min(1, Math.max(0.5, batteryScale)),
                AutoJson.oneOf(o.get("allianceFlip"), FLIPS, d.allianceFlip),
                AutoJson.oneOf(o.get("defaultAlliance"), ALLIANCES, d.defaultAlliance),
                gains,
                linked,
                keepOut,
                Math.max(0, AutoJson.numOr(o.get("wallMarginIn"), 0, "wallMarginIn")),
                AutoJson.oneOf(o.get("collisionMode"), COLLISION_MODES, "warn"),
                named,
                AutoJson.extras(o, KEYS));
    }

    private static double[] pid(Object v, String where) {
        if (v == null) return new double[]{3, 0, 0};
        Map<String, Object> o = AutoJson.obj(v, where);
        return new double[]{AutoJson.numOr(o.get("kP"), 3, where + ".kP"), AutoJson.numOr(o.get("kI"), 0, where + ".kI"),
                AutoJson.numOr(o.get("kD"), 0, where + ".kD")};
    }

    public Map<String, Object> toJson() {
        Map<String, Object> linked = new LinkedHashMap<String, Object>();
        for (Map.Entry<String, double[]> e : linkedWaypoints.entrySet()) linked.put(e.getKey(), AutoJson.pointJson(e.getValue()));
        List<Object> ks = new ArrayList<Object>();
        for (KineticKeepOut k : keepOut) ks.add(k.toJson());
        Map<String, Object> m = Json.obj("version", 1, "frame", frame, "fieldPreset", fieldPreset,
                "fieldSizeIn", fieldSizeIn, "fieldTiles", fieldTiles, "robot", robot.toJson(), "holonomic", holonomic,
                "defaultConstraints", defaultConstraints.toJson(), "batteryScale", batteryScale,
                "allianceFlip", allianceFlip, "defaultAlliance", defaultAlliance, "controller", controller.toJson(),
                "linkedWaypoints", linked, "keepOut", ks, "wallMarginIn", wallMarginIn, "collisionMode", collisionMode);
        if (!namedCommands.isEmpty()) {
            Map<String, Object> nc = new LinkedHashMap<String, Object>();
            for (Map.Entry<String, NamedCommandInfo> e : namedCommands.entrySet()) nc.put(e.getKey(), e.getValue().toJson());
            m.put("namedCommands", nc);
        }
        return AutoJson.putExtras(m, extras);
    }

    // ------------------------------------------------------------------------------------------------ derived (2.6)

    /** Effective turning radius (in): tank = trackWidth / 2, else half the wheel diagonal. */
    public double effectiveRadiusIn() {
        KineticRobotConfig r = robot;
        if (r.isTank()) return r.trackWidthIn / 2;
        // mecanum wheel speed for a turn is omega·(trackWidth/2 + wheelbase/2) (KineticMecanum), not omega·(distance to
        // the wheel) as for swerve and X-drive
        if ("mecanum".equals(r.drivetrain)) return (r.trackWidthIn + r.wheelbaseIn) / 2;
        return Math.sqrt((r.trackWidthIn / 2) * (r.trackWidthIn / 2) + (r.wheelbaseIn / 2) * (r.wheelbaseIn / 2));
    }

    /** vPhys = maxWheelSpeedIn · batteryScale (in/s). */
    public double physicalVelIn() {
        return robot.maxWheelSpeedIn * batteryScale;
    }

    /** wPhys = vPhys / rEff in deg/s. */
    public double physicalAngVelDeg() {
        return physicalVelIn() / effectiveRadiusIn() * KineticAutoMath.RAD2DEG;
    }

    /** The named mechanism, or null. */
    public KineticRobotConfig.Mechanism mechanism(String name) {
        return robot.mechanism(name);
    }

    /** Enabled keep-outs that robots of {@code alliance} must avoid (autoOnly ones only when autoPeriod). */
    public List<KineticKeepOut> activeKeepOuts(String alliance, boolean autoPeriod) {
        List<KineticKeepOut> out = new ArrayList<KineticKeepOut>();
        for (int i = 0; i < keepOut.size(); i++) {
            KineticKeepOut k = keepOut.get(i);
            if (k.appliesTo(alliance, autoPeriod)) out.add(k);
        }
        return out;
    }

    /** True when {@code alliance} differs from defaultAlliance and the project flips. */
    public boolean flipsFor(String alliance) {
        return alliance != null && !alliance.equals(defaultAlliance) && !"none".equals(allianceFlip);
    }

    /** A copy with another alliance flip (tests, fixtures, the editor preview). */
    public KineticProject withAllianceFlip(String flip) {
        return new KineticProject(frame, fieldPreset, fieldSizeIn, fieldTiles, robot, holonomic, defaultConstraints,
                batteryScale, flip, defaultAlliance, controller, linkedWaypoints, keepOut, wallMarginIn, collisionMode,
                namedCommands, extras);
    }
}
