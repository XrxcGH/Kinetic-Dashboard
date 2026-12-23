// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import java.util.Locale;

/** Small math and text helpers the simulator's classes share. */
final class SimMath {
    private SimMath() {
    }

    static double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a < -Math.PI) a += 2 * Math.PI;
        return a;
    }

    static double round2(double v) {
        return Math.round(v * 100) / 100.0;
    }

    static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    static String fmt0(double v) {
        return String.format(Locale.US, "%.0f", v);
    }

    static String format3(double v) {
        return String.format(Locale.US, "%.3f", v);
    }
}
