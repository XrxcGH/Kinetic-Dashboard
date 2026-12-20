// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * A no-go area (TS KKeepOut). The shape is in REAL field coordinates of the project frame and is never alliance-flipped;
 * {@link #alliance} says which robots must avoid it. Fields that do not apply to the shape type are NaN (or null).
 */
public final class KineticKeepOut {
    public static final String RECT = "rect";
    public static final String CIRCLE = "circle";
    public static final String POLYGON = "polygon";

    public final String id;
    public final String name;
    /** rect, circle, or polygon. */
    public final String type;
    /** rect and circle center. */
    public final double cx;
    public final double cy;
    /** rect size. */
    public final double w;
    public final double h;
    /** rect rotation (deg). */
    public final double rotationDeg;
    /** circle radius. */
    public final double r;
    /** polygon vertices, flat {x0, y0, x1, y1, ...}; null for other shapes. */
    public final double[] points;
    public final double marginIn;
    /** both, red, or blue. */
    public final String alliance;
    public final boolean autoOnly;
    public final boolean enabled;
    public final String source;
    public final String mirrorOf;

    public KineticKeepOut(String id, String name, String type, double cx, double cy, double w, double h,
            double rotationDeg, double r, double[] points, double marginIn, String alliance, boolean autoOnly,
            boolean enabled, String source, String mirrorOf) {
        this.id = id;
        this.name = name;
        this.type = type;
        this.cx = cx;
        this.cy = cy;
        this.w = w;
        this.h = h;
        this.rotationDeg = rotationDeg;
        this.r = r;
        this.points = points == null ? null : points.clone();
        this.marginIn = marginIn;
        this.alliance = alliance;
        this.autoOnly = autoOnly;
        this.enabled = enabled;
        this.source = source;
        this.mirrorOf = mirrorOf;
    }

    public static KineticKeepOut rect(String id, String name, double cx, double cy, double w, double h,
            double rotationDeg, double marginIn) {
        return new KineticKeepOut(id, name, RECT, cx, cy, w, h, rotationDeg, Double.NaN, null, marginIn, "both", false,
                true, null, null);
    }

    public static KineticKeepOut circle(String id, String name, double cx, double cy, double r, double marginIn) {
        return new KineticKeepOut(id, name, CIRCLE, cx, cy, Double.NaN, Double.NaN, Double.NaN, r, null, marginIn,
                "both", false, true, null, null);
    }

    public static KineticKeepOut polygon(String id, String name, double[] points, double marginIn) {
        return new KineticKeepOut(id, name, POLYGON, Double.NaN, Double.NaN, Double.NaN, Double.NaN, Double.NaN,
                Double.NaN, points, marginIn, "both", false, true, null, null);
    }

    /** A copy with another id (used when two keep-outs share an id). */
    KineticKeepOut withId(String newId) {
        return new KineticKeepOut(newId, name, type, cx, cy, w, h, rotationDeg, r, points, marginIn, alliance, autoOnly,
                enabled, source, mirrorOf);
    }

    public boolean isCircle() {
        return CIRCLE.equals(type);
    }

    /** True when robots of this alliance ("red" or "blue") must avoid it. */
    public boolean appliesTo(String robotAlliance, boolean autoPeriod) {
        return enabled && ("both".equals(alliance) || alliance.equals(robotAlliance)) && (autoPeriod || !autoOnly);
    }

    /**
     * The polygon of a rect or polygon (project frame), flat {x0, y0, ...}; rect corners in the order (w/2, h/2),
     * (−w/2, h/2), (−w/2, −h/2), (w/2, −h/2). Null for a circle.
     */
    public double[] polygon() {
        if (CIRCLE.equals(type)) return null;
        if (POLYGON.equals(type)) return points.clone();
        double a = rotationDeg * KineticAutoMath.DEG;
        double c = Math.cos(a);
        double s = Math.sin(a);
        double hw = w / 2;
        double hh = h / 2;
        double[] out = new double[8];
        corner(out, 0, hw, hh, c, s);
        corner(out, 1, -hw, hh, c, s);
        corner(out, 2, -hw, -hh, c, s);
        corner(out, 3, hw, -hh, c, s);
        return out;
    }

    private void corner(double[] out, int k, double fx, double fy, double c, double s) {
        out[2 * k] = cx + fx * c - fy * s;
        out[2 * k + 1] = cy + fx * s + fy * c;
    }

    private static final String[] SCOPES = {"both", "red", "blue"};

    static KineticKeepOut fromJson(Object v, int i) {
        String where = "keepOut[" + i + "]";
        Map<String, Object> o = AutoJson.obj(v, where);
        double marginIn = AutoJson.numOr(o.get("marginIn"), 0, where + ".marginIn");
        if (marginIn < 0) throw new IllegalArgumentException(where + ".marginIn must not be negative");
        Object idv = o.get("id");
        String id = idv instanceof String && ((String) idv).matches("[A-Za-z0-9_-]{1,64}") ? (String) idv : "k" + (i + 1);
        String name = AutoJson.strOr(o.get("name"), "No-go area " + (i + 1));
        String sw = where + ".shape";
        Map<String, Object> s = AutoJson.obj(o.get("shape"), sw);
        Object type = s.get("type");
        String alliance = AutoJson.oneOf(o.get("alliance"), SCOPES, "both");
        boolean autoOnly = AutoJson.boolOr(o.get("autoOnly"), false);
        boolean enabled = AutoJson.boolOr(o.get("enabled"), true);
        String source = AutoJson.strOrNull(o.get("source"));
        String mirrorOf = AutoJson.strOrNull(o.get("mirrorOf"));
        double nan = Double.NaN;
        if (RECT.equals(type)) {
            return new KineticKeepOut(id, name, RECT, AutoJson.num(s.get("cx"), sw + ".cx"),
                    AutoJson.num(s.get("cy"), sw + ".cy"), AutoJson.pos(s.get("w"), sw + ".w"),
                    AutoJson.pos(s.get("h"), sw + ".h"), AutoJson.numOr(s.get("rotationDeg"), 0, sw + ".rotationDeg"),
                    nan, null, marginIn, alliance, autoOnly, enabled, source, mirrorOf);
        }
        if (CIRCLE.equals(type)) {
            return new KineticKeepOut(id, name, CIRCLE, AutoJson.num(s.get("cx"), sw + ".cx"),
                    AutoJson.num(s.get("cy"), sw + ".cy"), nan, nan, nan, AutoJson.pos(s.get("r"), sw + ".r"), null,
                    marginIn, alliance, autoOnly, enabled, source, mirrorOf);
        }
        if (POLYGON.equals(type)) {
            List<Object> pts = AutoJson.arr(s.get("points"), sw + ".points");
            double[] flat = new double[pts.size() * 2];
            for (int k = 0; k < pts.size(); k++) {
                double[] p = AutoJson.point(pts.get(k), sw + ".points[" + k + "]");
                flat[2 * k] = p[0];
                flat[2 * k + 1] = p[1];
            }
            if (pts.size() < 3) throw new IllegalArgumentException(sw + ".points needs at least 3 points");
            return new KineticKeepOut(id, name, POLYGON, nan, nan, nan, nan, nan, nan, flat, marginIn, alliance,
                    autoOnly, enabled, source, mirrorOf);
        }
        throw new IllegalArgumentException(sw + ".type must be rect, circle, or polygon");
    }

    public Map<String, Object> shapeJson() {
        if (RECT.equals(type)) {
            return Json.obj("type", RECT, "cx", cx, "cy", cy, "w", w, "h", h, "rotationDeg", rotationDeg);
        }
        if (CIRCLE.equals(type)) return Json.obj("type", CIRCLE, "cx", cx, "cy", cy, "r", r);
        List<Object> pts = new ArrayList<Object>();
        for (int k = 0; k + 1 < points.length; k += 2) pts.add(Json.obj("x", points[k], "y", points[k + 1]));
        return Json.obj("type", POLYGON, "points", pts);
    }

    public Map<String, Object> toJson() {
        Map<String, Object> m = Json.obj("id", id, "name", name, "shape", shapeJson(), "marginIn", marginIn,
                "alliance", alliance, "autoOnly", autoOnly, "enabled", enabled);
        if (source != null) m.put("source", source);
        if (mirrorOf != null) m.put("mirrorOf", mirrorOf);
        return m;
    }
}
