// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

import com.kinetic.sim.fakes.HardwareMap;

/**
 * A follower shaped like Pedro Pathing 2.x's public one (synthetic: member names only, its own simple control law) for
 * the simulator's drive. The fake HardwareMap has no motors, so the simulator test binds {@link #link} to the rig's
 * drive (a {@link Link} over its drive IO); with no link the follower reads no pose and sends nothing. Gains come
 * from the {@link FollowerConstants} (P and F of the translational, heading, and drive PIDFs, the centripetal scaling,
 * and the mass): translational and heading P on the offset plus F past a small deadband, drive P on the distance left
 * plus F, and centripetal scaling × mass × v² × curvature toward the turn's center. It records the hold-scaling flag
 * but holds at full strength either way.
 */
public class Follower {
    static final int SAMPLES = 50;
    /** What the follower reads and drives: a pose, a robot-frame velocity, and four mecanum powers. */
    public interface Link {
        boolean pose(double[] out);

        boolean robotVelocity(double[] out);

        void setPowers(double[] powers);
    }

    /** The drive this fake reads and writes (set by the simulator test), or null. */
    public static volatile Link link;
    public static int built;
    public final FollowerConstants constants;
    public final MecanumConstants drivetrain;
    private final double[] p = new double[3], v = new double[3], pw = new double[4];
    public boolean translational = true, heading = true, drive = true, centripetal = true;
    public double kTranslational, fTranslational, kHeading, fHeading, kDrive, fDrive, centripetalScaling, mass;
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

    public Follower(FollowerConstants constants, MecanumConstants drivetrain, HardwareMap hardwareMap) {
        built++;
        this.constants = constants;
        this.drivetrain = drivetrain;
        kTranslational = constants.coefficientsTranslationalPIDF.P;
        fTranslational = constants.coefficientsTranslationalPIDF.F;
        kHeading = constants.coefficientsHeadingPIDF.P;
        fHeading = constants.coefficientsHeadingPIDF.F;
        kDrive = constants.coefficientsDrivePIDF.P;
        fDrive = constants.coefficientsDrivePIDF.F;
        centripetalScaling = constants.centripetalScaling;
        mass = constants.mass;
        maxPower = drivetrain.maxPower;
        if (hardwareMap != null) {
            hardwareMap.get(Object.class, "leftFront");
        }
    }

    public void update() {
        if (broken) throw new IllegalStateException("motor leftFront was unplugged");
        updates++;
        Link io = link;
        if (io == null || !io.pose(p)) return;
        io.robotVelocity(v);
        fx = 0;
        fy = 0;
        double turn = 0, targetH = p[2];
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
            // the drive loop off: no push along the path (the robot only holds onto it)
            double along = drive ? Math.min(1, kDrive * remaining + (remaining > 0.25 ? fDrive : 0)) : 0;
            fx += along * ux;
            fy += along * uy;
            if (translational) correct(px - p[0], py - p[1]);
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
            if (translational) correct(hold.getX() - p[0], hold.getY() - p[1]);
        }
        if (heading && (path != null || hold != null)) {
            double e = wrap(targetH - p[2]);
            turn = kHeading * e + (Math.abs(e) > 0.01 ? fHeading * Math.signum(e) : 0);
        }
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

    private double fx, fy;

    /** Translational P on the offset, plus F toward it past 0.2 in. */
    private void correct(double ex, double ey) {
        double d = Math.hypot(ex, ey);
        fx += kTranslational * ex + (d > 0.2 ? fTranslational * ex / d : 0);
        fy += kTranslational * ey + (d > 0.2 ? fTranslational * ey / d : 0);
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
        Link io = link;
        if (io == null || !io.pose(p)) return new Pose();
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
