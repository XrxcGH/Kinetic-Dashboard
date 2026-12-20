// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Pedro Pathing 3's Follower with its path members (synthetic: member names only, its own simple control
 * law): follow(Path), hold(Pose), update(), isBusy(), pose(), and stop(). The simulator's drive is reached through
 * {@link DriveLink} (the fake HardwareMap has no motors). Pursuit of a point a few inches ahead on the path at a speed
 * that falls off near the end, P on the heading the path asks for, a small static push past a deadband, then a hold
 * of the end pose once within half an inch of the end or half a second after reaching its parametric end. Nothing is
 * allocated per update. Built with {@code new PathFollower(hardwareMap)} (Pedro 3's own Follower stand-in,
 * {@link Follower}, carries the configs and the live setters instead).
 */
public class PathFollower {
    static final double VMAX = 30, KP_ALONG = 2.5, LOOK = 5, KP_HOLD = 4, KP_HEADING = 0.9, WHEEL = 60, STATIC = 0.1,
            HEADING_STATIC = 0.06, END_IN = 0.5, END_TIMEOUT_S = 0.5;
    public static int built;
    private final double[] p = new double[3], pw = new double[4], zeros = new double[4];
    private Path path;
    private boolean holding, busy;
    private double hx, hy, hh;
    /** When the robot first reached the path's parametric end (nanoseconds), or -1. */
    private long atEnd = -1;
    public int updates, follows, holds, stops;

    public PathFollower(HardwareMap hardwareMap) {
        built++;
        if (hardwareMap != null) hardwareMap.get(Object.class, "pinpoint");
    }

    public void follow(Path path) {
        this.path = path;
        holding = false;
        busy = true;
        atEnd = -1;
        follows++;
    }

    public void hold(Pose pose) {
        hold(pose, true);
    }

    public void hold(Pose pose, boolean scaled) {
        path = null;
        holding = true;
        busy = false;
        hx = pose.x;
        hy = pose.y;
        hh = pose.heading;
        holds++;
    }

    public void stop() {
        path = null;
        holding = false;
        busy = false;
        stops++;
        DriveLink.Io io = DriveLink.io;
        if (io != null) io.setPowers(zeros);
    }

    public boolean isBusy() {
        return busy;
    }

    public Pose pose() {
        DriveLink.Io io = DriveLink.io;
        if (io == null || !io.pose(p)) return new Pose(0, 0, 0);
        return new Pose(p[0], p[1], p[2]);
    }

    public void update() {
        updates++;
        DriveLink.Io io = DriveLink.io;
        if (io == null || !io.pose(p)) return;
        double vx = 0, vy = 0, targetH = p[2], dist = 0;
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
            double dx = q.x[la] - p[0], dy = q.y[la] - p[1];
            dist = Math.hypot(dx, dy);
            double speed = Math.min(VMAX, KP_ALONG * (q.length() - q.s[best] + dist));
            if (dist > 1e-9) {
                vx = speed * dx / dist;
                vy = speed * dy / dist;
            }
            targetH = q.headingAt(best);
            double endD = Math.hypot(q.x[Path.SAMPLES] - p[0], q.y[Path.SAMPLES] - p[1]);
            // done within END_IN of the end, or END_TIMEOUT_S after reaching its parametric end (as Pedro's end timeout)
            if (best >= Path.SAMPLES - 1 && atEnd < 0) atEnd = io.nanoTime();
            if (best >= Path.SAMPLES - 1 && (endD < END_IN || io.nanoTime() - atEnd > END_TIMEOUT_S * 1e9)) {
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
            dist = Math.hypot(hx - p[0], hy - p[1]);
            targetH = hh;
        } else {
            return;
        }
        double e = wrap(targetH - p[2]);
        double turn = KP_HEADING * e + (Math.abs(e) > 0.01 ? HEADING_STATIC * Math.signum(e) : 0);
        double c = Math.cos(p[2]), s = Math.sin(p[2]);
        double f = (vx * c + vy * s) / WHEEL, l = (-vx * s + vy * c) / WHEEL;
        double m = Math.hypot(f, l);
        if (m > 1e-9 && dist > 0.25) {
            f += STATIC * f / m;
            l += STATIC * l / m;
        }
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
