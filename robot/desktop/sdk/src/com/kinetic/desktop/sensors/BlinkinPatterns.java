package com.kinetic.desktop.sensors;

import com.kinetic.desktop.hardware.SimServoController;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;

/**
 * Reads a REV Blinkin's pattern back from the servo position FIRST's {@code RevBlinkinLedDriver.setPattern} commanded.
 * The table comes from FIRST's own driver (each pattern set once on a scratch port), so it follows FIRST's encoding.
 */
final class BlinkinPatterns {
    private static double[] positions;
    private static RevBlinkinLedDriver.BlinkinPattern[] patterns;

    private BlinkinPatterns() {
    }

    private static synchronized void load() {
        if (positions != null) return;
        RevBlinkinLedDriver.BlinkinPattern[] all = RevBlinkinLedDriver.BlinkinPattern.values();
        SimServoController scratch = new SimServoController("Blinkin patterns", null, 1);
        RevBlinkinLedDriver driver = new RevBlinkinLedDriver(scratch, 0);
        double[] at = new double[all.length];
        for (int i = 0; i < all.length; i++) {
            driver.setPattern(all[i]);
            at[i] = scratch.port(0).position();
        }
        patterns = all;
        positions = at;
    }

    /** The pattern's name for a commanded position, or "position 0.123" when it is not one of FIRST's patterns. */
    static String at(double position) {
        load();
        int best = -1;
        double gap = Double.POSITIVE_INFINITY;
        for (int i = 0; i < positions.length; i++) {
            double g = Math.abs(positions[i] - position);
            if (g < gap) {
                gap = g;
                best = i;
            }
        }
        if (best < 0 || gap > 1e-6 || Double.isNaN(position)) return String.format(java.util.Locale.US, "position %.4f", position);
        return patterns[best].name();
    }
}
