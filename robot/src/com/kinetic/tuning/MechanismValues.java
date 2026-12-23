// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Locale;
import java.util.Map;

/** Small number, text, and params helpers the mechanism tests share. Package-private. */
final class MechanismValues {
    private MechanismValues() {
    }

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    static double num(Map<String, Object> m, String k, double def) {
        return DriveTests.num(m, k, def);
    }

    static boolean bool(Map<String, Object> m, String k, boolean def) {
        return DriveTests.bool(m, k, def);
    }

    static String str(Map<String, Object> m, String k, String def) {
        return DriveTests.str(m, k, def);
    }

    static double clamp(double v, double lo, double hi) {
        return v < lo ? lo : v > hi ? hi : v;
    }

    static String fmt(double v, int decimals) {
        if (!finite(v)) return "?";
        return String.format(Locale.US, "%." + decimals + "f", v);
    }

    /** A number for a result: null when it is NaN or infinite. */
    static Double d(double v) {
        return finite(v) ? Double.valueOf(v) : null;
    }
}
