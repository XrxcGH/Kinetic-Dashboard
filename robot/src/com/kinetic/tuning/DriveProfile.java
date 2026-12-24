// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.ArrayList;
import java.util.List;

/**
 * A drive test's reference: straight moves and in-place turns back to back, in the frame of the robot's start pose.
 * {@link #sample} gives {x, y, rot, dir, v, a, w, alpha, segment}.
 */
final class DriveProfile {
    static final int X = 0, Y = 1, ROT = 2, DIR = 3, V = 4, A = 5, W = 6, ALPHA = 7, SEG = 8, SIZE = 9;
    final List<Segment> segs = new ArrayList<Segment>();
    double dur;
    private final double[] sva = new double[3];

    DriveProfile add(Segment s) {
        s.t0 = dur;
        segs.add(s);
        dur += s.prof.dur;
        return this;
    }

    void sample(double t, double[] out) {
        int k = 0;
        while (k < segs.size() - 1 && t >= segs.get(k).t0 + segs.get(k).prof.dur) k++;
        Segment s = segs.get(k);
        s.prof.sample(t - s.t0, sva);
        double frac = s.prof.dist > 0 ? sva[0] / s.prof.dist : 1;
        out[SEG] = k;
        out[DIR] = s.dir;
        if (s.turn) {
            double sg = Math.signum(s.r1 - s.r0);
            out[X] = s.x0;
            out[Y] = s.y0;
            out[ROT] = s.r0 + sg * sva[0];
            out[V] = 0;
            out[A] = 0;
            out[W] = sg * sva[1];
            out[ALPHA] = sg * sva[2];
        } else {
            out[X] = s.x0 + (s.x1 - s.x0) * frac;
            out[Y] = s.y0 + (s.y1 - s.y0) * frac;
            out[ROT] = s.r0;
            out[V] = sva[1];
            out[A] = sva[2];
            out[W] = 0;
            out[ALPHA] = 0;
        }
    }

    /** A trapezoid (or triangle) over a distance with separate acceleration and deceleration. */
    static final class Trapezoid {
        final double dist, accel, decel, peak, ta, tc, td, dur;

        Trapezoid(double dist, double vmax, double accel, double decel) {
            if (!(vmax > 0) || !(accel > 0) || !(decel > 0)) {
                throw new IllegalArgumentException("Profile limits must be above 0.");
            }
            this.dist = Math.max(0, dist);
            this.accel = accel;
            this.decel = decel;
            double v = vmax;
            double da = v * v / (2 * accel), dd = v * v / (2 * decel);
            if (da + dd > this.dist) {
                v = Math.sqrt(2 * this.dist * accel * decel / (accel + decel));
                da = v * v / (2 * accel);
                dd = v * v / (2 * decel);
            }
            peak = v;
            ta = v / accel;
            td = v / decel;
            tc = v > 0 ? (this.dist - da - dd) / v : 0;
            dur = ta + Math.max(0, tc) + td;
        }

        /** out = {s, v, a} at time t (clamped to the profile). */
        void sample(double t, double[] out) {
            double c = Math.max(0, tc);
            if (t <= 0) {
                out[0] = 0;
                out[1] = 0;
                out[2] = dist > 0 ? accel : 0;
            } else if (t < ta) {
                out[0] = 0.5 * accel * t * t;
                out[1] = accel * t;
                out[2] = accel;
            } else if (t < ta + c) {
                out[0] = 0.5 * accel * ta * ta + peak * (t - ta);
                out[1] = peak;
                out[2] = 0;
            } else if (t < dur) {
                double r = dur - t;
                out[0] = dist - 0.5 * decel * r * r;
                out[1] = decel * r;
                out[2] = -decel;
            } else {
                out[0] = dist;
                out[1] = 0;
                out[2] = 0;
            }
        }
    }

    /** One straight move (rotation held) or one in-place turn, in the start frame. */
    static final class Segment {
        final boolean turn;
        final double x0, y0, r0, x1, y1, r1, dir;
        final Trapezoid prof;
        double t0;

        private Segment(boolean turn, double x0, double y0, double r0, double x1, double y1, double r1, Trapezoid prof) {
            this.turn = turn;
            this.x0 = x0;
            this.y0 = y0;
            this.r0 = r0;
            this.x1 = x1;
            this.y1 = y1;
            this.r1 = r1;
            this.dir = turn ? r0 : Math.atan2(y1 - y0, x1 - x0);
            this.prof = prof;
        }

        static Segment line(double x0, double y0, double x1, double y1, double rot, double vmax, double acc, double dec) {
            return new Segment(false, x0, y0, rot, x1, y1, rot, new Trapezoid(Math.hypot(x1 - x0, y1 - y0), vmax, acc, dec));
        }

        static Segment rotate(double x, double y, double r0, double r1, double wmax, double alpha) {
            return new Segment(true, x, y, r0, x, y, r1, new Trapezoid(Math.abs(r1 - r0), wmax, alpha, alpha));
        }
    }
}
