// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

/**
 * A {@link DriveIO} that never sends a non-finite power: when any power in a call is NaN or infinite, every motor
 * gets zero instead and the runner stops the test at the end of the step. No allocation per call.
 */
final class GuardedDriveIO implements DriveIO {
    final DriveIO io;
    private double[] zeros;
    private volatile String nonFinite;

    GuardedDriveIO(DriveIO io) {
        this.io = io;
        int n = io.motorCount();
        zeros = new double[Math.max(n, 0)];
    }

    String take() {
        String s = nonFinite;
        nonFinite = null;
        return s;
    }

    @Override
    public int motorCount() {
        return io.motorCount();
    }

    @Override
    public void setPowers(double[] powers) {
        if (powers == null) return;
        for (int i = 0; i < powers.length; i++) {
            if (!TuneLimits.finite(powers[i])) {
                if (zeros.length != powers.length) zeros = new double[powers.length];
                io.setPowers(zeros);
                nonFinite = "A motor power was not a finite number (" + powers[i] + "); the motors were stopped.";
                return;
            }
        }
        io.setPowers(powers);
    }

    @Override
    public void zeroPowerBrake(boolean brake) {
        io.zeroPowerBrake(brake);
    }

    @Override
    public void wheelPositions(double[] out) {
        io.wheelPositions(out);
    }

    @Override
    public void wheelVelocities(double[] out) {
        io.wheelVelocities(out);
    }

    @Override
    public boolean pose(double[] out) {
        return io.pose(out);
    }

    @Override
    public boolean robotVelocity(double[] out) {
        return io.robotVelocity(out);
    }

    @Override
    public int pods(double[] posOut, double[] velOut) {
        return io.pods(posOut, velOut);
    }

    @Override
    public boolean imuRates(double[] out) {
        return io.imuRates(out);
    }

    @Override
    public double batteryVolts() {
        return io.batteryVolts();
    }

    @Override
    public long nanoTime() {
        return io.nanoTime();
    }

    @Override
    public void prepareForTest() {
        io.prepareForTest();
    }

    @Override
    public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
        io.configureLocalizerForTest(zeroOffsets, forwardDirections);
    }

    @Override
    public void restore() {
        io.restore();
    }
}
