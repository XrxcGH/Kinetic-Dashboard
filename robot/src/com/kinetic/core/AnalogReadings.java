// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Collections;
import java.util.Map;

/**
 * Analog input readings for the hardware monitor (DIAGNOSTICS-SPEC hardware monitor; MECHANISM-TOOLS-SPEC servo range
 * finder): {@code HW/<name>/voltage}, the input's voltage in volts ({@code AnalogInput.getVoltage()}, 0 to 3.3 V on a
 * REV hub), rounded to 3 decimals, meta {@code units = "V"}. The Device Tester's servo range finder reads a feedback
 * servo's position from it.
 *
 * <p>Throttled like the other extra reads (motor current, the hub pass): an analog read can be one hub command per
 * input, so the inputs are read at most {@link #MAX_HZ} times a second, on the monitor passes that {@link #due} lets
 * through, whatever the monitor's rate. One instance per platform, used by the hardware monitor thread only.
 */
public final class AnalogReadings {
    /** The most analog reads per second, per input. */
    public static final double MAX_HZ = 5;
    /**
     * Least time between two analog passes: a little under 1 / {@link #MAX_HZ}, so a 5 Hz monitor (one pass every 200 ms
     * plus the pass itself) reads on every pass and a 10 Hz one on every other pass despite timer jitter (180 ms).
     */
    static final long MIN_GAP_NANOS = (long) (0.9e9 / MAX_HZ);

    static final Map<String, Object> VOLTS_META = Collections.unmodifiableMap(Json.obj("units", "V"));

    private boolean started;
    private long lastNanos;

    /**
     * True when this monitor pass, at {@code nowNanos} (System.nanoTime), reads the analog inputs; the first pass always
     * does. Never allocates.
     */
    public boolean due(long nowNanos) {
        if (started && nowNanos - lastNanos < MIN_GAP_NANOS) return false;
        started = true;
        lastNanos = nowNanos;
        return true;
    }

    /** The voltage topic of an analog input: {@code HW/<name>/voltage}. */
    public static String topic(String name) {
        return "HW/" + name + "/voltage";
    }

    /**
     * Publishes one input's reading. A failed read is {@code NaN} (the platform catches the read's exception): nothing is
     * published then, so the app keeps showing "no reading" rather than a made-up 0 V. Never throws.
     */
    public static void put(KineticCore core, String name, double volts) {
        if (core == null || name == null || Double.isNaN(volts) || Double.isInfinite(volts)) return;
        try {
            core.putHardware(topic(name), Topic.DOUBLE, Math.round(volts * 1000.0) / 1000.0, VOLTS_META);
        } catch (Throwable ignored) {
            // never throw into the monitor
        }
    }
}
