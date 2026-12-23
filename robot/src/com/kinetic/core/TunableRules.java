// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import com.kinetic.KineticTunable;

import java.lang.reflect.Array;

/** What a field's {@link KineticTunable} says, after validation, and the check of its range. */
final class TunableRules {
    String label = "", units = "", description = "", role = "";
    double min = Double.NEGATIVE_INFINITY, max = Double.POSITIVE_INFINITY, step = 0;
    boolean declared = true, whileRunning = true;

    boolean hasRange() {
        return hasRange(min, max);
    }

    /** True when either bound is finite (an infinite bound is open). */
    static boolean hasRange(double min, double max) {
        return min > Double.NEGATIVE_INFINITY || max < Double.POSITIVE_INFINITY;
    }

    /** Thrown when a value is outside a field's @KineticTunable range (a refusal, not a type error). */
    static final class OutOfRangeException extends IllegalArgumentException {
        OutOfRangeException(String msg) {
            super(msg);
        }
    }

    /** Refuses a converted value outside the entry's range (every element of an array). */
    static void checkRange(Tunables.Entry e, Object v) {
        TunableRules a = e.ann;
        if (a == null || !a.hasRange()) return;
        String bad = firstOutside(v, a.min, a.max);
        if (bad == null) return;
        String rule = ruleText(a.min > Double.NEGATIVE_INFINITY, a.min, a.max < Double.POSITIVE_INFINITY, a.max);
        String what = e.type.endsWith("]") ? "Every value of " + e.id : e.id;
        throw new OutOfRangeException(what + " must be " + rule + ", not " + bad);
    }

    /** The first number in v (a number or a nested array of numbers) outside [min, max], formatted; null if none. */
    static String firstOutside(Object v, double min, double max) {
        if (v == null) return null;
        if (TunableTypes.fixedLength(v.getClass()) > 0) return firstOutside(TunableValues.openCvToArray(v), min, max);
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return d < min || d > max ? fmt(d) : null;
        }
        if (v.getClass().isArray()) {
            int n = Array.getLength(v);
            for (int i = 0; i < n; i++) {
                String s = firstOutside(Array.get(v, i), min, max);
                if (s != null) return s;
            }
        }
        return null;
    }

    static String rangeText(double min, double max) {
        if (min > Double.NEGATIVE_INFINITY && max < Double.POSITIVE_INFINITY) return fmt(min) + ".." + fmt(max);
        if (min > Double.NEGATIVE_INFINITY) return "the minimum " + fmt(min);
        return "the maximum " + fmt(max);
    }

    static String fmt(double d) {
        StringBuilder sb = new StringBuilder();
        if (Double.isNaN(d) || Double.isInfinite(d)) return String.valueOf(d);
        Json.writeDouble(sb, d);
        return sb.toString();
    }

    /**
     * "between min and max", "at least min", or "at most max". Each caller decides which bounds count: a field's range
     * by finiteness, a topic's meta by key presence (so an infinite bound there still reads "between").
     */
    static String ruleText(boolean hasMin, double min, boolean hasMax, double max) {
        if (hasMin && hasMax) return "between " + fmt(min) + " and " + fmt(max);
        return hasMin ? "at least " + fmt(min) : "at most " + fmt(max);
    }
}
