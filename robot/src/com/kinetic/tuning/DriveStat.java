// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

/** Running peak and RMS of a series. */
final class DriveStat {
    double peak, sumSq;
    int count;

    void add(double v) {
        if (!DriveTests.finite(v)) return;
        peak = Math.max(peak, Math.abs(v));
        sumSq += v * v;
        count++;
    }

    double rms() {
        return count > 0 ? Math.sqrt(sumSq / count) : Double.NaN;
    }

    void reset() {
        peak = 0;
        sumSq = 0;
        count = 0;
    }
}
