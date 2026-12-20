// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.adapt.KineticAdapters;

import java.util.ArrayList;
import java.util.List;
import java.util.SortedMap;
import java.util.TreeMap;

/**
 * The first {@link InteropDemo} part: a synthetic FTC Dashboard-style telemetry packet and field drawing, mirrored by the
 * real {@link KineticAdapters#ftcDashboardPacket(Object, String)} under the prefix {@value #PREFIX}. The app then shows
 * the values as {@code Dash/x}, {@code Dash/y}, {@code Dash/heading (deg)}, and {@code Dash/lap}, the log lines in the
 * Kinetic log, and the drawing as {@code Field/Dash/Overlay} (role {@code fieldOverlay}).
 *
 * <p>The nested classes are written from scratch. They copy no code, only the member shapes the adapter reads: a packet
 * with {@code data}, {@code log}, {@code field}, and {@code fieldOverlay}; a canvas with {@code ops}; and operations with
 * an enum {@code type} plus the fields of their kind. The drawing is a generic robot driving a figure eight around the
 * field center (FTC Dashboard coordinates: inches, origin at the center), with every operation kind but images, and the
 * packet's field canvas starts with a default-field prefix the adapter drops.
 */
public final class DemoPacket {
    private DemoPacket() {
    }

    /** The topic prefix: values under {@code Dash/}, the drawing as {@code Field/Dash/Overlay}. */
    public static final String PREFIX = "Dash";
    /** One figure eight takes this long (s). */
    static final double LAP_S = 20;
    /** The figure eight's half width and half height (in). */
    static final double HALF_W = 36, HALF_H = 24;
    /** The robot's drawn radius (in). */
    static final double ROBOT_R = 9;
    /** Trail points (one every {@link #TRAIL_DT_S}). */
    static final int TRAIL_POINTS = 24;
    static final double TRAIL_DT_S = 0.25;

    public static void start() {
        // nothing to set up: every packet is built from the simulator clock alone
    }

    public static void loop(double tS) {
        KineticAdapters.ftcDashboardPacket(build(tS), PREFIX);
    }

    /** The packet for simulator time {@code tS}, as team code would build it in one loop. */
    static Packet build(double tS) {
        Packet p = new Packet();
        double x = poseX(tS), y = poseY(tS), h = headingRad(tS);
        int lap = (int) Math.floor(Math.max(0, tS) / LAP_S) + 1;
        p.put("x", round2(x));
        p.put("y", round2(y));
        p.put("heading (deg)", round2(Math.toDegrees(h)));
        p.put("lap", lap);
        p.addLine("Interop demo: lap " + lap + " of the figure eight");

        Canvas o = p.fieldOverlay();
        // a goal zone in one corner: translucent fill, then its outline and a grid
        o.setAlpha(0.25).setFill("#4a78b5")
                .fillPolygon(new double[]{48, 70, 70, 48}, new double[]{48, 48, 70, 70})
                .setAlpha(1.0).setStroke("#4a78b5").setStrokeWidth(1)
                .strokePolygon(new double[]{48, 70, 70, 48}, new double[]{48, 48, 70, 70})
                .drawGrid(48, 48, 22, 22, 3, 3);
        // a planned path as one quintic spline (u from 0 to 1): x = 96u - 48, y = -48 + 48u - 48u^2
        o.setStroke("#7a756c").strokeSpline(0, 0, 0, 0, 96, -48, 0, 0, 0, -48, 48, -48);
        // the trail: where the robot was over the last few seconds
        double[] tx = new double[TRAIL_POINTS], ty = new double[TRAIL_POINTS];
        for (int i = 0; i < TRAIL_POINTS; i++) {
            double t = tS - (TRAIL_POINTS - 1 - i) * TRAIL_DT_S;
            tx[i] = poseX(t);
            ty[i] = poseY(t);
        }
        o.setStroke("#3f8f5f").setStrokeWidth(2).strokePolyline(tx, ty);
        // the robot: a circle with a heading line, then an arrow drawn in the robot's own frame
        o.setStroke("#c8553d").setStrokeWidth(1).strokeCircle(x, y, ROBOT_R)
                .strokeLine(x, y, x + ROBOT_R * Math.cos(h), y + ROBOT_R * Math.sin(h));
        o.setTranslation(x, y).setRotation(h).setScale(1, 1)
                .setFill("#c8553d").fillPolygon(new double[]{6, -3, -3}, new double[]{0, 3, -3})
                .setTranslation(0, 0).setRotation(0).setScale(1, 1);
        // back in the field frame: a dot at the field center
        o.setFill("#c8553d").fillCircle(0, 0, 1.5);
        o.setFill("#3b3a36").fillText("Demo robot", x - 12, y + ROBOT_R + 4, "8px sans-serif", 0, false);
        return p;
    }

    static double poseX(double t) {
        return HALF_W * Math.sin(2 * Math.PI * t / LAP_S);
    }

    static double poseY(double t) {
        return HALF_H * Math.sin(4 * Math.PI * t / LAP_S);
    }

    /** The direction of travel (rad, counterclockwise from +x). */
    static double headingRad(double t) {
        double w = 2 * Math.PI / LAP_S;
        return Math.atan2(HALF_H * 2 * w * Math.cos(2 * w * t), HALF_W * w * Math.cos(w * t));
    }

    private static double round2(double v) {
        return Math.round(v * 100) / 100.0;
    }

    // ---------------------------------------------------------------- synthetic member shapes (written from scratch)

    /** A telemetry packet shape: a sorted text map, log lines, and two canvases (the field, then the overlay). */
    static final class Packet {
        private final SortedMap<String, String> data = new TreeMap<String, String>();
        private final List<String> log = new ArrayList<String>();
        private final Canvas field = new Canvas();
        private final Canvas fieldOverlay = new Canvas();

        Packet() {
            field.defaultField();
        }

        Packet put(String key, Object value) {
            data.put(key, String.valueOf(value));
            return this;
        }

        Packet addLine(String line) {
            log.add(line);
            return this;
        }

        Canvas fieldOverlay() {
            return fieldOverlay;
        }

        int dataSize() {
            return data.size();
        }

        int logSize() {
            return log.size();
        }

        int fieldCanvasSize() {
            return field.size();
        }
    }

    /** A canvas shape: a list of operations, added by small builders. */
    static final class Canvas {
        private final List<Op> ops = new ArrayList<Op>();

        /** The default-field prefix: alpha 0.4, a field image, alpha 1.0, and a 7 by 7 grid (the adapter drops it). */
        void defaultField() {
            setAlpha(0.4);
            Image img = new Image();
            img.path = "/demo/field.png";
            img.x = -72;
            img.y = 72;
            img.width = 144;
            img.height = 144;
            ops.add(img);
            setAlpha(1.0);
            drawGrid(0, 0, 144, 144, 7, 7);
        }

        Canvas strokeCircle(double x, double y, double r) {
            return add(new Circle(x, y, r, true));
        }

        Canvas fillCircle(double x, double y, double r) {
            return add(new Circle(x, y, r, false));
        }

        Canvas strokePolygon(double[] xs, double[] ys) {
            return add(new Polygon(xs, ys, true));
        }

        Canvas fillPolygon(double[] xs, double[] ys) {
            return add(new Polygon(xs, ys, false));
        }

        Canvas strokePolyline(double[] xs, double[] ys) {
            Polyline l = new Polyline();
            l.xPoints = xs.clone();
            l.yPoints = ys.clone();
            return add(l);
        }

        Canvas strokeLine(double x1, double y1, double x2, double y2) {
            return strokePolyline(new double[]{x1, x2}, new double[]{y1, y2});
        }

        Canvas setStroke(String color) {
            return add(new Color(Type.STROKE, color));
        }

        Canvas setFill(String color) {
            return add(new Color(Type.FILL, color));
        }

        Canvas setStrokeWidth(int width) {
            StrokeWidth s = new StrokeWidth();
            s.width = width;
            return add(s);
        }

        Canvas setAlpha(double alpha) {
            Alpha a = new Alpha();
            a.alpha = alpha;
            return add(a);
        }

        Canvas setTranslation(double x, double y) {
            Translate t = new Translate();
            t.x = x;
            t.y = y;
            return add(t);
        }

        Canvas setRotation(double rad) {
            Rotation r = new Rotation();
            r.rotation = rad;
            return add(r);
        }

        Canvas setScale(double sx, double sy) {
            Scale s = new Scale();
            s.scaleX = sx;
            s.scaleY = sy;
            return add(s);
        }

        Canvas fillText(String text, double x, double y, String font, double theta, boolean pageFrame) {
            Text t = new Text();
            t.text = text;
            t.x = x;
            t.y = y;
            t.font = font;
            t.theta = theta;
            t.stroke = false;
            t.usePageFrame = pageFrame;
            return add(t);
        }

        Canvas drawGrid(double x, double y, double w, double h, int ticksX, int ticksY) {
            Grid g = new Grid();
            g.x = x;
            g.y = y;
            g.width = w;
            g.height = h;
            g.numTicksX = ticksX;
            g.numTicksY = ticksY;
            return add(g);
        }

        Canvas strokeSpline(double ax, double bx, double cx, double dx, double ex, double fx,
                            double ay, double by, double cy, double dy, double ey, double fy) {
            Spline s = new Spline();
            s.ax = ax;
            s.bx = bx;
            s.cx = cx;
            s.dx = dx;
            s.ex = ex;
            s.fx = fx;
            s.ay = ay;
            s.by = by;
            s.cy = cy;
            s.dy = dy;
            s.ey = ey;
            s.fy = fy;
            return add(s);
        }

        int size() {
            return ops.size();
        }

        private Canvas add(Op op) {
            ops.add(op);
            return this;
        }
    }

    /** Operation kinds; the adapter matches constant names with underscores removed and case ignored. */
    enum Type {
        CIRCLE, POLYGON, POLYLINE, STROKE, FILL, STROKE_WIDTH, ALPHA, TRANSLATE, ROTATION, SCALE, TEXT, IMAGE, GRID, SPLINE
    }

    abstract static class Op {
        final Type type;

        Op(Type type) {
            this.type = type;
        }
    }

    static final class Circle extends Op {
        final double x, y, radius;
        final boolean stroke;

        Circle(double x, double y, double radius, boolean stroke) {
            super(Type.CIRCLE);
            this.x = x;
            this.y = y;
            this.radius = radius;
            this.stroke = stroke;
        }
    }

    static final class Polygon extends Op {
        final double[] xPoints, yPoints;
        final boolean stroke;

        Polygon(double[] xs, double[] ys, boolean stroke) {
            super(Type.POLYGON);
            xPoints = xs.clone();
            yPoints = ys.clone();
            this.stroke = stroke;
        }
    }

    static final class Polyline extends Op {
        double[] xPoints, yPoints;

        Polyline() {
            super(Type.POLYLINE);
        }
    }

    static final class Color extends Op {
        final String color;

        Color(Type type, String color) {
            super(type);
            this.color = color;
        }
    }

    static final class StrokeWidth extends Op {
        int width;

        StrokeWidth() {
            super(Type.STROKE_WIDTH);
        }
    }

    static final class Alpha extends Op {
        double alpha;

        Alpha() {
            super(Type.ALPHA);
        }
    }

    static final class Translate extends Op {
        double x, y;

        Translate() {
            super(Type.TRANSLATE);
        }
    }

    static final class Rotation extends Op {
        double rotation;

        Rotation() {
            super(Type.ROTATION);
        }
    }

    static final class Scale extends Op {
        double scaleX, scaleY;

        Scale() {
            super(Type.SCALE);
        }
    }

    static final class Text extends Op {
        String text, font;
        double x, y, theta;
        boolean stroke, usePageFrame;

        Text() {
            super(Type.TEXT);
        }
    }

    static final class Image extends Op {
        String path;
        double x, y, width, height, theta, pivotX, pivotY;
        boolean usePageFrame;

        Image() {
            super(Type.IMAGE);
        }
    }

    static final class Grid extends Op {
        double x, y, width, height, theta, pivotX, pivotY;
        int numTicksX, numTicksY;
        boolean usePageFrame;

        Grid() {
            super(Type.GRID);
        }
    }

    static final class Spline extends Op {
        double ax, bx, cx, dx, ex, fx, ay, by, cy, dy, ey, fy;

        Spline() {
            super(Type.SPLINE);
        }
    }
}
