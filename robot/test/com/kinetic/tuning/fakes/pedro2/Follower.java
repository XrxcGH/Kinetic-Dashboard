package com.kinetic.tuning.fakes.pedro2;

import com.kinetic.tuning.DriveIO;

/**
 * A follower shaped like Pedro Pathing 2.x's public one (synthetic: member names only, its own simple control law).
 * It reads the pose from a {@link DriveIO} and writes mecanum powers to it, so the drive-test fakes move. Loops:
 * translational (P on the offset from the closest curve point or the held point), heading (P on the heading offset),
 * drive (P on the distance left along the path; nothing while it is off), and centripetal (scaling × mass × v² × curvature
 * toward the turn's center). It counts every call the tests check.
 */
public class Follower {
    static final int SAMPLES = 50;
    static final double HOLD_SCALING = 0.45;
    private final DriveIO io;
    private final double[] p = new double[3], v = new double[3], pw = new double[4];
    public boolean translational = true, heading = true, drive = true, centripetal = true;
    public double kTranslational = 0.15, kHeading = 1.0, kDrive = 0.06, centripetalScaling = 0, mass = 10;
    public double maxPower = 1;
    public int updates, breaks, maxPowerCalls;
    private Path path;
    private Pose hold;
    /** The last hold's scaling flag, and how many holds were asked for. */
    public boolean holdScaled;
    public int holdCalls;
    private boolean busy;
    /** When true, update() throws (a broken team follower). */
    public boolean broken;

    public Follower(DriveIO io) {
        this.io = io;
    }

    public void update() {
        if (broken) throw new IllegalStateException("motor leftFront was unplugged");
        updates++;
        if (!io.pose(p)) return;
        io.robotVelocity(v);
        double fx = 0, fy = 0, turn = 0, targetH = p[2];
        if (path != null) {
            Pose[] c = path.curve.points();
            Pose a = c[0], m = c.length == 3 ? c[1] : null, b = c[c.length - 1];
            double ax = a.getX(), ay = a.getY(), bx = b.getX(), by = b.getY();
            double mx = m != null ? m.getX() : (ax + bx) / 2, my = m != null ? m.getY() : (ay + by) / 2;
            double bestU = 0, bestD = Double.MAX_VALUE;
            for (int i = 0; i <= SAMPLES; i++) {
                double u = (double) i / SAMPLES;
                double x = q(ax, mx, bx, u), y = q(ay, my, by, u);
                double d = (x - p[0]) * (x - p[0]) + (y - p[1]) * (y - p[1]);
                if (d < bestD) {
                    bestD = d;
                    bestU = u;
                }
            }
            double u = bestU;
            double tx = 2 * (1 - u) * (mx - ax) + 2 * u * (bx - mx), ty = 2 * (1 - u) * (my - ay) + 2 * u * (by - my);
            double tl = Math.hypot(tx, ty);
            double ux = tl > 0 ? tx / tl : 1, uy = tl > 0 ? ty / tl : 0;
            double remaining = 0;
            double px = q(ax, mx, bx, u), py = q(ay, my, by, u);
            for (int i = (int) Math.round(u * SAMPLES); i < SAMPLES; i++) {
                double u0 = (double) i / SAMPLES, u1 = (double) (i + 1) / SAMPLES;
                remaining += Math.hypot(q(ax, mx, bx, u1) - q(ax, mx, bx, u0), q(ay, my, by, u1) - q(ay, my, by, u0));
            }
            double along = drive ? Math.min(1, kDrive * remaining) : 0; // drive loop off: no push along the path
            fx += along * ux;
            fy += along * uy;
            if (translational) {
                fx += kTranslational * (px - p[0]);
                fy += kTranslational * (py - p[1]);
            }
            if (centripetal) {
                double sx = 2 * (bx - 2 * mx + ax), sy = 2 * (by - 2 * my + ay);
                double k = tl > 0 ? (tx * sy - ty * sx) / (tl * tl * tl) : 0;
                double speed2 = v[0] * v[0] + v[1] * v[1];
                double f = centripetalScaling * mass * speed2 * Math.abs(k);
                double side = Math.signum(k);
                fx += f * -uy * side;
                fy += f * ux * side;
            }
            if (path.headingMode == Path.CONSTANT) targetH = path.h0;
            else if (path.headingMode == Path.LINEAR) targetH = path.h0 + (path.h1 - path.h0) * u;
            else targetH = Math.atan2(uy, ux) + (path.reversed ? Math.PI : 0);
            if (u >= 0.9 && Math.hypot(bx - p[0], by - p[1]) < 0.75) {
                busy = false;
                hold = new Pose(bx, by, targetH);
                path = null;
            }
        } else if (hold != null) {
            targetH = hold.getHeading();
            if (translational) {
                double k = holdScaled ? kTranslational * HOLD_SCALING : kTranslational;
                fx += k * (hold.getX() - p[0]);
                fy += k * (hold.getY() - p[1]);
            }
        }
        if (heading && (path != null || hold != null)) turn = kHeading * wrap(targetH - p[2]);
        double c = Math.cos(p[2]), s = Math.sin(p[2]);
        double f = fx * c + fy * s, l = -fx * s + fy * c;
        pw[0] = f - l - turn;
        pw[1] = f + l + turn;
        pw[2] = f + l - turn;
        pw[3] = f - l + turn;
        double max = 0;
        for (double x : pw) max = Math.max(max, Math.abs(x));
        if (max > maxPower) for (int i = 0; i < 4; i++) pw[i] *= maxPower / max;
        io.setPowers(pw);
    }

    private static double q(double a, double m, double b, double u) {
        return (1 - u) * (1 - u) * a + 2 * (1 - u) * u * m + u * u * b;
    }

    private static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a <= -Math.PI) a += 2 * Math.PI;
        return a;
    }

    public boolean isBusy() {
        return busy;
    }

    public void followPath(Path path) {
        this.path = path;
        hold = null;
        busy = true;
    }

    public void followPath(Path path, boolean holdEnd) {
        followPath(path);
    }

    /** Holds a pose with the hold scaling on (2.x's one-argument form). */
    public void holdPoint(Pose pose) {
        holdPoint(pose, true);
    }

    /** Holds a pose; {@code useHoldScaling} scales the translational and heading output down while holding. */
    public void holdPoint(Pose pose, boolean useHoldScaling) {
        hold = pose;
        holdScaled = useHoldScaling;
        holdCalls++;
        path = null;
        busy = false;
    }

    public void breakFollowing() {
        breaks++;
        path = null;
        hold = null;
        busy = false;
    }

    public Pose getPose() {
        io.pose(p);
        return new Pose(p[0], p[1], p[2]);
    }

    public void setMaxPower(double power) {
        maxPowerCalls++;
        maxPower = power;
    }

    public double getMaxPowerScaling() {
        return maxPower;
    }

    public void activateAllPIDFs() {
        translational = heading = drive = centripetal = true;
    }

    public void deactivateAllPIDFs() {
        translational = heading = drive = centripetal = false;
    }

    public void activateTranslational() {
        translational = true;
    }

    public void activateHeading() {
        heading = true;
    }

    public void activateDrive() {
        drive = true;
    }

    public void activateCentripetal() {
        centripetal = true;
    }
}
