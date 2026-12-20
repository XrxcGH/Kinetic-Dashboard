// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Collections;
import java.util.Locale;
import java.util.Map;

/**
 * The limits every tuning test shares (MECHANISM-TOOLS-SPEC §8.2, DRIVE-TUNING-SPEC §9): the power cap, the time cap,
 * the battery block and warning, the NaN guard, and the geofence helpers (lane distance plus 24 in, 48 in of cross-drift,
 * and a heading-count limit for spins). Plain static helpers with no allocation on the per-loop paths, and one piece of
 * state: the team's output cap ({@code Kinetic.tuning.maxPower}). Internal: not a team API. Java 8, no lambdas.
 */
public final class TuneLimits {
    /** A run is refused below this battery voltage (volts). */
    public static final double BATTERY_BLOCK_VOLTS = 12.0;
    /** A run starts with a warning below this battery voltage (volts). */
    public static final double BATTERY_WARN_VOLTS = 12.5;
    /** Default power cap of a mechanism test (MECHANISM-TOOLS-SPEC §8.2); drive tests set their own per kind. */
    public static final double DEFAULT_POWER_CAP = 0.4;
    /** Never above full power. */
    public static final double MAX_POWER_CAP = 1.0;
    /** Default time cap of a mechanism test, in seconds. */
    public static final double DEFAULT_TIME_CAP_S = 10;
    /** No test runs longer than this, whatever its params say (the drive LOCALIZATION walk-around is 300 s). */
    public static final double MAX_TIME_CAP_S = 600;
    /**
     * The runner's own time cap sits this far past the test's {@code limits.timeoutS}, so the procedure's own cap (which
     * ends the test with its own message) fires first; the runner's is the backstop.
     */
    public static final double TIME_CAP_GRACE_S = 2;
    /** Past the lane's distance plus this, a test aborts (upstream Pedro OVERRUN). */
    public static final double OVERRUN_IN = 24;
    /** Cross-drift abort (upstream Pedro DRIFT). */
    public static final double CROSS_DRIFT_IN = 48;
    /**
     * The output cap of every library test when the team's code sets none ({@code Kinetic.tuning.maxPower};
     * SOLO-TESTING-SPEC §5 Phase C, decision S3): per-test caps can only go lower. The flywheel and roller Max speed
     * test is exempt ({@link #teamMax(boolean)}).
     */
    public static final double KINETIC_DEFAULT_MAX_POWER = 0.6;
    /** The range {@code Kinetic.tuning.maxPower} accepts (decision S3); values outside it are clamped into it. */
    public static final double TEAM_MAX_MIN = 0.1, TEAM_MAX_MAX = 1.0;

    /** The team's output cap from {@code Kinetic.tuning.maxPower}, or NaN when the team's code set none. */
    private static volatile double teamMax = Double.NaN;

    private TuneLimits() {
    }

    /**
     * Sets the team's output cap ({@code Kinetic.tuning.maxPower}): clamped to {@link #TEAM_MAX_MIN} to
     * {@link #TEAM_MAX_MAX}; NaN clears it (back to {@link #KINETIC_DEFAULT_MAX_POWER}). Returns the value stored.
     */
    public static double setTeamMax(double max) {
        double v = Double.isNaN(max) ? Double.NaN : Math.max(TEAM_MAX_MIN, Math.min(TEAM_MAX_MAX, max));
        teamMax = v;
        return v;
    }

    /** True when the team's code set an output cap. */
    public static boolean teamMaxSet() {
        return !Double.isNaN(teamMax);
    }

    /**
     * The output cap every test applies: the team's, or {@link #KINETIC_DEFAULT_MAX_POWER} when none is set (a test
     * exempt from the default uses {@link #teamMax(boolean)}).
     */
    public static double teamMax() {
        double t = teamMax;
        return Double.isNaN(t) ? KINETIC_DEFAULT_MAX_POWER : t;
    }

    /**
     * The output cap a test applies: the team's when its code set one; otherwise {@link #KINETIC_DEFAULT_MAX_POWER},
     * or {@link #MAX_POWER_CAP} for a test exempt from the Kinetic default (flywheel and roller Max speed, which spins in
     * place and needs full power to measure top speed; user decision 2026-12-14).
     */
    public static double teamMax(boolean exemptFromDefault) {
        double t = teamMax;
        if (!Double.isNaN(t)) return t;
        return exemptFromDefault ? MAX_POWER_CAP : KINETIC_DEFAULT_MAX_POWER;
    }

    /**
     * The tuning OpModes' INIT line: "Output cap 0.8", or "Output cap 0.6 (Kinetic default)" when the team's code set
     * none.
     */
    public static String outputCapLine() {
        double t = teamMax;
        if (Double.isNaN(t)) return "Output cap " + capText(KINETIC_DEFAULT_MAX_POWER) + " (Kinetic default)";
        return "Output cap " + capText(t);
    }

    /**
     * The start note when {@code limits.powerCap} is above the team's output cap, which then governs: for example
     * "Output cap 0.6 (Kinetic default): this test runs at 0.6, not 1.0." Null when the test's cap is absent or not
     * above the team's. Built once at a test's start, never per loop.
     */
    public static String capNote(Map<String, Object> limits) {
        return capNote(limits, false);
    }

    /** {@link #capNote(Map)} for a test that may be exempt from the Kinetic default ({@link #teamMax(boolean)}). */
    public static String capNote(Map<String, Object> limits, boolean exemptFromDefault) {
        double pc = number(limits, "powerCap", Double.NaN);
        if (exemptFromDefault && !teamMaxSet() && finite(pc) && pc > KINETIC_DEFAULT_MAX_POWER + 1e-9) {
            return "Output cap " + capText(KINETIC_DEFAULT_MAX_POWER)
                    + " (Kinetic default) does not apply to Max speed: this test runs at up to "
                    + capText(Math.min(pc, MAX_POWER_CAP)) + ".";
        }
        double t = teamMax(exemptFromDefault);
        if (!finite(pc) || !(pc > t + 1e-9)) return null;
        return outputCapLine() + ": this test runs at " + capText(t) + ", not " + capText(Math.min(pc, MAX_POWER_CAP))
                + ".";
    }

    /** A cap as text: "0.6", "1.0", "0.75" (up to two decimals, at least one). */
    static String capText(double v) {
        String s = String.format(Locale.US, "%.2f", v);
        return s.endsWith("0") ? s.substring(0, s.length() - 1) : s;
    }

    /** True for a number that is neither NaN nor infinite. */
    public static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /**
     * The power cap from {@code limits.powerCap}, or {@code def} when it is absent, never above the team's output cap
     * ({@link #teamMax()}): {@code min(cap, teamMax)}. Throws with a readable message when the given cap is not above 0
     * or is above 1.
     */
    public static double powerCap(Map<String, Object> limits, double def) {
        return powerCap(limits, def, false);
    }

    /**
     * {@link #powerCap(Map, double)} with the Kinetic default skipped when {@code exemptFromDefault}
     * ({@link #teamMax(boolean)}).
     */
    public static double powerCap(Map<String, Object> limits, double def, boolean exemptFromDefault) {
        double cap = number(limits, "powerCap", def);
        if (!(cap > 0) || cap > MAX_POWER_CAP) {
            throw new IllegalArgumentException("limits.powerCap must be above 0 and at most 1.");
        }
        return Math.min(cap, teamMax(exemptFromDefault));
    }

    /**
     * {@code power} clamped to {@code ±min(cap, teamMax)} ({@link #teamMax()}); a non-finite power becomes 0 (never
     * sent).
     */
    public static double clampPower(double power, double cap) {
        return clampPower(power, cap, false);
    }

    /**
     * {@link #clampPower(double, double)} with the Kinetic default skipped when {@code exemptFromDefault}
     * ({@link #teamMax(boolean)}).
     */
    public static double clampPower(double power, double cap, boolean exemptFromDefault) {
        if (!finite(power)) return 0;
        double c = finite(cap) ? Math.min(Math.min(Math.abs(cap), MAX_POWER_CAP), teamMax(exemptFromDefault)) : 0;
        if (power > c) return c;
        if (power < -c) return -c;
        return power;
    }

    /**
     * The runner's time cap in seconds: {@code limits.timeoutS} (or {@code defS} when absent or not above 0) plus
     * {@link #TIME_CAP_GRACE_S}, never above {@link #MAX_TIME_CAP_S}.
     */
    public static double timeCapS(Map<String, Object> limits, double defS) {
        double t = number(limits, "timeoutS", defS);
        if (!(t > 0)) t = defS > 0 ? defS : DEFAULT_TIME_CAP_S;
        return Math.min(MAX_TIME_CAP_S, t + TIME_CAP_GRACE_S);
    }

    /** True when the reading blocks a powered run (below {@link #BATTERY_BLOCK_VOLTS}). An unknown reading never blocks. */
    public static boolean batteryBlocks(double volts) {
        return finite(volts) && volts < BATTERY_BLOCK_VOLTS;
    }

    /** True when the reading warns (at least the block level, below {@link #BATTERY_WARN_VOLTS}). */
    public static boolean batteryWarns(double volts) {
        return finite(volts) && volts >= BATTERY_BLOCK_VOLTS && volts < BATTERY_WARN_VOLTS;
    }

    /** The refusal for a low battery, one sentence for the app. */
    public static String batteryBlockMessage(double volts) {
        return "The battery reads " + oneDecimal(volts) + " V, below " + oneDecimal(BATTERY_BLOCK_VOLTS)
                + " V: charge or swap it before a powered test.";
    }

    /** The warning for a battery between the block and warning levels. */
    public static String batteryWarnMessage(double volts) {
        return "The battery reads " + oneDecimal(volts) + " V (below " + oneDecimal(BATTERY_WARN_VOLTS)
                + " V): results may differ from a full battery.";
    }

    /** True when {@code traveledIn} is past the lane ({@code distanceIn}) plus {@link #OVERRUN_IN}. */
    public static boolean overrun(double traveledIn, double distanceIn) {
        return finite(traveledIn) && finite(distanceIn) && Math.abs(traveledIn) > Math.abs(distanceIn) + OVERRUN_IN;
    }

    /** True when the sideways drift is past {@code limitIn} ({@link #CROSS_DRIFT_IN} when not above 0). */
    public static boolean crossDrift(double crossIn, double limitIn) {
        double lim = limitIn > 0 ? limitIn : CROSS_DRIFT_IN;
        return finite(crossIn) && Math.abs(crossIn) > lim;
    }

    /** True when the heading turned so far is past {@code limitRad}; a limit of 0 or less means none. */
    public static boolean headingCount(double turnedRad, double limitRad) {
        return limitRad > 0 && finite(turnedRad) && Math.abs(turnedRad) > limitRad;
    }

    /** A number from {@code m}, or {@code def} when it is absent or not finite. */
    static double number(Map<String, Object> m, String k, double def) {
        Object o = m == null ? null : m.get(k);
        if (!(o instanceof Number)) return def;
        double d = ((Number) o).doubleValue();
        return finite(d) ? d : def;
    }

    /** {@code params.limits}, or an empty map. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> limits(Map<String, Object> params) {
        Object o = params == null ? null : params.get("limits");
        return o instanceof Map ? (Map<String, Object>) o : Collections.<String, Object>emptyMap();
    }

    static String oneDecimal(double v) {
        return String.format(Locale.US, "%.1f", v);
    }
}
