// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * A time-parameterized path, in the path's own frame. Built by
 * {@link KineticTrajectoryGenerator#generate}. {@link #sampleInto(double, double[])} does not allocate (use it in loops).
 * Mirror of Trajectory / sampleAt / timeAtDistance in app/src/autobuilder/math/trajectory.ts.
 */
public final class KineticTrajectory {
    /** Indexes into the arrays filled by {@link #sampleInto(double, double[])}. */
    public static final int TIME = 0, X = 1, Y = 2, HEADING = 3, ROTATION = 4, VEL = 5, ACC = 6, ANG_VEL = 7,
            CURVATURE = 8, DIST = 9, T = 10, STATE_SIZE = 11;

    /** One trajectory state. Angles in degrees, (−180, 180]; velocities >= 0 (direction is headingDeg). */
    public static final class State {
        public final double timeS;
        public final double x;
        public final double y;
        /** Direction of travel. */
        public final double headingDeg;
        /** Robot rotation. */
        public final double rotationDeg;
        public final double velIn;
        public final double accIn;
        public final double angVelDeg;
        public final double curvature;
        public final double distIn;
        /** Waypoint units. */
        public final double t;

        public State(double[] v) {
            timeS = v[TIME];
            x = v[X];
            y = v[Y];
            headingDeg = v[HEADING];
            rotationDeg = v[ROTATION];
            velIn = v[VEL];
            accIn = v[ACC];
            angVelDeg = v[ANG_VEL];
            curvature = v[CURVATURE];
            distIn = v[DIST];
            t = v[T];
        }

        public double[] toArray() {
            return new double[]{timeS, x, y, headingDeg, rotationDeg, velIn, accIn, angVelDeg, curvature, distIn, t};
        }
    }

    private final double[] time, xs, ys, heading, rot, vel, acc, angVel, curv, dist, ts;
    /** The turn acceleration (deg/s²) of a turn on the spot that ends at this state; 0 elsewhere. */
    private final double[] spotAcc;
    private final double totalTime;
    private final double length;
    private final KineticPathSampler sampler;
    private final String frame;
    private final boolean holonomic;
    private List<State> stateList;

    KineticTrajectory(double[] time, double[] xs, double[] ys, double[] heading, double[] rot, double[] vel,
            double[] acc, double[] angVel, double[] curv, double[] dist, double[] ts, double[] spotAcc,
            KineticPathSampler sampler, String frame, boolean holonomic) {
        this.time = time;
        this.xs = xs;
        this.ys = ys;
        this.heading = heading;
        this.rot = rot;
        this.vel = vel;
        this.acc = acc;
        this.angVel = angVel;
        this.curv = curv;
        this.dist = dist;
        this.ts = ts;
        this.spotAcc = spotAcc;
        this.sampler = sampler;
        this.frame = frame;
        this.holonomic = holonomic;
        this.totalTime = time[time.length - 1];
        this.length = sampler.lengthIn();
    }

    public double totalTimeS() {
        return totalTime;
    }

    public double lengthIn() {
        return length;
    }

    /** The frame of the path it was generated from (pedro or ftc). */
    public String frame() {
        return frame;
    }

    public boolean holonomic() {
        return holonomic;
    }

    public KineticPathSampler sampler() {
        return sampler;
    }

    /** Number of states (N + 1). */
    public int size() {
        return time.length;
    }

    /** State k into out (STATE_SIZE doubles). */
    public void stateInto(int k, double[] out) {
        out[TIME] = time[k];
        out[X] = xs[k];
        out[Y] = ys[k];
        out[HEADING] = heading[k];
        out[ROTATION] = rot[k];
        out[VEL] = vel[k];
        out[ACC] = acc[k];
        out[ANG_VEL] = angVel[k];
        out[CURVATURE] = curv[k];
        out[DIST] = dist[k];
        out[T] = ts[k];
    }

    public State state(int k) {
        double[] v = new double[STATE_SIZE];
        stateInto(k, v);
        return new State(v);
    }

    public List<State> states() {
        if (stateList == null) {
            List<State> l = new ArrayList<State>(time.length);
            for (int k = 0; k < time.length; k++) l.add(state(k));
            stateList = Collections.unmodifiableList(l);
        }
        return stateList;
    }

    public State initialState() {
        return state(0);
    }

    public State finalState() {
        return state(time.length - 1);
    }

    /** Largest k <= last with arr[k] <= v (0 when none). */
    private static int floorIndex(double[] arr, double v, int last) {
        int lo = 0;
        int hi = last;
        while (lo < hi) {
            int mid = (lo + hi + 1) >>> 1;
            if (arr[mid] <= v) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    }

    /** The state at timeS; returns a new State. */
    public State sample(double timeS) {
        double[] v = new double[STATE_SIZE];
        sampleInto(timeS, v);
        return new State(v);
    }

    /** The state at timeS without allocating: writes STATE_SIZE doubles into out. Never throws for finite input. */
    public void sampleInto(double timeS, double[] out) {
        int N = time.length - 1;
        double tm = KineticAutoMath.clamp(timeS, 0, totalTime);
        if (Double.isNaN(tm)) tm = 0;
        if (N == 0) {
            stateInto(0, out);
            return;
        }
        int k = floorIndex(time, tm, N - 1);
        double dt = time[k + 1] - time[k];
        double tau = tm - time[k];
        double a = dt > 1e-12 ? (vel[k + 1] - vel[k]) / dt : 0;
        double s = vel[k] * tau + 0.5 * a * tau * tau;
        double ds = dist[k + 1] - dist[k];
        double f = ds > 1e-12 ? KineticAutoMath.clamp(s / ds, 0, 1) : (dt > 1e-12 ? tau / dt : 0);
        double turn = KineticAutoMath.shortestDeltaDeg(rot[k], rot[k + 1]);
        double spin = Double.NaN;
        if (spotAcc[k + 1] > 0 && dt > 1e-12 && turn != 0) {
            // a turn on the spot: up, steady, and down (TS trajectory.ts turnAt)
            double deg = Math.abs(turn);
            double w = spotAcc[k + 1];
            double ramp = (dt - Math.sqrt(Math.max(0, dt * dt - 4 * deg / w))) / 2;
            double left = dt - tau;
            double done = tau < ramp ? w * tau * tau / 2
                    : left < ramp ? deg - w * left * left / 2 : w * ramp * (tau - ramp / 2);
            f = KineticAutoMath.clamp(done / deg, 0, 1);
            spin = Math.signum(turn) * w * Math.max(0, Math.min(tau, Math.min(ramp, left)));
        }
        out[TIME] = tm;
        out[X] = lerp(xs[k], xs[k + 1], f);
        out[Y] = lerp(ys[k], ys[k + 1], f);
        out[DIST] = lerp(dist[k], dist[k + 1], f);
        out[T] = lerp(ts[k], ts[k + 1], f);
        out[CURVATURE] = lerp(curv[k], curv[k + 1], f);
        out[ANG_VEL] = Double.isNaN(spin) ? lerp(angVel[k], angVel[k + 1], f) : spin;
        out[VEL] = vel[k] + a * tau;
        out[ACC] = a;
        out[HEADING] = KineticAutoMath.wrapDeg(heading[k] + f * KineticAutoMath.shortestDeltaDeg(heading[k], heading[k + 1]));
        out[ROTATION] = KineticAutoMath.wrapDeg(rot[k] + f * turn);
    }

    /** a + f·(b − a). */
    static double lerp(double a, double b, double f) {
        return a + f * (b - a);
    }

    /** The time at which the trajectory reaches distance d. */
    public double timeAtDistance(double d) {
        int N = time.length - 1;
        if (N == 0) return 0;
        double dc = KineticAutoMath.clamp(d, 0, length);
        if (Double.isNaN(dc)) dc = 0;
        int k = floorIndex(dist, dc, N - 1);
        double s = dc - dist[k];
        double dt = time[k + 1] - time[k];
        double a = dt > 1e-12 ? (vel[k + 1] - vel[k]) / dt : 0;
        double tau = Math.abs(a) < 1e-9 ? (vel[k] > 1e-9 ? s / vel[k] : 0)
                : (-vel[k] + Math.sqrt(Math.max(0, vel[k] * vel[k] + 2 * a * s))) / a;
        return time[k] + KineticAutoMath.clamp(tau, 0, dt);
    }

    /** timeAtDistance(distanceAtT(t)). */
    public double timeAtT(double t) {
        return timeAtDistance(sampler.distanceAtT(t));
    }

    /**
     * [x0, y0, x1, y1, ...]: positions at distances 0, stepIn, 2·stepIn, ... (while d < L − 1e-9, linear between states)
     * plus the end point. stepIn <= 0 gives every state.
     */
    public double[] polyline(double stepIn) {
        int N = time.length - 1;
        if (!(stepIn > 0)) {
            double[] all = new double[2 * (N + 1)];
            for (int k = 0; k <= N; k++) {
                all[2 * k] = xs[k];
                all[2 * k + 1] = ys[k];
            }
            return all;
        }
        int m = 0;
        while (m * stepIn < length - 1e-9) m++;
        double[] out = new double[2 * (m + 1)];
        for (int i = 0; i < m; i++) {
            double d = i * stepIn;
            int k = N == 0 ? 0 : floorIndex(dist, d, N - 1);
            if (N == 0) {
                out[2 * i] = xs[0];
                out[2 * i + 1] = ys[0];
                continue;
            }
            double den = dist[k + 1] - dist[k];
            double f = den > 1e-12 ? (d - dist[k]) / den : 0;
            out[2 * i] = lerp(xs[k], xs[k + 1], f);
            out[2 * i + 1] = lerp(ys[k], ys[k + 1], f);
        }
        out[2 * m] = xs[N];
        out[2 * m + 1] = ys[N];
        return out;
    }

    /** Sample times for fixtures and checks: j·step for j = 0..floor(T / step + 1e-9), plus T when T − last > 1e-9. */
    public double[] sampleTimes(double step) {
        int last = (int) Math.floor(totalTime / step + 1e-9);
        double tl = last * step;
        boolean extra = totalTime - tl > 1e-9;
        double[] out = new double[last + 1 + (extra ? 1 : 0)];
        for (int j = 0; j <= last; j++) out[j] = j * step;
        if (extra) out[last + 1] = totalTime;
        return out;
    }

    /**
     * Fixture format without fixture/alliance/markers: totalTimeS, lengthIn, sampleCount, states
     * ([timeS, x, y, headingDeg, rotationDeg, velIn, accIn, angVelDeg, curvature, distIn, t] each), and at
     * ([timeS, x, y, rotationDeg, velIn] every 0.1 s and at T).
     */
    public Map<String, Object> toJson() {
        List<Object> st = new ArrayList<Object>(time.length);
        double[] v = new double[STATE_SIZE];
        for (int k = 0; k < time.length; k++) {
            stateInto(k, v);
            st.add(v.clone());
        }
        List<Object> at = new ArrayList<Object>();
        double[] times = sampleTimes(0.1);
        for (int j = 0; j < times.length; j++) {
            sampleInto(times[j], v);
            at.add(new double[]{v[TIME], v[X], v[Y], v[ROTATION], v[VEL]});
        }
        return Json.obj("totalTimeS", totalTime, "lengthIn", length, "sampleCount", time.length, "states", st, "at", at);
    }
}
