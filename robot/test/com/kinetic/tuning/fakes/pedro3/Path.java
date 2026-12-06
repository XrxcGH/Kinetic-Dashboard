package com.kinetic.tuning.fakes.pedro3;

/**
 * A path shaped like Pedro Pathing 3's (synthetic): a line or a Bézier curve with a heading interpolator, immutable
 * (each heading call returns a new path). Sampled once when built, so the follower does no math per loop beyond a
 * nearest-point search.
 */
public class Path {
    public static final int SAMPLES = 60;
    final Pose[] points;
    final Interpolator heading;
    final double[] x = new double[SAMPLES + 1], y = new double[SAMPLES + 1], s = new double[SAMPLES + 1],
            tangent = new double[SAMPLES + 1];

    Path(Pose[] points, Interpolator heading) {
        this.points = points;
        this.heading = heading;
        for (int i = 0; i <= SAMPLES; i++) {
            double u = (double) i / SAMPLES;
            x[i] = bezier(points, u, true);
            y[i] = bezier(points, u, false);
            if (i > 0) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
        }
        for (int i = 0; i <= SAMPLES; i++) {
            int a = Math.max(0, i - 1), b = Math.min(SAMPLES, i + 1);
            tangent[i] = Math.atan2(y[b] - y[a], x[b] - x[a]);
        }
    }

    private static double bezier(Pose[] p, double u, boolean xs) {
        double[] c = new double[p.length];
        for (int i = 0; i < p.length; i++) c[i] = xs ? p[i].x() : p[i].y();
        for (int n = p.length - 1; n > 0; n--) for (int i = 0; i < n; i++) c[i] = c[i] + (c[i + 1] - c[i]) * u;
        return c[0];
    }

    public double length() {
        return s[SAMPLES];
    }

    /** The heading the path asks for at sample i. */
    public double headingAt(int i) {
        return heading.interpolate(tangent[i], (double) i / SAMPLES);
    }

    public Path constant(double h) {
        return new Path(points, Interpolator.constant(h));
    }

    public Path linear(double start, double end) {
        return new Path(points, Interpolator.linear(start, end));
    }

    public Path tangent() {
        return new Path(points, Interpolator.tangent);
    }

    public Path reverseTangent() {
        return new Path(points, new Interpolator() {
            @Override
            public double interpolate(double tangentHeading, double t) {
                return tangentHeading + Math.PI;
            }
        });
    }

    public Path heading(Interpolator interpolator) {
        return new Path(points, interpolator);
    }

    /** Pedro 3 also has heading(double) (a constant); kept so a lookup by name has to pick the right one. */
    public double heading(double t) {
        return headingAt((int) Math.round(Math.max(0, Math.min(1, t)) * SAMPLES));
    }
}
