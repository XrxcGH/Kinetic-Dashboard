// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * A .kpath file (TS KPath): cubic Bezier waypoints plus rotation targets, event markers, constraint zones, and
 * point-towards zones. Immutable; lists are unmodifiable. Coordinates are inches in {@link #frame}.
 */
public final class KineticPath {
    /** A waypoint: anchor plus optional Bezier controls (null = the anchor itself). */
    public static final class Waypoint {
        public final double ax;
        public final double ay;
        /** {x, y} or null (always null on the first waypoint). */
        public final double[] prev;
        /** {x, y} or null (always null on the last waypoint). */
        public final double[] next;
        public final String linkedName;
        public final boolean locked;

        public Waypoint(double ax, double ay, double[] prev, double[] next, String linkedName, boolean locked) {
            this.ax = ax;
            this.ay = ay;
            this.prev = prev == null ? null : new double[]{prev[0], prev[1]};
            this.next = next == null ? null : new double[]{next[0], next[1]};
            this.linkedName = linkedName;
            this.locked = locked;
        }

        public Map<String, Object> toJson() {
            Map<String, Object> m = Json.obj("anchor", Json.obj("x", ax, "y", ay), "prevControl", AutoJson.pointJson(prev),
                    "nextControl", AutoJson.pointJson(next));
            if (linkedName != null) m.put("linkedName", linkedName);
            if (locked) m.put("locked", Boolean.TRUE);
            return m;
        }
    }

    public static final class RotationTarget {
        public final double t;
        public final double rotationDeg;

        public RotationTarget(double t, double rotationDeg) {
            this.t = t;
            this.rotationDeg = rotationDeg;
        }
    }

    public static final class EventMarker {
        public final String name;
        public final double t;
        /** NaN = not zoned. */
        public final double endT;
        /** Null = run the named command called {@link #name}. */
        public final KineticCommandNode command;

        public EventMarker(String name, double t, double endT, KineticCommandNode command) {
            this.name = name;
            this.t = t;
            this.endT = endT;
            this.command = command;
        }
    }

    public static final class ConstraintZone {
        public final String name;
        public final double minT;
        public final double maxT;
        public final KineticConstraints constraints;

        public ConstraintZone(String name, double minT, double maxT, KineticConstraints constraints) {
            this.name = name;
            this.minT = minT;
            this.maxT = maxT;
            this.constraints = constraints;
        }
    }

    public static final class PointTowardsZone {
        public final String name;
        public final double minT;
        public final double maxT;
        public final double x;
        public final double y;
        public final double offsetDeg;
        /** Mechanism name or null (= the robot front). */
        public final String mechanism;

        public PointTowardsZone(String name, double minT, double maxT, double x, double y, double offsetDeg,
                String mechanism) {
            this.name = name;
            this.minT = minT;
            this.maxT = maxT;
            this.x = x;
            this.y = y;
            this.offsetDeg = offsetDeg;
            this.mechanism = mechanism;
        }
    }

    public final String name;
    public final String folder;
    /** pedro or ftc. */
    public final String frame;
    public final List<Waypoint> waypoints;
    public final List<RotationTarget> rotationTargets;
    public final List<EventMarker> eventMarkers;
    public final List<ConstraintZone> constraintZones;
    public final List<PointTowardsZone> pointTowardsZones;
    public final KineticConstraints globalConstraints;
    public final boolean useDefaultConstraints;
    public final double startVelIn;
    public final double startRotationDeg;
    public final double endVelIn;
    public final double endRotationDeg;
    public final boolean reversed;
    /** Null = the project's holonomic setting. */
    public final Boolean holonomic;

    public KineticPath(String name, String folder, String frame, List<Waypoint> waypoints,
            List<RotationTarget> rotationTargets, List<EventMarker> eventMarkers, List<ConstraintZone> constraintZones,
            List<PointTowardsZone> pointTowardsZones, KineticConstraints globalConstraints,
            boolean useDefaultConstraints, double startVelIn, double startRotationDeg, double endVelIn,
            double endRotationDeg, boolean reversed, Boolean holonomic) {
        this.name = name;
        this.folder = folder;
        this.frame = frame;
        this.waypoints = AutoJson.frozen(waypoints);
        this.rotationTargets = AutoJson.frozen(rotationTargets == null ? new ArrayList<RotationTarget>() : rotationTargets);
        this.eventMarkers = AutoJson.frozen(eventMarkers == null ? new ArrayList<EventMarker>() : eventMarkers);
        this.constraintZones = AutoJson.frozen(constraintZones == null ? new ArrayList<ConstraintZone>() : constraintZones);
        this.pointTowardsZones = AutoJson.frozen(pointTowardsZones == null ? new ArrayList<PointTowardsZone>()
                : pointTowardsZones);
        this.globalConstraints = globalConstraints == null ? KineticConstraints.defaults() : globalConstraints;
        this.useDefaultConstraints = useDefaultConstraints;
        this.startVelIn = startVelIn;
        this.startRotationDeg = startRotationDeg;
        this.endVelIn = endVelIn;
        this.endRotationDeg = endRotationDeg;
        this.reversed = reversed;
        this.holonomic = holonomic;
    }

    // ------------------------------------------------------------------------------------------------ parsing

    /** Parses .kpath text (name from the file). Throws IllegalArgumentException. */
    public static KineticPath parse(String json) {
        return parse(json, null, null);
    }

    /**
     * Parses .kpath text. {@code fileName} (no extension, may be null) wins over the name inside; warnings (may be null)
     * receives non-fatal notes. Throws IllegalArgumentException with the same messages as model.ts.
     */
    public static KineticPath parse(String json, String fileName, List<String> warnings) {
        return fromJson(AutoJson.parseText(json), fileName, warnings);
    }

    public static KineticPath fromJson(Map<String, Object> o, String fileName, List<String> warnings) {
        if (warnings == null) warnings = new ArrayList<String>();
        if (!KineticAutoFile.isVersion1(o.get("version"))) throw new IllegalArgumentException("version must be 1");
        String name = AutoJson.strOr(o.get("name"), fileName == null ? "" : fileName);
        if (fileName != null && !name.equals(fileName)) {
            warnings.add("The file name \"" + fileName + "\" and the path name \"" + name
                    + "\" differ; the file name is used.");
        }
        List<Object> wps = AutoJson.arr(o.get("waypoints"), "waypoints");
        if (wps.size() < 2) throw new IllegalArgumentException("waypoints needs at least 2 waypoints");
        List<Waypoint> waypoints = new ArrayList<Waypoint>();
        for (int i = 0; i < wps.size(); i++) {
            String w = "waypoints[" + i + "]";
            Map<String, Object> wo = AutoJson.obj(wps.get(i), w);
            double[] a = AutoJson.point(wo.get("anchor"), w + ".anchor");
            double[] prev = i == 0 ? null : AutoJson.pointOrNull(wo.get("prevControl"), w + ".prevControl");
            double[] next = i == wps.size() - 1 ? null : AutoJson.pointOrNull(wo.get("nextControl"), w + ".nextControl");
            waypoints.add(new Waypoint(a[0], a[1], prev, next, AutoJson.strOrNull(wo.get("linkedName")),
                    Boolean.TRUE.equals(wo.get("locked"))));
        }
        List<RotationTarget> targets = new ArrayList<RotationTarget>();
        List<Object> rs = AutoJson.arr(o.get("rotationTargets"), "rotationTargets");
        for (int i = 0; i < rs.size(); i++) {
            String w = "rotationTargets[" + i + "]";
            Map<String, Object> ro = AutoJson.obj(rs.get(i), w);
            targets.add(new RotationTarget(AutoJson.num(ro.get("t"), w + ".t"),
                    AutoJson.num(ro.get("rotationDeg"), w + ".rotationDeg")));
        }
        List<EventMarker> markers = new ArrayList<EventMarker>();
        List<Object> ms = AutoJson.arr(o.get("eventMarkers"), "eventMarkers");
        for (int i = 0; i < ms.size(); i++) {
            String w = "eventMarkers[" + i + "]";
            Map<String, Object> mo = AutoJson.obj(ms.get(i), w);
            String mname = AutoJson.strOr(mo.get("name"), "");
            double t = AutoJson.num(mo.get("t"), w + ".t");
            KineticCommandNode cmd = mo.get("command") == null ? null
                    : KineticCommandNode.fromJson(mo.get("command"), w + ".command");
            double endT = mo.get("endT") == null ? Double.NaN : AutoJson.num(mo.get("endT"), w + ".endT");
            markers.add(new EventMarker(mname, t, endT, cmd));
        }
        KineticConstraints global = KineticConstraints.fromJsonOr(o.get("globalConstraints"), "globalConstraints",
                KineticConstraints.defaults());
        List<ConstraintZone> zones = new ArrayList<ConstraintZone>();
        List<Object> zs = AutoJson.arr(o.get("constraintZones"), "constraintZones");
        for (int i = 0; i < zs.size(); i++) {
            String w = "constraintZones[" + i + "]";
            Map<String, Object> zo = AutoJson.obj(zs.get(i), w);
            zones.add(new ConstraintZone(AutoJson.strOr(zo.get("name"), ""), AutoJson.num(zo.get("minT"), w + ".minT"),
                    AutoJson.num(zo.get("maxT"), w + ".maxT"),
                    KineticConstraints.fromJsonOr(zo.get("constraints"), w + ".constraints", global)));
        }
        List<PointTowardsZone> pts = new ArrayList<PointTowardsZone>();
        List<Object> ps = AutoJson.arr(o.get("pointTowardsZones"), "pointTowardsZones");
        for (int i = 0; i < ps.size(); i++) {
            String w = "pointTowardsZones[" + i + "]";
            Map<String, Object> zo = AutoJson.obj(ps.get(i), w);
            pts.add(new PointTowardsZone(AutoJson.strOr(zo.get("name"), ""), AutoJson.num(zo.get("minT"), w + ".minT"),
                    AutoJson.num(zo.get("maxT"), w + ".maxT"), AutoJson.num(zo.get("x"), w + ".x"),
                    AutoJson.num(zo.get("y"), w + ".y"), AutoJson.numOr(zo.get("offsetDeg"), 0, w + ".offsetDeg"),
                    AutoJson.strOrNull(zo.get("mechanism"))));
        }
        double[] start = motion(o.get("idealStartingState"), "idealStartingState");
        double[] goal = motion(o.get("goalEndState"), "goalEndState");
        Object hol = o.get("holonomic");
        return new KineticPath(fileName != null ? fileName : name, AutoJson.strOrNull(o.get("folder")),
                AutoJson.oneOf(o.get("frame"), KineticProject.FRAMES, "pedro"), waypoints, targets, markers, zones, pts,
                global, AutoJson.boolOr(o.get("useDefaultConstraints"), true), start[0], start[1], goal[0], goal[1],
                AutoJson.boolOr(o.get("reversed"), false), hol instanceof Boolean ? (Boolean) hol : null);
    }

    private static double[] motion(Object v, String where) {
        if (v == null) return new double[]{0, 0};
        Map<String, Object> o = AutoJson.obj(v, where);
        double vel = AutoJson.numOr(o.get("velocityIn"), 0, where + ".velocityIn");
        if (vel < 0) throw new IllegalArgumentException(where + ".velocityIn must not be negative");
        return new double[]{vel, AutoJson.numOr(o.get("rotationDeg"), 0, where + ".rotationDeg")};
    }

    public Map<String, Object> toJson() {
        Map<String, Object> m = Json.obj("version", 1, "name", name);
        if (folder != null) m.put("folder", folder);
        m.put("frame", frame);
        List<Object> wl = new ArrayList<Object>();
        for (Waypoint w : waypoints) wl.add(w.toJson());
        m.put("waypoints", wl);
        List<Object> rl = new ArrayList<Object>();
        for (RotationTarget r : rotationTargets) rl.add(Json.obj("t", r.t, "rotationDeg", r.rotationDeg));
        m.put("rotationTargets", rl);
        List<Object> ml = new ArrayList<Object>();
        for (EventMarker e : eventMarkers) {
            Map<String, Object> em = Json.obj("name", e.name, "t", e.t);
            if (!Double.isNaN(e.endT)) em.put("endT", e.endT);
            em.put("command", e.command == null ? null : e.command.toJson());
            ml.add(em);
        }
        m.put("eventMarkers", ml);
        List<Object> zl = new ArrayList<Object>();
        for (ConstraintZone z : constraintZones) {
            zl.add(Json.obj("name", z.name, "minT", z.minT, "maxT", z.maxT, "constraints", z.constraints.toJson()));
        }
        m.put("constraintZones", zl);
        List<Object> pl = new ArrayList<Object>();
        for (PointTowardsZone z : pointTowardsZones) {
            Map<String, Object> pm = Json.obj("name", z.name, "minT", z.minT, "maxT", z.maxT, "x", z.x, "y", z.y,
                    "offsetDeg", z.offsetDeg);
            if (z.mechanism != null) pm.put("mechanism", z.mechanism);
            pl.add(pm);
        }
        m.put("pointTowardsZones", pl);
        m.put("globalConstraints", globalConstraints.toJson());
        m.put("useDefaultConstraints", useDefaultConstraints);
        m.put("idealStartingState", Json.obj("velocityIn", startVelIn, "rotationDeg", startRotationDeg));
        m.put("goalEndState", Json.obj("velocityIn", endVelIn, "rotationDeg", endRotationDeg));
        m.put("reversed", reversed);
        if (holonomic != null) m.put("holonomic", holonomic);
        return m;
    }

    // ------------------------------------------------------------------------------------------------ derived

    public boolean isHolonomic(KineticProject p) {
        return holonomic != null ? holonomic.booleanValue() : p.holonomic;
    }

    /** The constraints that apply outside zones: the project defaults or the path's own. */
    public KineticConstraints effectiveConstraints(KineticProject p) {
        return useDefaultConstraints ? p.defaultConstraints : globalConstraints;
    }

    /**
     * The other alliance's version: anchors, controls, rotations, and point-towards points flipped with
     * the project's allianceFlip; mirror flips negate point-towards offsets. Same object when the flip is none.
     */
    public KineticPath flipped(KineticProject p) {
        String flip = p.allianceFlip;
        if ("none".equals(flip)) return this;
        double S = p.fieldSizeIn;
        List<Waypoint> wl = new ArrayList<Waypoint>();
        for (Waypoint w : waypoints) {
            double[] a = KineticFrames.flipPoint(flip, frame, S, w.ax, w.ay);
            double[] pv = w.prev == null ? null : KineticFrames.flipPoint(flip, frame, S, w.prev[0], w.prev[1]);
            double[] nx = w.next == null ? null : KineticFrames.flipPoint(flip, frame, S, w.next[0], w.next[1]);
            wl.add(new Waypoint(a[0], a[1], pv, nx, w.linkedName, w.locked));
        }
        List<RotationTarget> rl = new ArrayList<RotationTarget>();
        for (RotationTarget r : rotationTargets) {
            rl.add(new RotationTarget(r.t, KineticFrames.flipRotation(flip, frame, r.rotationDeg)));
        }
        boolean mirror = KineticFrames.isMirror(flip);
        List<PointTowardsZone> pl = new ArrayList<PointTowardsZone>();
        for (PointTowardsZone z : pointTowardsZones) {
            double[] q = KineticFrames.flipPoint(flip, frame, S, z.x, z.y);
            pl.add(new PointTowardsZone(z.name, z.minT, z.maxT, q[0], q[1], mirror ? -z.offsetDeg : z.offsetDeg,
                    z.mechanism));
        }
        return new KineticPath(name, folder, frame, wl, rl, eventMarkers, constraintZones, pl, globalConstraints,
                useDefaultConstraints, startVelIn, KineticFrames.flipRotation(flip, frame, startRotationDeg), endVelIn,
                KineticFrames.flipRotation(flip, frame, endRotationDeg), reversed, holonomic);
    }

    /** flipped(p) when {@code alliance} needs it (p.flipsFor(alliance)), else this. */
    public KineticPath forAlliance(KineticProject p, String alliance) {
        return p.flipsFor(alliance) ? flipped(p) : this;
    }

    /**
     * {x, y, rotationDeg} where the path starts (path frame): anchor 0 with idealStartingState.rotationDeg, or the travel
     * heading (plus 180 when reversed) for non-holonomic paths. Never throws.
     */
    public double[] startPose(KineticProject p) {
        Waypoint w = waypoints.get(0);
        double rot = startRotationDeg;
        if (!isHolonomic(p)) {
            try {
                KineticPathSampler s = new KineticPathSampler(this);
                rot = KineticAutoMath.wrapDeg(s.headingAt(0) + (reversed ? 180 : 0));
            } catch (RuntimeException e) {
                rot = startRotationDeg;
            }
        }
        return new double[]{w.ax, w.ay, rot};
    }
}
