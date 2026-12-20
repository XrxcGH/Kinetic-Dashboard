// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/**
 * Shared constants and angle helpers of the Auto Builder math. The TypeScript mirror is
 * app/src/autobuilder/math/trajectory.ts, collision.ts, and pathfind.ts; both must agree within 1e-6 relative.
 * Lengths are always {@code Math.sqrt(dx * dx + dy * dy)} (never Math.hypot or Math.pow).
 */
public final class KineticAutoMath {
    private KineticAutoMath() {
    }

    public static final double RES_IN = 0.5;
    public static final int ARC_STEPS = 128;
    public static final double EPS_LEN = 1e-9;
    public static final double EPS_DERIV = 1e-6;
    public static final double CORNER_DEG = 2.0;
    /** A travel-heading jump between neighbor samples above this is a cusp (the path turns back): a stop point. */
    public static final double CUSP_DEG = 90.0;
    public static final double MIN_PATH_LEN_IN = 0.1;
    public static final double POINT_BLEND_IN = 6.0;
    public static final double UNLIMITED_ACC_IN = 10000;
    public static final double UNLIMITED_ANG_ACC = 100000;
    public static final double COLLIDE_DT_S = 0.02;
    public static final double GRID_IN = 2.0;
    public static final double PATHFIND_CLEAR_IN = 1.0;
    public static final int NEAREST_FREE_CELLS = 12;
    public static final double SQRT2 = 1.4142135623730951;
    public static final double FIT_FRACTION = 0.3;
    public static final double FIT_FRACTION_TIGHT = 0.1;
    public static final double DEG = Math.PI / 180;
    public static final double RAD2DEG = 180 / Math.PI;

    /** a − 360·ceil((a − 180) / 360): the result is in (−180, 180]. */
    public static double wrapDeg(double a) {
        return a - 360 * Math.ceil((a - 180) / 360);
    }

    /** The shortest signed turn from a to b (degrees), in (−180, 180]. */
    public static double shortestDeltaDeg(double a, double b) {
        return wrapDeg(b - a);
    }

    /** sqrt(dx·dx + dy·dy). */
    public static double len(double dx, double dy) {
        return Math.sqrt(dx * dx + dy * dy);
    }

    static double clamp(double v, double lo, double hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    /** Neither NaN nor infinite. */
    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }
}
