package com.kinetic;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Builder for a field overlay (topic kind "field"). Units: inches and radians, in the current field frame.
 * <pre>
 *   Kinetic.field("Plan").poly(hive, "#f5c542", "rgba(245,197,66,0.2)").circle(x, y, 3, "red").send();
 * </pre>
 */
public final class FieldDraw {
    private final String name;
    private final List<Object> ops = new ArrayList<Object>();

    FieldDraw(String name) {
        this.name = name;
    }

    private FieldDraw add(Map<String, Object> op, String color) {
        if (color != null) op.put("color", color);
        ops.add(op);
        return this;
    }

    public FieldDraw circle(double x, double y, double r, String color) {
        return add(Json.obj("op", "circle", "x", x, "y", y, "r", r), color);
    }

    /** Polyline through [x0, y0, x1, y1, ...]. */
    public FieldDraw line(double[] pts, String color) {
        return add(Json.obj("op", "line", "pts", pts == null ? new double[0] : pts.clone()), color);
    }

    /** Closed polygon [x0, y0, x1, y1, ...]; fill may be null. */
    public FieldDraw poly(double[] pts, String color, String fill) {
        Map<String, Object> op = Json.obj("op", "poly", "pts", pts == null ? new double[0] : pts.clone());
        if (fill != null) op.put("fill", fill);
        return add(op, color);
    }

    /** Rectangle with its minimum corner at (x, y). */
    public FieldDraw rect(double x, double y, double w, double h, String color) {
        return add(Json.obj("op", "rect", "x", x, "y", y, "w", w, "h", h), color);
    }

    public FieldDraw text(double x, double y, String text, String color) {
        return add(Json.obj("op", "text", "x", x, "y", y, "text", text == null ? "" : text), color);
    }

    /** Robot outline at (x, y) with heading h (rad), width w and length l (inches). */
    public FieldDraw robot(double x, double y, double h, double w, double l, String color) {
        return add(Json.obj("op", "robot", "x", x, "y", y, "h", h, "w", w, "l", l), color);
    }

    /** Publishes the overlay as topic "Field/&lt;name&gt;". */
    public void send() {
        try {
            Kinetic.sendField(name, Json.write(Json.obj("frame", Kinetic.fieldFrame(), "ops", ops)));
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }
}
