package com.kinetic.adapt.fakes.dash;

/**
 * Fake of FTC Dashboard's {@code CanvasOp} and its operation classes: a private {@code type} on the base class and
 * private fields with FTC Dashboard's names on each subclass (FTC Dashboard master, 2026-09-07).
 */
public abstract class CanvasOp {
    private final OpType type;

    protected CanvasOp(OpType type) {
        this.type = type;
    }

    public static final class Circle extends CanvasOp {
        private final double x, y, radius;
        private final boolean stroke;

        public Circle(double x, double y, double radius, boolean stroke) {
            super(OpType.ROUND);
            this.x = x;
            this.y = y;
            this.radius = radius;
            this.stroke = stroke;
        }
    }

    public static final class Polygon extends CanvasOp {
        private final double[] xPoints, yPoints;
        private final boolean stroke;

        public Polygon(double[] xPoints, double[] yPoints, boolean stroke) {
            super(OpType.SHAPE);
            this.xPoints = xPoints;
            this.yPoints = yPoints;
            this.stroke = stroke;
        }
    }

    public static final class Polyline extends CanvasOp {
        private final double[] xPoints, yPoints;

        public Polyline(double[] xPoints, double[] yPoints) {
            super(OpType.POLY_LINE);
            this.xPoints = xPoints;
            this.yPoints = yPoints;
        }
    }

    public static final class Stroke extends CanvasOp {
        private final String color;

        public Stroke(String color) {
            super(OpType.PEN_COLOR);
            this.color = color;
        }
    }

    public static final class Fill extends CanvasOp {
        private final String color;

        public Fill(String color) {
            super(OpType.FILL_COLOR);
            this.color = color;
        }
    }

    public static final class StrokeWidth extends CanvasOp {
        private final int width;

        public StrokeWidth(int width) {
            super(OpType.STROKE_WIDTH);
            this.width = width;
        }
    }

    public static final class Alpha extends CanvasOp {
        private final double alpha;

        public Alpha(double alpha) {
            super(OpType.SET_ALPHA);
            this.alpha = alpha;
        }
    }

    public static final class Translate extends CanvasOp {
        private final double x, y;

        public Translate(double x, double y) {
            super(OpType.MOVE);
            this.x = x;
            this.y = y;
        }
    }

    public static final class Rotation extends CanvasOp {
        private final double rotation;

        public Rotation(double rotation) {
            super(OpType.TURN);
            this.rotation = rotation;
        }
    }

    public static final class Scale extends CanvasOp {
        private final double scaleX, scaleY;

        public Scale(double scaleX, double scaleY) {
            super(OpType.ZOOM);
            this.scaleX = scaleX;
            this.scaleY = scaleY;
        }
    }

    public static final class Text extends CanvasOp {
        private final String text;
        private final double x, y;
        private final String font;
        private final double theta;
        private final boolean stroke, usePageFrame;

        public Text(String text, double x, double y, String font, double theta, boolean stroke, boolean usePageFrame) {
            super(OpType.LABEL);
            this.text = text;
            this.x = x;
            this.y = y;
            this.font = font;
            this.theta = theta;
            this.stroke = stroke;
            this.usePageFrame = usePageFrame;
        }
    }

    public static final class Image extends CanvasOp {
        private final String path;
        private final double x, y, width, height, theta, pivotX, pivotY;
        private final boolean usePageFrame;

        public Image(String path, double x, double y, double width, double height, double theta, double pivotX,
                     double pivotY, boolean usePageFrame) {
            super(OpType.PICTURE);
            this.path = path;
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.theta = theta;
            this.pivotX = pivotX;
            this.pivotY = pivotY;
            this.usePageFrame = usePageFrame;
        }
    }

    public static final class Grid extends CanvasOp {
        private final double x, y, width, height;
        private final int numTicksX, numTicksY;
        private final double theta, pivotX, pivotY;
        private final boolean usePageFrame;

        public Grid(double x, double y, double width, double height, int numTicksX, int numTicksY, double theta,
                    double pivotX, double pivotY, boolean usePageFrame) {
            super(OpType.GRID_OP);
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.numTicksX = numTicksX;
            this.numTicksY = numTicksY;
            this.theta = theta;
            this.pivotX = pivotX;
            this.pivotY = pivotY;
            this.usePageFrame = usePageFrame;
        }
    }

    public static final class Spline extends CanvasOp {
        private final double ax, bx, cx, dx, ex, fx, ay, by, cy, dy, ey, fy;

        public Spline(double ax, double bx, double cx, double dx, double ex, double fx,
                      double ay, double by, double cy, double dy, double ey, double fy) {
            super(OpType.CURVE);
            this.ax = ax;
            this.bx = bx;
            this.cx = cx;
            this.dx = dx;
            this.ex = ex;
            this.fx = fx;
            this.ay = ay;
            this.by = by;
            this.cy = cy;
            this.dy = dy;
            this.ey = ey;
            this.fy = fy;
        }
    }

    /** A type the adapter does not know (logged once, skipped). */
    public static final class Blink extends CanvasOp {
        private final double rate;

        public Blink(double rate) {
            super(OpType.BLINK);
            this.rate = rate;
        }
    }
}
