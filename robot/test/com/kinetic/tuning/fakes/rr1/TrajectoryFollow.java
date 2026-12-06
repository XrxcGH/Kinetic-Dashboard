package com.kinetic.tuning.fakes.rr1;

import com.kinetic.tuning.DriveIO;

/**
 * The shared math of the synthetic Road Runner drives' follow actions: a trapezoid in time over the sampled path, the
 * reference pose and velocity at time t, and the drive's own pose estimate (odometry from the drive IO's pose, which
 * the drive's public pose field can reset). Synthetic; nothing allocated per loop.
 */
public final class TrajectoryFollow {
    final double[] x, y, h, s;
    final double length, vmax, accel, decel, ta, tc, td, peak, duration;
    /** Reference: x, y, heading (field), vx, vy (field), omega. */
    final double[] ref = new double[6];
    private int k;

    TrajectoryFollow(double[] x, double[] y, double[] h, double[] s, double vmax, double accel, double decel) {
        this.x = x;
        this.y = y;
        this.h = h;
        this.s = s;
        this.length = s[s.length - 1];
        this.vmax = vmax;
        this.accel = accel;
        this.decel = decel;
        double v = vmax, da = v * v / (2 * accel), dd = v * v / (2 * decel);
        if (da + dd > length) {
            v = Math.sqrt(2 * length * accel * decel / (accel + decel));
            da = v * v / (2 * accel);
            dd = v * v / (2 * decel);
        }
        peak = v;
        ta = v / accel;
        td = v / decel;
        tc = v > 0 ? Math.max(0, (length - da - dd) / v) : 0;
        duration = ta + tc + td;
    }

    /** Fills {@link #ref} at time t (s) since the start. */
    void sample(double t) {
        double dist, v;
        if (t <= 0) {
            dist = 0;
            v = 0;
        } else if (t < ta) {
            dist = 0.5 * accel * t * t;
            v = accel * t;
        } else if (t < ta + tc) {
            dist = 0.5 * accel * ta * ta + peak * (t - ta);
            v = peak;
        } else if (t < duration) {
            double r = duration - t;
            dist = length - 0.5 * decel * r * r;
            v = decel * r;
        } else {
            dist = length;
            v = 0;
        }
        if (k > 0 && s[k] > dist) k = 0;
        while (k < s.length - 2 && s[k + 1] < dist) k++;
        double seg = s[k + 1] - s[k];
        double f = seg > 0 ? Math.max(0, Math.min(1, (dist - s[k]) / seg)) : 1;
        ref[0] = x[k] + (x[k + 1] - x[k]) * f;
        ref[1] = y[k] + (y[k + 1] - y[k]) * f;
        double dh = wrap(h[k + 1] - h[k]);
        ref[2] = h[k] + dh * f;
        double dx = x[k + 1] - x[k], dy = y[k + 1] - y[k], len = Math.hypot(dx, dy);
        ref[3] = len > 0 ? v * dx / len : 0;
        ref[4] = len > 0 ? v * dy / len : 0;
        ref[5] = seg > 0 ? v * dh / seg : 0;
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a <= -Math.PI) a += 2 * Math.PI;
        return a;
    }

    /**
     * Odometry: keeps {@code est} (x, y, heading) moving with the drive IO's pose. When the drive's pose field no
     * longer is {@code seen} (someone set it), the estimate restarts from it.
     */
    static final class Odometry {
        final double[] est = new double[3], io = new double[3], last = new double[3];
        Object seen;
        boolean started;

        /** Updates from the drive IO; {@code field} and {@code fx, fy, fh} are the drive's pose field and its numbers. */
        boolean update(DriveIO d, Object field, double fx, double fy, double fh) {
            if (!d.pose(io)) return false;
            if (field != seen || !started) {
                seen = field;
                est[0] = fx;
                est[1] = fy;
                est[2] = fh;
                System.arraycopy(io, 0, last, 0, 3);
                started = true;
                return true;
            }
            double dx = io[0] - last[0], dy = io[1] - last[1], dh = wrap(io[2] - last[2]);
            double c = Math.cos(last[2]), sn = Math.sin(last[2]);
            double fwd = dx * c + dy * sn, left = -dx * sn + dy * c;
            double ce = Math.cos(est[2]), se = Math.sin(est[2]);
            est[0] += fwd * ce - left * se;
            est[1] += fwd * se + left * ce;
            est[2] += dh;
            System.arraycopy(io, 0, last, 0, 3);
            return true;
        }
    }
}
