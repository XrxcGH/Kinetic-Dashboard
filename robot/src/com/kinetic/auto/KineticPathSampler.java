// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static com.kinetic.auto.KineticAutoMath.ARC_STEPS;
import static com.kinetic.auto.KineticAutoMath.CORNER_DEG;
import static com.kinetic.auto.KineticAutoMath.CUSP_DEG;
import static com.kinetic.auto.KineticAutoMath.EPS_DERIV;
import static com.kinetic.auto.KineticAutoMath.EPS_LEN;
import static com.kinetic.auto.KineticAutoMath.MIN_PATH_LEN_IN;
import static com.kinetic.auto.KineticAutoMath.RAD2DEG;
import static com.kinetic.auto.KineticAutoMath.RES_IN;
import static com.kinetic.auto.KineticAutoMath.finite;

/**
 * Fixed-resolution arc-length sampling of a path's cubic Bezier segments, in the
 * path's own frame. Mirror of samplePath / distanceAtT / tAtDistance in app/src/autobuilder/math/trajectory.ts.
 * The constructor throws IllegalArgumentException with a user-facing message for invalid paths.
 */
public final class KineticPathSampler {
    /** One sample. */
    public static final class Sample {
        public final double x;
        public final double y;
        public final double distIn;
        /** Waypoint units (segment index + local u). */
        public final double t;
        public final double headingDeg;
        /** 1/in, signed, left positive. */
        public final double curvature;
        /** A tangent break above CORNER_DEG at this waypoint (velocity cap 0). */
        public final boolean corner;

        Sample(double x, double y, double distIn, double t, double headingDeg, double curvature, boolean corner) {
            this.x = x;
            this.y = y;
            this.distIn = distIn;
            this.t = t;
            this.headingDeg = headingDeg;
            this.curvature = curvature;
            this.corner = corner;
        }
    }

    /** A shorter piece is no way to drive (each half of it needs 1e-9 for its slopes). */
    private static final double MIN_PIECE_IN = 2e-9;

    private final int n;
    /** Per segment: P0x, P0y, P1x, P1y, P2x, P2y, P3x, P3y. */
    private final double[][] ctrl;
    /** Per segment arc-length table, ARC_STEPS + 1 entries. */
    private final double[][] tables;
    /** Arc length at the start of each segment; segStart[n − 1] = total. */
    private final double[] segStart;
    /** Global index of each waypoint's sample. */
    private final int[] waypointSample;
    private final double length;

    private final double[] xs;
    private final double[] ys;
    private final double[] dist;
    private final double[] ts;
    private final double[] heading;
    private final double[] curv;
    private final boolean[] corner;
    /** The travel headings into and out of a corner (deg); NaN elsewhere, and where a segment beside it has no length. */
    private final double[] turnIn;
    private final double[] turnOut;
    /** The curve turns back on itself between the sample before and this one. */
    private final boolean[] cusp;

    private List<Sample> sampleList;

    public KineticPathSampler(KineticPath path) {
        List<KineticPath.Waypoint> w = path == null ? null : path.waypoints;
        if (w == null || w.size() < 2) throw new IllegalArgumentException("A path needs at least two waypoints");
        n = w.size();
        for (int i = 0; i < n; i++) {
            KineticPath.Waypoint p = w.get(i);
            if (!finite(p.ax) || !finite(p.ay) || (p.prev != null && (!finite(p.prev[0]) || !finite(p.prev[1])))
                    || (p.next != null && (!finite(p.next[0]) || !finite(p.next[1])))) {
                throw new IllegalArgumentException("Waypoint " + (i + 1) + " has an invalid position");
            }
        }
        int segs = n - 1;
        ctrl = new double[segs][];
        tables = new double[segs][];
        segStart = new double[n];
        double[] pt = new double[2];
        for (int i = 0; i < segs; i++) {
            KineticPath.Waypoint a = w.get(i);
            KineticPath.Waypoint b = w.get(i + 1);
            double[] c = new double[8];
            c[0] = a.ax;
            c[1] = a.ay;
            c[2] = a.next != null ? a.next[0] : a.ax;
            c[3] = a.next != null ? a.next[1] : a.ay;
            c[4] = b.prev != null ? b.prev[0] : b.ax;
            c[5] = b.prev != null ? b.prev[1] : b.ay;
            c[6] = b.ax;
            c[7] = b.ay;
            ctrl[i] = c;
            double[] s = new double[ARC_STEPS + 1];
            point(c, 0, pt);
            double px = pt[0];
            double py = pt[1];
            for (int j = 1; j <= ARC_STEPS; j++) {
                point(c, (double) j / ARC_STEPS, pt);
                double dx = pt[0] - px;
                double dy = pt[1] - py;
                s[j] = s[j - 1] + Math.sqrt(dx * dx + dy * dy);
                px = pt[0];
                py = pt[1];
            }
            tables[i] = s;
            segStart[i + 1] = segStart[i] + s[ARC_STEPS];
        }
        length = segStart[n - 1];
        if (!(length >= MIN_PATH_LEN_IN)) throw new IllegalArgumentException("Path is too short to drive");

        int[] K = new int[segs];
        int total = 0;
        waypointSample = new int[n];
        for (int i = 0; i < segs; i++) {
            double Li = tables[i][ARC_STEPS];
            K[i] = Math.max(1, (int) Math.ceil(Li / RES_IN - 1e-9));
            waypointSample[i] = total;
            total += K[i];
        }
        waypointSample[n - 1] = total;
        int count = total + 1;
        xs = new double[count];
        ys = new double[count];
        dist = new double[count];
        ts = new double[count];
        heading = new double[count];
        curv = new double[count];
        corner = new boolean[count];
        turnIn = new double[count];
        turnOut = new double[count];
        cusp = new boolean[count];
        Arrays.fill(turnIn, Double.NaN);
        Arrays.fill(turnOut, Double.NaN);
        double[] d1 = new double[count * 2];
        double[] d2 = new double[2];
        double[] der = new double[2];
        int k = 0;
        for (int i = 0; i < segs; i++) {
            double Li = tables[i][ARC_STEPS];
            int last = i == segs - 1 ? K[i] : K[i] - 1;
            for (int m = 0; m <= last; m++) {
                double u;
                double d;
                if (i == segs - 1 && m == K[i]) {
                    u = 1;
                    dist[k] = length;
                    ts[k] = n - 1;
                } else {
                    d = m * Li / K[i];
                    u = uAtLocal(i, d);
                    dist[k] = segStart[i] + d;
                    ts[k] = i + u;
                }
                double[] c = ctrl[i];
                point(c, u, pt);
                xs[k] = pt[0];
                ys[k] = pt[1];
                deriv(c, u, der);
                d1[2 * k] = der[0];
                d1[2 * k + 1] = der[1];
                deriv2(c, u, d2);
                curv[k] = curvatureOf(der, d2);
                k++;
            }
        }
        // headings (needs neighbor positions for the zero-derivative fallback)
        for (int q = 0; q < count; q++) {
            double dx = d1[2 * q];
            double dy = d1[2 * q + 1];
            double mag = Math.sqrt(dx * dx + dy * dy);
            double h;
            if (mag >= EPS_DERIV) {
                h = Math.atan2(dy, dx) * RAD2DEG;
            } else {
                int a = Math.max(0, q - 1);
                int b = Math.min(count - 1, q + 1);
                double cx = xs[b] - xs[a];
                double cy = ys[b] - ys[a];
                if (Math.sqrt(cx * cx + cy * cy) >= EPS_LEN) {
                    h = Math.atan2(cy, cx) * RAD2DEG;
                } else {
                    h = q == 0 ? 0 : heading[q - 1];
                }
            }
            heading[q] = KineticAutoMath.wrapDeg(h);
        }
        // corners at interior waypoints
        for (int j = 1; j <= n - 2; j++) {
            double[] ci = ctrl[j - 1];
            double tix = 3 * (ci[6] - ci[4]);
            double tiy = 3 * (ci[7] - ci[5]);
            if (Math.sqrt(tix * tix + tiy * tiy) < EPS_DERIV) {
                tix = ci[6] - ci[2];
                tiy = ci[7] - ci[3];
                if (Math.sqrt(tix * tix + tiy * tiy) < EPS_DERIV) {
                    tix = ci[6] - ci[0];
                    tiy = ci[7] - ci[1];
                }
            }
            double[] co = ctrl[j];
            double tox = 3 * (co[2] - co[0]);
            double toy = 3 * (co[3] - co[1]);
            if (Math.sqrt(tox * tox + toy * toy) < EPS_DERIV) {
                tox = co[4] - co[0];
                toy = co[5] - co[1];
                if (Math.sqrt(tox * tox + toy * toy) < EPS_DERIV) {
                    tox = co[6] - co[0];
                    toy = co[7] - co[1];
                }
            }
            double hin = Math.atan2(tiy, tix) * RAD2DEG;
            double hout = Math.atan2(toy, tox) * RAD2DEG;
            if (Math.abs(KineticAutoMath.shortestDeltaDeg(hin, hout)) > CORNER_DEG) {
                int c = waypointSample[j];
                corner[c] = true;
                if (Math.sqrt(tix * tix + tiy * tiy) >= EPS_DERIV && Math.sqrt(tox * tox + toy * toy) >= EPS_DERIV) {
                    turnIn[c] = hin;
                    turnOut[c] = hout;
                }
            }
        }
        // cusps inside a segment (controls that make the curve turn back on itself, e.g. collinear controls past the
        // other anchor): the curvature there can read 0, so without a stop the robot would reverse at full speed
        for (int q = 1; q < count; q++) {
            if (!corner[q - 1] && !corner[q]
                    && Math.abs(KineticAutoMath.shortestDeltaDeg(heading[q - 1], heading[q])) > CUSP_DEG) {
                corner[q] = true;
                cusp[q] = true;
            }
        }
    }

    /**
     * The samples of s with more of them: without middle, two at each corner that has turn headings, facing in and out;
     * with it, one halfway before each sample q with middle[q].
     */
    private KineticPathSampler(KineticPathSampler s, int more, boolean[] middle) {
        n = s.n;
        ctrl = s.ctrl;
        tables = s.tables;
        segStart = s.segStart;
        length = s.length;
        int from = s.xs.length;
        int count = from + more;
        waypointSample = new int[n];
        xs = new double[count];
        ys = new double[count];
        dist = new double[count];
        ts = new double[count];
        heading = new double[count];
        curv = new double[count];
        corner = new boolean[count];
        turnIn = new double[count];
        turnOut = new double[count];
        cusp = new boolean[count];
        int k = 0;
        int j = 0;
        for (int q = 0; q < from; q++) {
            if (middle != null && middle[q]) middle(s, q, k++);
            boolean turn = middle == null && !Double.isNaN(s.turnIn[q]);
            for (int m = turn ? 0 : 1; m < 2; m++) {
                xs[k] = s.xs[q];
                ys[k] = s.ys[q];
                dist[k] = s.dist[q];
                ts[k] = s.ts[q];
                heading[k] = turn ? KineticAutoMath.wrapDeg(m == 0 ? s.turnIn[q] : s.turnOut[q]) : s.heading[q];
                curv[k] = s.curv[q];
                corner[k] = s.corner[q];
                turnIn[k] = s.turnIn[q];
                turnOut[k] = s.turnOut[q];
                cusp[k] = s.cusp[q];
                k++;
            }
            while (j < n && s.waypointSample[j] == q) waypointSample[j++] = k - 1;
        }
        if (middle != null) return;
        // a curve that turns back on itself right beside a stop: only now does each corner have its heading on that side
        for (int q = 1; q < count; q++) {
            if (headed(q - 1) && headed(q) && dist[q] - dist[q - 1] >= 1e-12
                    && Math.abs(KineticAutoMath.shortestDeltaDeg(heading[q - 1], heading[q])) > CUSP_DEG) {
                corner[q] = true;
                cusp[q] = true;
            }
        }
    }

    /** False at a corner without turn headings: its heading can be the one of either side. */
    private boolean headed(int k) {
        return !corner[k] || cusp[k] || !Double.isNaN(turnIn[k]);
    }

    /** Signed curvature from the first and second derivative; 0 where the curve has no direction. */
    private static double curvatureOf(double[] d1, double[] d2) {
        double mag = Math.sqrt(d1[0] * d1[0] + d1[1] * d1[1]);
        return mag >= EPS_DERIV ? (d1[0] * d2[1] - d1[1] * d2[0]) / (mag * mag * mag) : 0;
    }

    /**
     * Sample k: halfway between the samples q - 1 and q of s, on the straight line that the target takes there. Its
     * curvature is the curve's own at that place where this is less than the average of the two ends: a very short
     * handle gives an end a huge one, where the robot stands, and the average would slow the middle to a creep.
     */
    private void middle(KineticPathSampler s, int q, int k) {
        xs[k] = (s.xs[q - 1] + s.xs[q]) / 2;
        ys[k] = (s.ys[q - 1] + s.ys[q]) / 2;
        dist[k] = (s.dist[q - 1] + s.dist[q]) / 2;
        ts[k] = (s.ts[q - 1] + s.ts[q]) / 2;
        heading[k] = KineticAutoMath.wrapDeg(s.heading[q - 1]
                + KineticAutoMath.shortestDeltaDeg(s.heading[q - 1], s.heading[q]) / 2);
        int i = (int) s.ts[q - 1];
        double u = ts[k] - i;
        double[] d1 = new double[2];
        double[] d2 = new double[2];
        deriv(ctrl[i], u, d1);
        deriv2(ctrl[i], u, d2);
        double own = curvatureOf(d1, d2);
        double mean = (s.curv[q - 1] + s.curv[q]) / 2;
        // a middle without a direction says nothing about how the curve bends: the average stays
        curv[k] = Math.sqrt(d1[0] * d1[0] + d1[1] * d1[1]) >= EPS_DERIV && Math.abs(own) < Math.abs(mean) ? own : mean;
        turnIn[k] = turnOut[k] = Double.NaN;
    }

    /** The sampling for a drive that turns on the spot: two samples at each corner of a waypoint, facing in and out. */
    KineticPathSampler withTurns() {
        int turns = 0;
        for (double h : turnIn) if (!Double.isNaN(h)) turns++;
        return turns == 0 ? this : new KineticPathSampler(this, turns, null);
    }

    /**
     * The sampling with one more sample in the middle of each piece that has a stop at both of its ends: with speed 0 at
     * both, the target would not move. Where the drive turns on its way through a cusp (onSpot), the turn moves it.
     */
    KineticPathSampler withMiddles(boolean onSpot, boolean startsAtRest, boolean endsAtRest) {
        int last = xs.length - 1;
        boolean[] middle = new boolean[last + 1];
        int more = 0;
        boolean rest = startsAtRest || corner[0] || (onSpot && cusp[1]);
        for (int k = 1; k <= last; k++) {
            boolean before = rest;
            rest = corner[k] || (k == last ? endsAtRest : onSpot && cusp[k + 1]);
            if (before && rest && !(onSpot && cusp[k]) && dist[k] - dist[k - 1] >= MIN_PIECE_IN) {
                middle[k] = true;
                more++;
            }
        }
        return more == 0 ? this : new KineticPathSampler(this, more, middle);
    }

    // ------------------------------------------------------------------------------------------------ Bezier (2.3)

    /** B(u) of a control array (P0x, P0y, ..., P3y) into out. */
    static void point(double[] c, double u, double[] out) {
        double a = 1 - u;
        double k0 = a * a * a;
        double k1 = 3 * a * a * u;
        double k2 = 3 * a * u * u;
        double k3 = u * u * u;
        out[0] = k0 * c[0] + k1 * c[2] + k2 * c[4] + k3 * c[6];
        out[1] = k0 * c[1] + k1 * c[3] + k2 * c[5] + k3 * c[7];
    }

    /** B'(u). */
    static void deriv(double[] c, double u, double[] out) {
        double a = 1 - u;
        double k0 = 3 * a * a;
        double k1 = 6 * a * u;
        double k2 = 3 * u * u;
        out[0] = k0 * (c[2] - c[0]) + k1 * (c[4] - c[2]) + k2 * (c[6] - c[4]);
        out[1] = k0 * (c[3] - c[1]) + k1 * (c[5] - c[3]) + k2 * (c[7] - c[5]);
    }

    /** B''(u). */
    static void deriv2(double[] c, double u, double[] out) {
        double a = 1 - u;
        out[0] = 6 * a * (c[4] - 2 * c[2] + c[0]) + 6 * u * (c[6] - 2 * c[4] + c[2]);
        out[1] = 6 * a * (c[5] - 2 * c[3] + c[1]) + 6 * u * (c[7] - 2 * c[5] + c[3]);
    }

    /** Local u at arc length d within segment i. */
    private double uAtLocal(int i, double d) {
        double[] s = tables[i];
        // smallest j in [0, ARC_STEPS − 1] with s[j + 1] >= d (s is non-decreasing)
        int lo = 0;
        int hi = ARC_STEPS - 1;
        if (!(s[ARC_STEPS] >= d)) {
            lo = ARC_STEPS - 1;
        } else {
            while (lo < hi) {
                int mid = (lo + hi) >>> 1;
                if (s[mid + 1] >= d) hi = mid;
                else lo = mid + 1;
            }
        }
        int j = lo;
        double span = s[j + 1] - s[j];
        double frac = span > 1e-12 ? (d - s[j]) / span : 0;
        if (frac < 0) frac = 0;
        if (frac > 1) frac = 1;
        return (j + frac) / ARC_STEPS;
    }

    // ------------------------------------------------------------------------------------------------ t <-> distance (2.5)

    public double distanceAtT(double t) {
        double tc = KineticAutoMath.clamp(t, 0, n - 1);
        if (Double.isNaN(tc)) tc = 0;
        int i = Math.min((int) Math.floor(tc), n - 2);
        double u = tc - i;
        int j = Math.min((int) Math.floor(u * ARC_STEPS), ARC_STEPS - 1);
        double f = u * ARC_STEPS - j;
        double[] s = tables[i];
        return segStart[i] + s[j] + f * (s[j + 1] - s[j]);
    }

    public double tAtDistance(double d) {
        double dc = KineticAutoMath.clamp(d, 0, length);
        if (Double.isNaN(dc)) dc = 0;
        int i = 0;
        for (int m = n - 2; m >= 0; m--) {
            if (segStart[m] <= dc) {
                i = m;
                break;
            }
        }
        return i + uAtLocal(i, dc - segStart[i]);
    }

    // ------------------------------------------------------------------------------------------------ access

    /** Number of samples (N + 1). */
    public int count() {
        return xs.length;
    }

    public double x(int k) {
        return xs[k];
    }

    public double y(int k) {
        return ys[k];
    }

    public double distAt(int k) {
        return dist[k];
    }

    public double tAt(int k) {
        return ts[k];
    }

    public double headingAt(int k) {
        return heading[k];
    }

    public double curvatureAt(int k) {
        return curv[k];
    }

    public boolean cornerAt(int k) {
        return corner[k];
    }

    /** True when the curve turns back on itself between sample k - 1 and k. */
    boolean cuspAt(int k) {
        return cusp[k];
    }

    /** Global sample index of waypoint j. */
    public int waypointSampleIndex(int j) {
        return waypointSample[j];
    }

    public int waypointCount() {
        return n;
    }

    public double lengthIn() {
        return length;
    }

    /** Arc length at the start of segment i (i = n − 1 gives the total). */
    public double segmentStart(int i) {
        return segStart[i];
    }

    /** Position on the curve at waypoint t (exact Bezier evaluation), {x, y}. */
    public double[] pointAtT(double t) {
        double tc = KineticAutoMath.clamp(t, 0, n - 1);
        if (Double.isNaN(tc)) tc = 0;
        int i = Math.min((int) Math.floor(tc), n - 2);
        double[] out = new double[2];
        point(ctrl[i], tc - i, out);
        return out;
    }

    /** The samples as objects (built once on first use). */
    public List<Sample> samples() {
        if (sampleList == null) {
            List<Sample> l = new ArrayList<Sample>(xs.length);
            for (int k = 0; k < xs.length; k++) {
                l.add(new Sample(xs[k], ys[k], dist[k], ts[k], heading[k], curv[k], corner[k]));
            }
            sampleList = Collections.unmodifiableList(l);
        }
        return sampleList;
    }
}
