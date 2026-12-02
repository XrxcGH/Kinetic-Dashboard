package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.HashMap;
import java.util.Map;

/**
 * Trajectory follower (AUTO-DESIGN.md 3.5): feedforward from the trajectory plus PID on x/y (shared translation gains)
 * and on rotation. The gains are read every call from dashboard numbers, so they are live-tunable:
 * "Auto/Controller/Translation/kP" (kI, kD), "Auto/Controller/Rotation/kP" (kI, kD), plus the path end checks
 * "Auto/Controller/End tolerance in" (1.0), "Auto/Controller/End tolerance deg" (2.0), and "Auto/Controller/End timeout s"
 * (0.5). Defaults come from the project's controller block.
 * <pre>
 *   ff = (v·cos(heading), v·sin(heading), angVel)          heading = direction of travel
 *   e  = target − pose (rotation: shortest angle)           i += e·dt (clamped)   d = (e − e_prev) / dt
 *   out = ff + kP·e + kI·i + kD·d
 * </pre>
 * Units: inches, seconds; translation gains are (in/s) per in, rotation gains (rad/s) per rad.
 */
public final class KineticHolonomicController {
    public static final String PREFIX = "Auto/Controller/";
    public static final double I_MAX_TRANSLATION = 6;
    public static final double I_MAX_ROTATION = 0.5;

    private final KineticProject.Gains defaults;
    private boolean first = true;
    private double ix;
    private double iy;
    private double ir;
    private double px;
    private double py;
    private double pr;
    private double ex;
    private double ey;
    private double erDeg;

    public KineticHolonomicController(KineticProject.Gains defaults) {
        this.defaults = defaults == null ? KineticProject.Gains.defaults() : defaults;
    }

    /** Clears the integral and derivative history (call when a new path starts). */
    public void reset() {
        first = true;
        ix = iy = ir = 0;
        px = py = pr = 0;
    }

    private static double clamp(double v, double lo, double hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    /** The default each dashboard number was last read with (to follow project changes nobody tuned over). */
    private static final Map<String, Double> LAST_DEFAULTS = new HashMap<String, Double>();

    /**
     * Kinetic.number(PREFIX + name, def). When the default changed since the last read (the project file changed) and
     * the dashboard value still equals the old default (nobody tuned it), the value follows the new default.
     */
    private static double num(String name, double def) {
        String full = PREFIX + name;
        double v = Kinetic.number(full, def);
        synchronized (LAST_DEFAULTS) {
            Double last = LAST_DEFAULTS.get(full);
            if (last != null && last.doubleValue() != def && v == last.doubleValue()) {
                try {
                    TopicStore store = KineticCore.get().topics();
                    Topic t = store.get(full);
                    if (t != null) store.setValue(t, Double.valueOf(def), KineticCore.now());
                } catch (Throwable ignored) {
                    // the value below still follows the project
                }
                v = def;
            }
            LAST_DEFAULTS.put(full, def);
        }
        return Double.isNaN(v) || Double.isInfinite(v) ? def : v;
    }

    /** Position tolerance (in) for the end of a path. */
    public static double endToleranceIn() {
        return num("End tolerance in", 1.0);
    }

    /** Rotation tolerance (deg) for the end of a path. */
    public static double endToleranceDeg() {
        return num("End tolerance deg", 2.0);
    }

    /** Extra time (s) after a path's planned end to settle within the tolerances. */
    public static double endTimeoutS() {
        return num("End timeout s", 0.5);
    }

    /**
     * Returns {vx, vy, omegaRadPerS} field-relative (project frame) for a target state (project frame: x, y,
     * headingDeg, rotationDeg, velIn, angVelDeg) and the pose {x, y, headingRad}. dtS is clamped to [0.001, 0.1].
     */
    public double[] calculate(KineticTrajectory.State target, double[] pose, double dtS) {
        double tkP = num("Translation/kP", defaults.translationKP);
        double tkI = num("Translation/kI", defaults.translationKI);
        double tkD = num("Translation/kD", defaults.translationKD);
        double rkP = num("Rotation/kP", defaults.rotationKP);
        double rkI = num("Rotation/kI", defaults.rotationKI);
        double rkD = num("Rotation/kD", defaults.rotationKD);
        double dt = clamp(Double.isNaN(dtS) ? 0.02 : dtS, 0.001, 0.1);

        double h = target.headingDeg * KineticAutoMath.DEG;
        double ffx = target.velIn * Math.cos(h);
        double ffy = target.velIn * Math.sin(h);
        double ffw = target.angVelDeg * KineticAutoMath.DEG;

        double x = pose[0];
        double y = pose[1];
        double hr = pose.length > 2 ? pose[2] : 0;
        ex = target.x - x;
        ey = target.y - y;
        erDeg = KineticAutoMath.shortestDeltaDeg(hr * KineticAutoMath.RAD2DEG, target.rotationDeg);
        double er = erDeg * KineticAutoMath.DEG;

        ix = clamp(ix + ex * dt, -I_MAX_TRANSLATION, I_MAX_TRANSLATION);
        iy = clamp(iy + ey * dt, -I_MAX_TRANSLATION, I_MAX_TRANSLATION);
        ir = clamp(ir + er * dt, -I_MAX_ROTATION, I_MAX_ROTATION);
        double dx = first ? 0 : (ex - px) / dt;
        double dy = first ? 0 : (ey - py) / dt;
        double dr = first ? 0 : (er - pr) / dt;
        first = false;
        px = ex;
        py = ey;
        pr = er;

        double[] out = new double[]{
                ffx + tkP * ex + tkI * ix + tkD * dx,
                ffy + tkP * ey + tkI * iy + tkD * dy,
                ffw + rkP * er + rkI * ir + rkD * dr};
        for (int i = 0; i < 3; i++) {
            if (Double.isNaN(out[i]) || Double.isInfinite(out[i])) out[i] = 0;
        }
        return out;
    }

    public double lastErrorXIn() {
        return ex;
    }

    public double lastErrorYIn() {
        return ey;
    }

    public double lastErrorRotDeg() {
        return erDeg;
    }

    /** sqrt(ex² + ey²) of the last call. */
    public double lastErrorDistanceIn() {
        return Math.sqrt(ex * ex + ey * ey);
    }
}
