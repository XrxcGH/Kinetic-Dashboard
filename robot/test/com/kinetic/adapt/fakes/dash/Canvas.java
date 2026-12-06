package com.kinetic.adapt.fakes.dash;

import java.util.ArrayList;
import java.util.List;

/**
 * Fake of FTC Dashboard's {@code Canvas}: a private {@code ops} list and the drawing methods that fill it (FTC
 * Dashboard's names). {@link #strokeLine} is the exception: it adds a bare {@code double[]} (an object with no
 * {@code type} field), the shape the older adapter test uses for an operation the adapter cannot read.
 */
public class Canvas {
    private final List<Object> ops = new ArrayList<Object>();

    /** Adds an object with no {@code type} field (not FTC Dashboard's behavior; see the class comment). */
    public Canvas strokeLine(double x1, double y1, double x2, double y2) {
        ops.add(new double[]{x1, y1, x2, y2});
        return this;
    }

    public Canvas add(Object op) {
        ops.add(op);
        return this;
    }

    public Canvas strokeCircle(double x, double y, double radius) {
        return add(new CanvasOp.Circle(x, y, radius, true));
    }

    public Canvas fillCircle(double x, double y, double radius) {
        return add(new CanvasOp.Circle(x, y, radius, false));
    }

    public Canvas fillPolygon(double[] xPoints, double[] yPoints) {
        return add(new CanvasOp.Polygon(xPoints, yPoints, false));
    }

    public Canvas strokePolyline(double[] xPoints, double[] yPoints) {
        return add(new CanvasOp.Polyline(xPoints, yPoints));
    }

    public Canvas setStroke(String color) {
        return add(new CanvasOp.Stroke(color));
    }

    public Canvas setFill(String color) {
        return add(new CanvasOp.Fill(color));
    }

    public Canvas setStrokeWidth(int width) {
        return add(new CanvasOp.StrokeWidth(width));
    }

    public Canvas setAlpha(double alpha) {
        return add(new CanvasOp.Alpha(alpha));
    }

    public Canvas setTranslation(double x, double y) {
        return add(new CanvasOp.Translate(x, y));
    }

    public Canvas setRotation(double radians) {
        return add(new CanvasOp.Rotation(radians));
    }

    public Canvas setScale(double scaleX, double scaleY) {
        return add(new CanvasOp.Scale(scaleX, scaleY));
    }

    public Canvas fillText(String text, double x, double y, String font, double theta, boolean usePageFrame) {
        return add(new CanvasOp.Text(text, x, y, font, theta, false, usePageFrame));
    }

    public Canvas strokeText(String text, double x, double y, String font, double theta, boolean usePageFrame) {
        return add(new CanvasOp.Text(text, x, y, font, theta, true, usePageFrame));
    }

    public Canvas drawImage(String path, double x, double y, double width, double height) {
        return add(new CanvasOp.Image(path, x, y, width, height, 0, 0, 0, false));
    }

    public Canvas drawGrid(double x, double y, double width, double height, int numTicksX, int numTicksY) {
        return add(new CanvasOp.Grid(x, y, width, height, numTicksX, numTicksY, 0, 0, 0, false));
    }

    public Canvas strokeSpline(double ax, double bx, double cx, double dx, double ex, double fx,
                               double ay, double by, double cy, double dy, double ey, double fy) {
        return add(new CanvasOp.Spline(ax, bx, cx, dx, ex, fx, ay, by, cy, dy, ey, fy));
    }
}
