// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

/**
 * A {@link TuneIO} that never sends a non-finite power: a NaN or infinite power becomes zero on that channel, every
 * other channel this test drives is zeroed too, and the runner stops the test at the end of the step. No allocation
 * per call.
 */
final class GuardedTuneIO implements TuneIO {
    final TuneIO io;
    final int channels;
    private volatile String nonFinite;

    GuardedTuneIO(TuneIO io, int channels) {
        this.io = io;
        this.channels = Math.max(channels, 0);
    }

    String take() {
        String s = nonFinite;
        nonFinite = null;
        return s;
    }

    @Override
    public void setPower(int ch, double power) {
        if (!TuneLimits.finite(power)) {
            for (int i = 0; i < channels; i++) io.setPower(i, 0);
            if (ch >= channels) io.setPower(ch, 0);
            nonFinite = "A motor power was not a finite number (" + power + "); the motors were stopped.";
            return;
        }
        io.setPower(ch, power);
    }

    @Override
    public double position(int ch) {
        return io.position(ch);
    }

    @Override
    public double velocity(int ch) {
        return io.velocity(ch);
    }

    @Override
    public double batteryVolts() {
        return io.batteryVolts();
    }

    @Override
    public boolean digital(int ch) {
        return io.digital(ch);
    }

    @Override
    public long nanoTime() {
        return io.nanoTime();
    }

    @Override
    public void prepareForTest(int ch) {
        io.prepareForTest(ch);
    }

    @Override
    public void setFloat(int ch, boolean on) {
        io.setFloat(ch, on);
    }

    @Override
    public String previousRunMode(int ch) {
        return io.previousRunMode(ch);
    }

    @Override
    public void restore() {
        io.restore();
    }
}
