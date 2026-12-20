// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.tuning.DriveIO;

/**
 * The simulator's {@link DriveIO} (DRIVE-TUNING-SPEC §6) over a {@link DrivePlant}: the Drive Tuning tests run on it
 * exactly as they run on a robot through {@code FtcDriveIO}. Motor order is the tests' ({@code fl, fr, bl, br} for
 * mecanum; left, left, right, right for tank); a positive power drives that wheel forward when the wiring is right.
 * The clock is the plant's simulated time, so a test runs the same at any speed.
 *
 * <p>Faults ({@link SimFaults}) handled here, between the team's view and the plant: {@code driveMotorsSwapped} (front
 * left and back left trade ports, power and encoder), {@code driveSideReversed} (the right side runs backward),
 * {@code driveEncoderReversed} (front left counts down), and {@code driveLocalizerDead} (pose, velocity, and pods read
 * zero). The plant handles the rest.
 *
 * <p>{@link #prepareForTest()} records the zero-power behavior and the localizer configuration and marks the
 * short-lane wall's origin; {@link #configureLocalizerForTest} changes only a Pinpoint's or an OTOS's configuration (as
 * on a robot, where the other localizers live in team code); {@link #restore()} puts both back, and with the Pinpoint
 * quirk on ({@code DrivePlant.Truth.pinpointResetAfterStop}) the Pinpoint's pose resets to zero. Java 8; never throws.
 */
public final class SimDriveIO implements DriveIO {
    private final DrivePlant plant;
    private final SimFaults faults;
    private final double[] est = new double[3];
    private boolean prepared;
    private boolean savedBrake;
    private DrivePlant.LocalizerConfig savedConfig;
    private int prepares, restores;

    public SimDriveIO(DrivePlant plant) {
        if (plant == null) throw new IllegalArgumentException("SimDriveIO needs a drive plant");
        this.plant = plant;
        this.faults = plant.faults();
    }

    public DrivePlant plant() {
        return plant;
    }

    /** How many times a test prepared and restored the drive (tests check they pair). */
    public int prepareCount() {
        return prepares;
    }

    public int restoreCount() {
        return restores;
    }

    /** The plant port a team-side motor index drives (front left and back left trade places when swapped). */
    int port(int i) {
        if (!plant.tank() && faults.isOn(SimFaults.DRIVE_MOTORS_SWAPPED)) {
            if (i == DrivePlant.FL) return DrivePlant.BL;
            if (i == DrivePlant.BL) return DrivePlant.FL;
        }
        return i;
    }

    /** -1 for a right-side port while the side is reversed. */
    private double sideSign(int port) {
        if (!faults.isOn(SimFaults.DRIVE_SIDE_REVERSED)) return 1;
        boolean right = plant.tank() ? port >= 2 : port == DrivePlant.FR || port == DrivePlant.BR;
        return right ? -1 : 1;
    }

    private boolean dead() {
        return faults.isOn(SimFaults.DRIVE_LOCALIZER_DEAD);
    }

    @Override
    public int motorCount() {
        return DrivePlant.MOTORS;
    }

    @Override
    public void setPowers(double[] powers) {
        for (int i = 0; i < DrivePlant.MOTORS; i++) {
            double p = powers != null && i < powers.length ? powers[i] : 0;
            if (Double.isNaN(p) || Double.isInfinite(p)) p = 0;
            int port = port(i);
            plant.setPower(port, p * sideSign(port));
        }
    }

    @Override
    public void zeroPowerBrake(boolean brake) {
        plant.setBrake(brake);
    }

    @Override
    public void wheelPositions(double[] out) {
        for (int i = 0; i < out.length; i++) out[i] = i < DrivePlant.MOTORS ? wheel(i, true) : Double.NaN;
    }

    @Override
    public void wheelVelocities(double[] out) {
        for (int i = 0; i < out.length; i++) out[i] = i < DrivePlant.MOTORS ? wheel(i, false) : Double.NaN;
    }

    private double wheel(int i, boolean position) {
        int port = port(i);
        double v = position ? plant.wheelTicks(port) : plant.wheelTicksPerSec(port);
        if (port == DrivePlant.FL && faults.isOn(SimFaults.DRIVE_ENCODER_REVERSED)) v = -v;
        return v;
    }

    @Override
    public boolean pose(double[] out) {
        if (dead()) {
            out[0] = out[1] = out[2] = 0;
            return true;
        }
        plant.pose(out);
        return true;
    }

    @Override
    public boolean robotVelocity(double[] out) {
        if (dead()) {
            out[0] = out[1] = out[2] = 0;
            return true;
        }
        plant.estimatedVelocity(out);
        return true;
    }

    @Override
    public int pods(double[] posOut, double[] velOut) {
        int n = plant.podCount();
        for (int i = 0; i < n; i++) {
            double p = dead() ? 0 : plant.podTicks(i), v = dead() ? 0 : plant.podTicksPerSec(i);
            if (posOut != null && i < posOut.length) posOut[i] = p;
            if (velOut != null && i < velOut.length) velOut[i] = v;
        }
        return n;
    }

    @Override
    public boolean imuRates(double[] out) {
        double w = plant.imuRate();
        if (faults.isOn(SimFaults.DRIVE_IMU_WRONG)) {
            // the configured orientation is wrong: the turn shows on the hub's y axis, backward
            out[0] = 0;
            out[1] = -w;
            out[2] = 0;
        } else {
            out[0] = 0;
            out[1] = 0;
            out[2] = w;
        }
        return true;
    }

    @Override
    public double batteryVolts() {
        return plant.batteryVolts();
    }

    @Override
    public long nanoTime() {
        return Math.round(plant.time() * 1e9);
    }

    @Override
    public void prepareForTest() {
        prepares++;
        if (!prepared) {
            savedBrake = plant.brake();
            savedConfig = plant.config().copy();
            prepared = true;
        }
        plant.markLaneOrigin();
    }

    @Override
    public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
        String kind = plant.localizerKind();
        DrivePlant.LocalizerConfig c = plant.config();
        if (DrivePlant.PINPOINT.equals(kind)) {
            if (zeroOffsets) {
                c.forwardPodY = 0;
                c.strafePodX = 0;
            }
            if (forwardDirections) {
                c.forwardPodDir = 1;
                c.strafePodDir = 1;
            }
        } else if (DrivePlant.OTOS.equals(kind)) {
            if (zeroOffsets) {
                c.otosOffsetX = 0;
                c.otosOffsetY = 0;
                c.otosOffsetH = 0;
                c.otosLinearScalar = 1;
                c.otosAngularScalar = 1;
            }
        }
    }

    @Override
    public void restore() {
        restores++;
        for (int i = 0; i < DrivePlant.MOTORS; i++) plant.setPower(i, 0);
        if (prepared) {
            plant.setBrake(savedBrake);
            plant.config().set(savedConfig);
            prepared = false;
        }
        if (DrivePlant.PINPOINT.equals(plant.localizerKind()) && plant.truth().pinpointResetAfterStop) {
            plant.resetEstimate();
        }
        plant.pose(est); // read back (as FtcDriveIO does after its restore)
    }
}
