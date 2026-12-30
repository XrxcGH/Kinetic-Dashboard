// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

import static com.kinetic.auto.KineticAutoMath.DEG;
import static com.kinetic.auto.KineticAutoMath.POINT_BLEND_IN;
import static com.kinetic.auto.KineticAutoMath.RAD2DEG;
import static com.kinetic.auto.KineticAutoMath.UNLIMITED_ACC_IN;
import static com.kinetic.auto.KineticAutoMath.UNLIMITED_ANG_ACC;
import static com.kinetic.auto.KineticAutoMath.shortestDeltaDeg;
import static com.kinetic.auto.KineticAutoMath.wrapDeg;

/**
 * Trajectory generation: rotation track, per-sample constraints, forward/backward
 * velocity profile, and time integration, in the path's own frame. Mirror of generateTrajectory in
 * app/src/autobuilder/math/trajectory.ts, with the same validation messages in the same order: the sampler's,
 * "The robot's max wheel speed must be a positive number", "The robot's wheel spacing must be a positive number",
 * "Path constraints need positive limits", then "Constraint “NAME” needs positive limits" per zone.
 */
public final class KineticTrajectoryGenerator {
    private KineticTrajectoryGenerator() {
    }

    private static final double INF = Double.POSITIVE_INFINITY;

    /** Throws IllegalArgumentException with a user-facing message for invalid paths or constraints. */
    public static KineticTrajectory generate(KineticPath path, KineticProject project) {
        if (path == null) throw new IllegalArgumentException("No path");
        if (project == null) project = KineticProject.defaults();
        KineticPathSampler sp = new KineticPathSampler(path);
        boolean holonomic = path.isHolonomic(project);
        // a tank stops at a corner and turns on the spot; at a cusp inside a segment, whose place between two samples is
        // not known, it stops at both and turns on the way from one to the other.  A path that a mecanum or a swerve
        // drive follows with its front keeps one sample per corner.
        boolean onSpot = project.robot.isTank() && !holonomic;
        if (onSpot) sp = sp.withTurns();
        sp = sp.withMiddles(onSpot, path.startVelIn <= 1e-9, path.endVelIn <= 1e-9);
        int count = sp.count();
        int N = count - 1;
        double L = sp.lengthIn();
        double rEff = project.effectiveRadiusIn();
        double vPhys = project.physicalVelIn();
        double wPhys = project.physicalAngVelDeg();
        if (!positive(vPhys)) throw new IllegalArgumentException("The robot's max wheel speed must be a positive number");
        if (!positive(rEff)) throw new IllegalArgumentException("The robot's wheel spacing must be a positive number");

        double[] dist = new double[count];
        for (int k = 0; k < count; k++) dist[k] = sp.distAt(k);

        // ---------------------------------------------------------------- rotation track (2.8)
        double[] raw = new double[count];
        if (!holonomic) {
            double add = path.reversed ? 180 : 0;
            for (int k = 0; k < count; k++) raw[k] = sp.headingAt(k) + add;
        } else {
            List<KineticPath.RotationTarget> sorted = new ArrayList<KineticPath.RotationTarget>(path.rotationTargets);
            Collections.sort(sorted, new Comparator<KineticPath.RotationTarget>() {
                @Override
                public int compare(KineticPath.RotationTarget a, KineticPath.RotationTarget b) {
                    return Double.compare(a.t, b.t);
                }
            });
            int nt = sorted.size() + 2;
            double[] td = new double[nt];
            double[] tr = new double[nt];
            td[0] = 0;
            tr[0] = path.startRotationDeg;
            for (int i = 0; i < sorted.size(); i++) {
                td[i + 1] = sp.distanceAtT(sorted.get(i).t);
                tr[i + 1] = sorted.get(i).rotationDeg;
            }
            td[nt - 1] = L;
            tr[nt - 1] = path.endRotationDeg;

            int zc = path.pointTowardsZones.size();
            double[] zMin = new double[zc];
            double[] zMax = new double[zc];
            double[] zMech = new double[zc];
            for (int z = 0; z < zc; z++) {
                KineticPath.PointTowardsZone pz = path.pointTowardsZones.get(z);
                zMin[z] = sp.distanceAtT(pz.minT);
                zMax[z] = sp.distanceAtT(pz.maxT);
                KineticRobotConfig.Mechanism m = project.mechanism(pz.mechanism);
                zMech[z] = m == null ? 0 : m.headingDeg;
            }
            for (int k = 0; k < count; k++) {
                double dk = dist[k];
                int a = 0;
                for (int i = nt - 2; i >= 0; i--) {
                    if (td[i] <= dk) {
                        a = i;
                        break;
                    }
                }
                int b = a + 1;
                double span = td[b] - td[a];
                double f = span < 1e-9 ? 1 : (dk - td[a]) / span;
                f = KineticAutoMath.clamp(f, 0, 1);
                double base = tr[a] + f * shortestDeltaDeg(tr[a], tr[b]);
                double r = base;
                for (int z = 0; z < zc; z++) {
                    KineticPath.PointTowardsZone pz = path.pointTowardsZones.get(z);
                    double aim = Math.atan2(pz.y - sp.y(k), pz.x - sp.x(k)) * RAD2DEG + pz.offsetDeg - zMech[z];
                    double dMin = zMin[z];
                    double dMax = zMax[z];
                    if (dMin <= dk && dk <= dMax) {
                        r = aim;
                        break;
                    } else if (dMin > 0 && dMin - POINT_BLEND_IN <= dk && dk < dMin) {
                        double g = (dk - (dMin - POINT_BLEND_IN)) / POINT_BLEND_IN;
                        r = base + g * shortestDeltaDeg(base, aim);
                        break;
                    } else if (dMax < L && dMax < dk && dk <= dMax + POINT_BLEND_IN) {
                        double g = 1 - (dk - dMax) / POINT_BLEND_IN;
                        r = base + g * shortestDeltaDeg(base, aim);
                        break;
                    }
                }
                raw[k] = r;
            }
        }
        double[] theta = new double[count];
        theta[0] = wrapDeg(raw[0]);
        for (int k = 1; k < count; k++) theta[k] = theta[k - 1] + shortestDeltaDeg(theta[k - 1], raw[k]);

        double[] sf = new double[Math.max(N, 1)];
        for (int k = 0; k < N; k++) {
            double den = dist[k + 1] - dist[k];
            sf[k] = den < 1e-9 || (onSpot && sp.cuspAt(k + 1)) ? 0 : (theta[k + 1] - theta[k]) / den;
        }
        double[] sc = new double[count];
        double[] sm = new double[count];
        for (int k = 0; k < count; k++) {
            double prev = k > 0 ? Math.abs(sf[k - 1]) : 0;
            double next = k < N ? Math.abs(sf[k]) : 0;
            sc[k] = Math.max(prev, next);
            if (k == 0) {
                sm[k] = N > 0 ? sf[0] : 0;
            } else if (k == N) {
                sm[k] = sf[N - 1];
            } else {
                double den = dist[k + 1] - dist[k - 1];
                sm[k] = den >= 1e-9 ? (theta[k + 1] - theta[k - 1]) / den : 0;
            }
        }

        // ---------------------------------------------------------------- constraints (2.9)
        KineticConstraints G = path.effectiveConstraints(project);
        checkConstraints(G, "Path constraints need positive limits");
        for (KineticPath.ConstraintZone z : path.constraintZones) {
            checkConstraints(z.constraints, "Constraint “" + z.name + "” needs positive limits");
        }
        double[] vmax = new double[count];
        double[] aLim = new double[count];
        double[] dLim = new double[count];
        double[] spot = new double[count];
        double[] spotAcc = new double[count];
        for (int k = 0; k < count; k++) {
            double tk = sp.tAt(k);
            KineticConstraints C = G;
            for (int z = 0; z < path.constraintZones.size(); z++) {
                KineticPath.ConstraintZone cz = path.constraintZones.get(z);
                if (cz.minT <= tk && tk <= cz.maxT) {
                    C = cz.constraints;
                    break;
                }
            }
            double maxVel, acc, dec, cent, angVel, angAcc;
            if (C.unlimited) {
                maxVel = vPhys;
                acc = UNLIMITED_ACC_IN;
                dec = UNLIMITED_ACC_IN;
                cent = UNLIMITED_ACC_IN;
                angVel = wPhys;
                angAcc = UNLIMITED_ANG_ACC;
            } else {
                acc = C.maxAccIn;
                dec = C.decelIn();
                cent = C.centripetalIn();
                maxVel = C.maxVelIn;
                angVel = C.maxAngVelDeg;
                angAcc = C.maxAngAccDeg;
            }
            double kap = Math.abs(sp.curvatureAt(k));
            double s = sc[k];
            double v = maxVel;
            v = Math.min(v, vPhys / (1 + s * DEG * rEff));
            v = Math.min(v, kap > 1e-9 ? Math.sqrt(cent / kap) : INF);
            v = Math.min(v, s > 1e-9 ? angVel / s : INF);
            v = Math.min(v, sp.cornerAt(k) || (onSpot && k < N && sp.cuspAt(k + 1)) ? 0 : INF);
            vmax[k] = v;
            aLim[k] = Math.min(acc, s > 1e-9 ? angAcc / s : INF);
            dLim[k] = Math.min(dec, s > 1e-9 ? angAcc / s : INF);
            if (onSpot && k > 0 && (sp.cuspAt(k) || dist[k] - dist[k - 1] < 1e-12)) {
                double way = dist[k] - dist[k - 1];
                spot[k] = Math.max(turnTimeS(Math.abs(theta[k] - theta[k - 1]), Math.min(angVel, wPhys), angAcc),
                        2 * Math.sqrt(way / Math.min(acc, dec)));
                spotAcc[k] = angAcc;
            }
        }

        // ---------------------------------------------------------------- profile (2.10)
        double[] vf = new double[count];
        vf[0] = Math.min(path.startVelIn, vmax[0]);
        for (int k = 1; k < count; k++) {
            double ds = dist[k] - dist[k - 1];
            vf[k] = Math.min(vmax[k], Math.sqrt(vf[k - 1] * vf[k - 1] + 2 * aLim[k - 1] * ds));
        }
        double vEnd = Math.min(path.endVelIn, vmax[N]);
        double[] v = new double[count];
        v[N] = Math.min(vEnd, vf[N]);
        for (int k = N - 1; k >= 0; k--) {
            double ds = dist[k + 1] - dist[k];
            v[k] = Math.min(vf[k], Math.sqrt(v[k + 1] * v[k + 1] + 2 * dLim[k] * ds));
        }

        // ---------------------------------------------------------------- time and states (2.11)
        double[] time = new double[count];
        for (int k = 1; k < count; k++) {
            double ds = dist[k] - dist[k - 1];
            double vs = v[k - 1] + v[k];
            double dt = vs > 1e-9 ? 2 * ds / vs : (ds < 1e-12 || spot[k] > 0 ? spot[k] : 2 * Math.sqrt(ds / aLim[k - 1]));
            time[k] = time[k - 1] + dt;
        }
        double[] acc = new double[count];
        for (int k = 0; k < N; k++) {
            double ds = dist[k + 1] - dist[k];
            acc[k] = ds > 1e-12 ? (v[k + 1] * v[k + 1] - v[k] * v[k]) / (2 * ds) : 0;
        }
        acc[N] = N > 0 ? acc[N - 1] : 0;
        double[] xs = new double[count];
        double[] ys = new double[count];
        double[] heading = new double[count];
        double[] rot = new double[count];
        double[] angVel = new double[count];
        double[] curv = new double[count];
        double[] ts = new double[count];
        for (int k = 0; k < count; k++) {
            xs[k] = sp.x(k);
            ys[k] = sp.y(k);
            heading[k] = sp.headingAt(k);
            rot[k] = wrapDeg(theta[k]);
            angVel[k] = sm[k] * v[k];
            curv[k] = sp.curvatureAt(k);
            ts[k] = sp.tAt(k);
        }
        return new KineticTrajectory(time, xs, ys, heading, rot, v, acc, angVel, curv, dist, ts, spotAcc, sp,
                path.frame, holonomic);
    }

    /** Seconds to turn deg on the spot from rest to rest. */
    private static double turnTimeS(double deg, double angVel, double angAcc) {
        return deg <= angVel * angVel / angAcc ? 2 * Math.sqrt(deg / angAcc) : deg / angVel + angVel / angAcc;
    }

    /** Finite and greater than 0 (TS trajectory.ts `pos`). */
    private static boolean positive(double v) {
        return v > 0 && !Double.isInfinite(v);
    }

    /** Same rule and messages as TS trajectory.ts checkConstraints (missing dec/centripetal = maxAccIn). */
    private static void checkConstraints(KineticConstraints c, String message) {
        if (c == null) throw new IllegalArgumentException(message);
        if (c.unlimited) return;
        if (!positive(c.maxVelIn) || !positive(c.maxAccIn) || !positive(c.decelIn()) || !positive(c.maxAngVelDeg)
                || !positive(c.maxAngAccDeg) || !positive(c.centripetalIn())) {
            throw new IllegalArgumentException(message);
        }
    }

    /** generate() without throwing: null on failure (the message goes into error[0] when error is not null). */
    public static KineticTrajectory tryGenerate(KineticPath path, KineticProject project, String[] error) {
        try {
            return generate(path, project);
        } catch (RuntimeException e) {
            if (error != null && error.length > 0) error[0] = e.getMessage();
            return null;
        }
    }
}
