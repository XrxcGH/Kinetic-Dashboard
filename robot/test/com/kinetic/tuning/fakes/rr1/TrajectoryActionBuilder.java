package com.kinetic.tuning.fakes.rr1;

import java.util.ArrayList;
import java.util.List;

/**
 * Road Runner 1.0's TrajectoryActionBuilder shape (synthetic): lineToX and splineTo from a start pose, then build()
 * hands the sampled path (x, y, heading, and distance along it) to the drive's action factory.
 */
public class TrajectoryActionBuilder {
    /** How the drive turns a sampled path into its follow action (the quickstart's FollowTrajectoryAction). */
    public interface Factory {
        Action make(double[] x, double[] y, double[] heading, double[] s);
    }

    static final int STEPS = 40;
    private final Factory factory;
    private final List<double[]> pts = new ArrayList<double[]>();
    private double cx, cy, ch, tangent;

    public TrajectoryActionBuilder(Factory factory, double x, double y, double heading) {
        this.factory = factory;
        cx = x;
        cy = y;
        ch = heading;
        tangent = heading;
        pts.add(new double[]{x, y, heading});
    }

    /** A line along x to posX, the heading held. */
    public TrajectoryActionBuilder lineToX(double posX) {
        double x0 = cx;
        for (int i = 1; i <= STEPS; i++) pts.add(new double[]{x0 + (posX - x0) * i / STEPS, cy, ch});
        cx = posX;
        return this;
    }

    /** A cubic spline to pos ending at the tangent (the heading follows the tangent). */
    public TrajectoryActionBuilder splineTo(Vector2d pos, double endTangent) {
        double x0 = cx, y0 = cy, chord = Math.hypot(pos.x - x0, pos.y - y0);
        double t0x = chord * Math.cos(tangent), t0y = chord * Math.sin(tangent);
        double t1x = chord * Math.cos(endTangent), t1y = chord * Math.sin(endTangent);
        double px = x0, py = y0;
        for (int i = 1; i <= STEPS; i++) {
            double s = (double) i / STEPS;
            double h00 = 2 * s * s * s - 3 * s * s + 1, h10 = s * s * s - 2 * s * s + s;
            double h01 = -2 * s * s * s + 3 * s * s, h11 = s * s * s - s * s;
            double x = h00 * x0 + h10 * t0x + h01 * pos.x + h11 * t1x;
            double y = h00 * y0 + h10 * t0y + h01 * pos.y + h11 * t1y;
            double h = i == STEPS ? endTangent : Math.atan2(y - py, x - px);
            pts.add(new double[]{x, y, h});
            px = x;
            py = y;
        }
        pts.get(pts.size() - STEPS - 1)[2] = tangent;
        cx = pos.x;
        cy = pos.y;
        ch = endTangent;
        tangent = endTangent;
        return this;
    }

    public Action build() {
        int n = pts.size();
        double[] x = new double[n], y = new double[n], h = new double[n], s = new double[n];
        for (int i = 0; i < n; i++) {
            x[i] = pts.get(i)[0];
            y[i] = pts.get(i)[1];
            h[i] = pts.get(i)[2];
            if (i > 0) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
        }
        return factory.make(x, y, h, s);
    }
}
