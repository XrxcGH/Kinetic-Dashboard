// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Brownout, over-current, and hub-fault trip logic for Kinetic's test OpModes (the Device Tester and the mechanism and
 * drive test runners). Plain Java, no SDK: the caller feeds it readings and acts on the returned {@link Trip}.
 *
 * <p>Rules: a brownout needs {@link Settings#brownoutSamples} consecutive readings at or below
 * {@link Settings#brownoutVolts}; an over-current needs a motor above {@link Settings#motorAmps} for at least
 * {@link Settings#motorMs}; a stall needs the hub's current-alert flag on two consecutive samples; a hub reset is a NEW
 * SDK warning that mentions a reset or a power loss. {@code NaN} readings never trip and never reset a counter or timer.
 *
 * <p>This is the only fault latch: the first trip latches and every feed method returns it until {@link #clear()}, so a
 * caller that checks any return value stops. Later trips while latched are ignored (the first one names the cause).
 * Statistics ({@link #minVolts()}, {@link #peakAmps}, {@link #meanAmps}) keep updating while latched.
 *
 * <p>Thread safety: every method is synchronized. The {@link Settings} object is read live, so a caller may change a
 * limit during a session (the Device Tester's {@code currentLimit}).
 */
public final class PowerGuard {
    /** REV's brownout sign (Control Hub troubleshooting). */
    public static final double BROWNOUT_VOLTS = 9.0;
    /** Same floor as the platform's battery reading: at or below this, no battery is connected. */
    public static final double NO_BATTERY_VOLTS = 0.5;
    /** Kinetic proposal, below REV's 10 A continuous port rating. */
    public static final double DEFAULT_MOTOR_AMPS = 8.0;
    public static final long DEFAULT_MOTOR_MS = 300;
    /** The Device Tester's {@code currentLimit} range in amps (0 turns the current checks off). */
    public static final double MIN_LIMIT_AMPS = 0.1, MAX_LIMIT_AMPS = 15;
    /** Below this battery reading the Device Tester shows a warning before the first powered command (never a refusal). */
    public static final double LOW_BATTERY_VOLTS = 12.0;

    /**
     * Limits and switches, read live on every feed. Defaults are the constants above. The fields are volatile so that a
     * change from another thread (a {@code hwSet} handler) is seen by the loop that feeds the guard.
     */
    public static final class Settings {
        public volatile double brownoutVolts = BROWNOUT_VOLTS;
        public volatile double motorAmps = DEFAULT_MOTOR_AMPS;
        public volatile long motorMs = DEFAULT_MOTOR_MS;
        public volatile int brownoutSamples = 2;
        public volatile boolean stopOnUnresponsive = true;
        public volatile boolean stopOnHubReset = true;
        /** Off: motor current and the current-alert flag never trip (statistics still update). */
        public volatile boolean currentCheck = true;

        /**
         * The Device Tester's {@code currentLimit} (DIAGNOSTICS-SPEC §3.4): 0 turns the current and current-alert checks
         * off; {@link #MIN_LIMIT_AMPS} to {@link #MAX_LIMIT_AMPS} sets {@link #motorAmps} and turns them on. Anything else
         * throws (see {@link #checkCurrentLimit}) and changes nothing.
         */
        public void currentLimit(double amps) {
            checkCurrentLimit(amps);
            if (amps == 0) {
                currentCheck = false;
            } else {
                motorAmps = amps;
                currentCheck = true;
            }
        }
    }

    /**
     * Validates a Device Tester {@code currentLimit} value: 0 (checks off) or {@link #MIN_LIMIT_AMPS} to
     * {@link #MAX_LIMIT_AMPS} amps. Throws {@link IllegalArgumentException} with a readable message otherwise.
     */
    public static void checkCurrentLimit(double amps) {
        if (Double.isNaN(amps) || Double.isInfinite(amps)) {
            throw new IllegalArgumentException("The current limit must be a number of amps");
        }
        if (amps != 0 && (amps < MIN_LIMIT_AMPS || amps > MAX_LIMIT_AMPS)) {
            throw new IllegalArgumentException("The current limit must be " + trim(MIN_LIMIT_AMPS) + " to "
                    + trim(MAX_LIMIT_AMPS) + " A, or 0 to turn the current checks off (got " + plain(amps) + " A)");
        }
    }

    /**
     * The Device Tester's pre-run battery note: a warning for the Driver Station telemetry when {@code volts} is below
     * {@link #LOW_BATTERY_VOLTS} (and above the no-battery floor), else null (also for NaN). Never a refusal.
     */
    public static String lowBatteryWarning(double volts) {
        if (Double.isNaN(volts) || volts <= NO_BATTERY_VOLTS || volts >= LOW_BATTERY_VOLTS) return null;
        return "Battery at " + oneDecimal(volts) + " V, below " + trim(LOW_BATTERY_VOLTS)
                + " V: motors may run weak and the hubs may brown out. Charge or swap the battery.";
    }

    /** One latched fault. */
    public static final class Trip {
        public static final String BROWNOUT = "brownout";
        public static final String OVER_CURRENT = "overCurrent";
        public static final String STALL = "stall";
        public static final String HUB_UNRESPONSIVE = "hubUnresponsive";
        public static final String HUB_RESET = "hubReset";
        public static final String NO_BATTERY = "noBattery";

        /** "brownout", "overCurrent", "stall", "hubUnresponsive", "hubReset", or "noBattery". */
        public final String kind;
        /** Hub name (brownout, hubUnresponsive), motor name (overCurrent, stall), the SDK warning (hubReset), or "". */
        public final String what;
        /** Volts (brownout, noBattery, hubUnresponsive) or amps (overCurrent, stall); NaN for hubReset. */
        public final double value;
        /** Plain language; ends with what to check and "then press Clear". */
        public final String message;

        Trip(String kind, String what, double value, String message) {
            this.kind = kind;
            this.what = what == null ? "" : what;
            this.value = value;
            this.message = message;
        }
    }

    private static final String CLEAR = ", then press Clear.";

    private final Settings settings;
    private Trip latched;

    // brownout: consecutive low readings and the lowest of that run, per hub
    private final Map<String, int[]> lowCount = new HashMap<String, int[]>();
    private final Map<String, double[]> lowMin = new HashMap<String, double[]>();
    // over-current: start of the current run above the limit (Long.MIN_VALUE = none) and its peak, per motor
    private final Map<String, long[]> overSince = new HashMap<String, long[]>();
    private final Map<String, double[]> overPeak = new HashMap<String, double[]>();
    // stall: consecutive alert flags, per motor
    private final Map<String, int[]> alertCount = new HashMap<String, int[]>();
    // statistics since start(): {peak, sum, count} per motor; lowest hub input
    private final Map<String, double[]> ampStats = new HashMap<String, double[]>();
    private double minVolts = Double.NaN;
    // warnings: the previous set (null = unknown: the next known set is the baseline and never trips)
    private List<String> lastWarnings;
    // the highest hub input preRun read (NaN when none was known)
    private double preRunVolts = Double.NaN;

    public PowerGuard(Settings s) {
        settings = s == null ? new Settings() : s;
    }

    /**
     * A new test or command: clears statistics, counters, and timers; keeps a latched trip and the warning baseline.
     * {@code nowNanos} is the caller's loop clock; timers start from the next reading, so it is not stored.
     */
    public synchronized void start(long nowNanos) {
        resetCounters();
        ampStats.clear();
        minVolts = Double.NaN;
    }

    /**
     * Before the first powered command: {@code noBattery} when at least one hub reports a voltage and none reads above
     * {@link #NO_BATTERY_VOLTS}. Unknown readings (NaN, no hubs, a failing reader) never trip. Also takes the current
     * SDK warnings as the baseline for {@link #warnings}, so a warning left over from before the test never trips. When
     * the warnings are unknown ({@code null}, or the read throws) the baseline becomes unknown too: the next known set
     * is then the baseline and never trips (an empty baseline would make a standing reset warning look new).
     */
    public synchronized Trip preRun(HubReader r) {
        preRunVolts = Double.NaN;
        if (r == null) return latched;
        List<String> hubs = null;
        try {
            hubs = r.hubNames();
        } catch (Throwable ignored) {
        }
        boolean anyKnown = false, anyAbove = false;
        double best = Double.NaN;
        if (hubs != null) {
            for (String h : hubs) {
                double v;
                try {
                    v = r.inputVolts(h);
                } catch (Throwable t) {
                    continue;
                }
                if (Double.isNaN(v)) continue;
                anyKnown = true;
                if (Double.isNaN(best) || v > best) best = v;
                if (v > NO_BATTERY_VOLTS) anyAbove = true;
            }
        }
        preRunVolts = best;
        List<String> w = null;
        try {
            w = r.warnings();
        } catch (Throwable ignored) {
            // unknown, like null
        }
        lastWarnings = w == null ? null : copy(w);
        if (anyKnown && !anyAbove) {
            latch(new Trip(Trip.NO_BATTERY, "", best,
                    "No 12 V battery reading: motors will not move. Connect and switch on the battery" + CLEAR));
        }
        return latched;
    }

    /** One hub reading. A brownout needs consecutive low readings; a hub that stopped responding trips at once. */
    public synchronized Trip hub(String hub, double volts, boolean notResponding, long nowNanos) {
        String name = hub == null ? "" : hub;
        if (notResponding && settings.stopOnUnresponsive) {
            latch(new Trip(Trip.HUB_UNRESPONSIVE, name, volts, "Stopped: " + label(name, "a hub")
                    + " stopped responding. Check its power and cable, and the hub LED (Hub LED codes on the Hardware"
                    + " page)" + CLEAR));
        }
        if (Double.isNaN(volts)) return latched;
        if (Double.isNaN(minVolts) || volts < minVolts) minVolts = volts;
        int[] count = intSlot(lowCount, name);
        double[] low = doubleSlot(lowMin, name, Double.NaN);
        if (volts <= settings.brownoutVolts) {
            count[0]++;
            if (Double.isNaN(low[0]) || volts < low[0]) low[0] = volts;
            if (count[0] >= Math.max(1, settings.brownoutSamples)) {
                latch(new Trip(Trip.BROWNOUT, name, low[0], "Stopped: " + label(name, "a hub") + " input fell to "
                        + oneDecimal(low[0]) + " V (" + trim(settings.brownoutVolts) + " V or lower is a brownout"
                        + " sign). Check the battery charge and the XT30 plugs" + CLEAR));
            }
        } else {
            count[0] = 0;
            low[0] = Double.NaN;
        }
        return latched;
    }

    /** One motor current reading. Over the limit for at least {@code motorMs} of samples trips; falling below resets. */
    public synchronized Trip motor(String motor, double amps, long nowNanos) {
        String name = motor == null ? "" : motor;
        if (Double.isNaN(amps)) return latched;
        double[] st = ampStats.get(name);
        if (st == null) {
            st = new double[] {amps, 0, 0};
            ampStats.put(name, st);
        }
        if (amps > st[0]) st[0] = amps;
        st[1] += amps;
        st[2]++;
        if (!settings.currentCheck) {
            // no stale run survives a switch back on
            overSince.remove(name);
            overPeak.remove(name);
            return latched;
        }
        long[] since = overSince.get(name);
        if (since == null) {
            since = new long[] {Long.MIN_VALUE};
            overSince.put(name, since);
        }
        double[] peak = doubleSlot(overPeak, name, Double.NaN);
        if (amps > settings.motorAmps) {
            if (since[0] == Long.MIN_VALUE) {
                since[0] = nowNanos;
                peak[0] = amps;
            } else if (amps > peak[0]) {
                peak[0] = amps;
            }
            long heldNanos = nowNanos - since[0];
            if (heldNanos >= Math.max(0L, settings.motorMs) * 1000000L) {
                latch(new Trip(Trip.OVER_CURRENT, name, peak[0], "Stopped " + label(name, "a motor") + ": above "
                        + oneDecimal(settings.motorAmps) + " A for " + oneDecimal(heldNanos / 1e9) + " s (peak "
                        + oneDecimal(peak[0]) + " A). Check for binding or a stall" + CLEAR));
            }
        } else {
            since[0] = Long.MIN_VALUE;
            peak[0] = Double.NaN;
        }
        return latched;
    }

    /** The hub's current-alert flag ({@code isOverCurrent}) for a motor: set on two consecutive samples is a stall. */
    public synchronized Trip alert(String motor, boolean overCurrent, long nowNanos) {
        String name = motor == null ? "" : motor;
        if (!settings.currentCheck) {
            alertCount.remove(name);
            return latched;
        }
        int[] count = intSlot(alertCount, name);
        if (overCurrent) {
            count[0]++;
            if (count[0] >= 2) {
                latch(new Trip(Trip.STALL, name, settings.motorAmps, "Stopped " + label(name, "a motor")
                        + ": the hub flagged its current alert (" + oneDecimal(settings.motorAmps)
                        + " A). Check for binding or a stall" + CLEAR));
            }
        } else {
            count[0] = 0;
        }
        return latched;
    }

    /**
     * The SDK's current hub warnings (polled about once a second). A warning that was not in the previous set and that
     * mentions a reset or a power loss trips {@code hubReset}. The first known set seen (here or in {@link #preRun}) is
     * the baseline, also after {@link #preRun} could not read them; a warning that goes away and comes back counts as new
     * again. {@code null} means unknown (a failed read, competition mode) and changes nothing, so a read failure cannot
     * make a standing warning look new.
     */
    public synchronized Trip warnings(List<String> current) {
        if (current == null) return latched;
        List<String> now = copy(current);
        List<String> before = lastWarnings;
        lastWarnings = now;
        if (before == null || !settings.stopOnHubReset) return latched;
        for (String w : now) {
            if (before.contains(w) || !mentionsReset(w)) continue;
            latch(new Trip(Trip.HUB_RESET, w, Double.NaN, "Stopped: a hub reset during the test, usually a brownout or"
                    + " a loose power wire. Check the battery and the power wires" + CLEAR));
            break;
        }
        return latched;
    }

    /** The highest hub input the last {@link #preRun} read, in volts; NaN when none was known (or no reader). */
    public synchronized double preRunVolts() {
        return preRunVolts;
    }

    /** The latched trip, or null. */
    public synchronized Trip tripped() {
        return latched;
    }

    /** The user pressed Clear: drops the latch and the trip counters and timers; statistics are kept. */
    public synchronized void clear() {
        latched = null;
        resetCounters();
    }

    /** Lowest hub input since {@link #start}, in volts; NaN when none. */
    public synchronized double minVolts() {
        return minVolts;
    }

    /** Highest current for the motor since {@link #start}, in amps; NaN when none. */
    public synchronized double peakAmps(String motor) {
        double[] st = ampStats.get(motor == null ? "" : motor);
        return st == null ? Double.NaN : st[0];
    }

    /** Mean current for the motor since {@link #start}, in amps; NaN when none. */
    public synchronized double meanAmps(String motor) {
        double[] st = ampStats.get(motor == null ? "" : motor);
        return st == null || st[2] == 0 ? Double.NaN : st[1] / st[2];
    }

    // ---------------------------------------------------------------------------------------------------- helpers

    private void latch(Trip t) {
        if (latched == null) latched = t;
    }

    private void resetCounters() {
        lowCount.clear();
        lowMin.clear();
        overSince.clear();
        overPeak.clear();
        alertCount.clear();
    }

    static boolean mentionsReset(String w) {
        if (w == null) return false;
        String s = w.toLowerCase(Locale.US);
        return s.contains("reset") || s.contains("power loss") || s.contains("lost power")
                || s.contains("loss of power");
    }

    private static List<String> copy(List<String> in) {
        List<String> out = new ArrayList<String>();
        if (in == null) return out;
        for (String w : in) {
            if (w != null) out.add(w);
        }
        return out;
    }

    private static int[] intSlot(Map<String, int[]> m, String key) {
        int[] v = m.get(key);
        if (v == null) {
            v = new int[1];
            m.put(key, v);
        }
        return v;
    }

    private static double[] doubleSlot(Map<String, double[]> m, String key, double init) {
        double[] v = m.get(key);
        if (v == null) {
            v = new double[] {init};
            m.put(key, v);
        }
        return v;
    }

    /** The name for a message, or {@code fallback} when it is empty. */
    private static String label(String name, String fallback) {
        return name.isEmpty() ? fallback : name;
    }

    static String oneDecimal(double v) {
        return String.format(Locale.US, "%.1f", v);
    }

    /** Up to three decimals without trailing zeros: 20.0 → "20", 0.05 → "0.05", 15.01 → "15.01". */
    static String plain(double v) {
        String s = String.format(Locale.US, "%.3f", v);
        if (s.indexOf('.') < 0) return s;
        s = s.replaceAll("0+$", "");
        return s.endsWith(".") ? s.substring(0, s.length() - 1) : s;
    }

    /** 9.0 → "9", 8.5 → "8.5". */
    static String trim(double v) {
        if (v == Math.rint(v) && !Double.isInfinite(v)) return String.valueOf((long) v);
        return oneDecimal(v);
    }
}
