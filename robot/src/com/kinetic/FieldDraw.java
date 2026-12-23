// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Builder for a field overlay (topic kind "field"). Units: inches and radians, in the current field frame.
 * <pre>
 *   Kinetic.field("Plan").poly(hive, "#f5c542", "rgba(245,197,66,0.2)").circle(x, y, 3, "red").send();
 *   Kinetic.field("Zones").width(3).rect(0, 0, 24, 24, "#3f51b5", null).line(pts, "#4caf50", 1, true).send();
 * </pre>
 *
 * <p>Each operation matches one {@code FieldOp} of the dashboard's protocol: {@code circle}, {@code line},
 * {@code poly}, {@code rect}, {@code text}, and {@code robot}. A {@code color} is a CSS color ({@code "#rrggbb"},
 * {@code "#rrggbbaa"}, {@code "rgba(...)"}, or a name); null leaves the dashboard's default. Line widths and text sizes
 * are screen pixels, so a drawing reads the same at every zoom. While competition mode is on, every operation returns
 * at once and {@link #send()} publishes nothing.
 */
public final class FieldDraw {
    private final String name;
    private final List<Object> ops = new ArrayList<Object>();
    /** The line width (pixels) for the circles, lines, polygons, and rectangles added after {@link #width}; NaN = none. */
    private double width = Double.NaN;

    FieldDraw(String name) {
        this.name = name;
    }

    private static boolean positive(double w) {
        return w > 0 && !Double.isInfinite(w);
    }

    private FieldDraw add(Map<String, Object> op, String color) {
        if (color != null) op.put("color", color);
        ops.add(op);
        return this;
    }

    /** Adds a width to a shape that takes one (circle, line, poly, rect): {@code w} when positive, else the default. */
    private FieldDraw addShape(Map<String, Object> op, String color, double w) {
        double use = positive(w) ? w : width;
        if (positive(use)) op.put("width", use);
        return add(op, color);
    }

    /**
     * Sets the line width for the circles, lines, polygons, and rectangles added after this call (text and robot
     * outlines have no width). A width given to {@link #line(double[], String, double, boolean)} wins over it.
     *
     * @param px line width in screen pixels; zero, a negative value, NaN, or infinity clears it (the dashboard's
     *           default of 2 px)
     * @return this builder
     */
    public FieldDraw width(double px) {
        width = positive(px) ? px : Double.NaN;
        return this;
    }

    /** Circle outline at (x, y) with radius r (inches). Same as {@code circle(x, y, r, color, null)}. */
    public FieldDraw circle(double x, double y, double r, String color) {
        return circle(x, y, r, color, null);
    }

    /**
     * Circle at (x, y) with radius r (inches), outlined in {@code color} and filled with {@code fill}.
     *
     * @param x     center x (inches)
     * @param y     center y (inches)
     * @param r     radius (inches)
     * @param color outline color, or null for the default
     * @param fill  fill color, or null for an outline only
     * @return this builder
     */
    public FieldDraw circle(double x, double y, double r, String color, String fill) {
        if (Kinetic.off()) return this;
        Map<String, Object> op = Json.obj("op", "circle", "x", x, "y", y, "r", r);
        if (fill != null) op.put("fill", fill);
        return addShape(op, color, Double.NaN);
    }

    /** Polyline through [x0, y0, x1, y1, ...]. */
    public FieldDraw line(double[] pts, String color) {
        return line(pts, color, Double.NaN, false);
    }

    /**
     * Polyline through [x0, y0, x1, y1, ...] (inches), solid or dashed.
     *
     * @param pts   points as x, y pairs; null draws nothing
     * @param color line color, or null for the default
     * @param width line width in screen pixels; zero, a negative value, or NaN uses {@link #width(double)}'s value
     * @param dash  true for a dashed line
     * @return this builder
     */
    public FieldDraw line(double[] pts, String color, double width, boolean dash) {
        if (Kinetic.off()) return this;
        Map<String, Object> op = Json.obj("op", "line", "pts", pts == null ? new double[0] : pts.clone());
        if (dash) op.put("dash", Boolean.TRUE);
        return addShape(op, color, width);
    }

    /** Closed polygon [x0, y0, x1, y1, ...]; fill may be null. */
    public FieldDraw poly(double[] pts, String color, String fill) {
        if (Kinetic.off()) return this;
        Map<String, Object> op = Json.obj("op", "poly", "pts", pts == null ? new double[0] : pts.clone());
        if (fill != null) op.put("fill", fill);
        return addShape(op, color, Double.NaN);
    }

    /** Rectangle outline with its minimum corner at (x, y). Same as {@code rect(x, y, w, h, color, null)}. */
    public FieldDraw rect(double x, double y, double w, double h, String color) {
        return rect(x, y, w, h, color, null);
    }

    /**
     * Rectangle with its minimum corner at (x, y), outlined in {@code color} and filled with {@code fill}. Its sides run
     * along the frame's axes.
     *
     * @param x     minimum corner x (inches)
     * @param y     minimum corner y (inches)
     * @param w     size along x (inches)
     * @param h     size along y (inches)
     * @param color outline color, or null for the default
     * @param fill  fill color, or null for an outline only
     * @return this builder
     */
    public FieldDraw rect(double x, double y, double w, double h, String color, String fill) {
        if (Kinetic.off()) return this;
        Map<String, Object> op = Json.obj("op", "rect", "x", x, "y", y, "w", w, "h", h);
        if (fill != null) op.put("fill", fill);
        return addShape(op, color, Double.NaN);
    }

    /** Text label at (x, y) (inches) in the default size. Same as {@code text(x, y, text, color, 0)}. */
    public FieldDraw text(double x, double y, String text, String color) {
        return text(x, y, text, color, Double.NaN);
    }

    /**
     * Text label at (x, y) (inches). The dashboard may move the label beside the point so it does not cover other
     * marks, and never draws it smaller than its smallest readable size.
     *
     * @param x     anchor x (inches)
     * @param y     anchor y (inches)
     * @param text  the label; null is drawn as empty
     * @param color text color, or null for the default
     * @param size  font size in screen pixels; zero, a negative value, or NaN uses the default (12 px)
     * @return this builder
     */
    public FieldDraw text(double x, double y, String text, String color, double size) {
        if (Kinetic.off()) return this;
        Map<String, Object> op = Json.obj("op", "text", "x", x, "y", y, "text", text == null ? "" : text);
        if (positive(size)) op.put("size", size);
        return add(op, color);
    }

    /** Robot outline at (x, y) with heading h (rad), width w and length l (inches). */
    public FieldDraw robot(double x, double y, double h, double w, double l, String color) {
        if (Kinetic.off()) return this;
        return add(Json.obj("op", "robot", "x", x, "y", y, "h", h, "w", w, "l", l), color);
    }

    /** Publishes the overlay as topic "Field/&lt;name&gt;". */
    public void send() {
        if (Kinetic.off()) return;
        try {
            FieldTopics.sendField(name, Json.write(Json.obj("frame", Kinetic.fieldFrame(), "ops", ops)));
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }
}
