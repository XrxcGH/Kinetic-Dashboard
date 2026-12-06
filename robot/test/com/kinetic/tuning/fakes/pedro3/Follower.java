package com.kinetic.tuning.fakes.pedro3;

import com.kinetic.tuning.DriveIO;

/**
 * A follower shaped like Pedro Pathing 3's public one (synthetic: member names only, its own simple control law). It
 * reads the pose from a {@link DriveIO} and writes mecanum powers to it: pursuit of a point a few inches ahead on the
 * path at a speed that falls off near the end, P on the heading the path asks for, then a hold of the end pose. Nothing
 * is allocated per update. Counts the calls the tests check.
 */
public class Follower {
    static final double VMAX = 30, KP_ALONG = 2.5, LOOK = 4, KP_HOLD = 3, KP_HEADING = 0.8, WHEEL = 60;
    private final DriveIO io;
    private final double[] p = new double[3], pw = new double[4], zeros = new double[4];
    private Path path;
    private boolean holding, busy;
    private double hx, hy, hh;
    public int updates, follows, holds, stops;
    /** When true, update() throws (a broken team follower). */
    public boolean broken;

    public Follower(DriveIO io) {
        this.io = io;
    }

    public void follow(Path path) {
        this.path = path;
        holding = false;
        busy = true;
        follows++;
    }

    public void hold(Pose pose) {
        hold(pose, true);
    }

    public void hold(Pose pose, boolean scaled) {
        path = null;
        holding = true;
        busy = false;
        hx = pose.x();
        hy = pose.y();
        hh = pose.heading();
        holds++;
    }

    public void stop() {
        path = null;
        holding = false;
        busy = false;
        stops++;
        io.setPowers(zeros);
    }

    public boolean isBusy() {
        return busy;
    }

    public Pose pose() {
        if (!io.pose(p)) return new Pose(Double.NaN, Double.NaN, Double.NaN);
        return new Pose(p[0], p[1], p[2]);
    }

    public void update() {
        if (broken) throw new IllegalStateException("motor leftFront was unplugged");
        updates++;
        if (!io.pose(p)) return;
        double vx = 0, vy = 0, targetH = p[2];
        Path q = path;
        if (q != null) {
            int best = 0;
            double bestD = Double.MAX_VALUE;
            for (int i = 0; i <= Path.SAMPLES; i++) {
                double d = (q.x[i] - p[0]) * (q.x[i] - p[0]) + (q.y[i] - p[1]) * (q.y[i] - p[1]);
                if (d < bestD) {
                    bestD = d;
                    best = i;
                }
            }
            int la = best;
            while (la < Path.SAMPLES && q.s[la] < q.s[best] + LOOK) la++;
            double dx = q.x[la] - p[0], dy = q.y[la] - p[1], dist = Math.hypot(dx, dy);
            double remaining = q.length() - q.s[best];
            double speed = Math.min(VMAX, KP_ALONG * (remaining + dist));
            if (dist > 1e-9) {
                vx = speed * dx / dist;
                vy = speed * dy / dist;
            }
            targetH = q.headingAt(best);
            double endD = Math.hypot(q.x[Path.SAMPLES] - p[0], q.y[Path.SAMPLES] - p[1]);
            if (best >= Path.SAMPLES - 1 && endD < 0.5) {
                hx = q.x[Path.SAMPLES];
                hy = q.y[Path.SAMPLES];
                hh = q.headingAt(Path.SAMPLES);
                path = null;
                holding = true;
                busy = false;
            }
        } else if (holding) {
            vx = KP_HOLD * (hx - p[0]);
            vy = KP_HOLD * (hy - p[1]);
            targetH = hh;
        } else {
            return;
        }
        double turn = KP_HEADING * wrap(targetH - p[2]);
        double c = Math.cos(p[2]), s = Math.sin(p[2]);
        double f = (vx * c + vy * s) / WHEEL, l = (-vx * s + vy * c) / WHEEL;
        pw[0] = f - l - turn;
        pw[1] = f + l + turn;
        pw[2] = f + l - turn;
        pw[3] = f - l + turn;
        double max = 0;
        for (double x : pw) max = Math.max(max, Math.abs(x));
        if (max > 1) for (int i = 0; i < 4; i++) pw[i] /= max;
        io.setPowers(pw);
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a <= -Math.PI) a += 2 * Math.PI;
        return a;
    }
}
