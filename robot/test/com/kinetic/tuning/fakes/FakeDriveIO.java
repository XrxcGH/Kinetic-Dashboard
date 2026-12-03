package com.kinetic.tuning.fakes;

import com.kinetic.tuning.DriveIO;

import java.util.ArrayList;
import java.util.List;

/**
 * An ideal drive for the drive-test unit tests: wheel surface speed = power × {@link #wheelSpeedIn}, the inverse of
 * {@code KineticMecanum}'s wheel math (mecanum) or a differential drive (tank, left half then right half), with a
 * first-order lag while powered and a slower one while coasting (FLOAT) or a fast one (BRAKE). It records every call
 * the tests check (powers sent, zero-power modes, prepare, localizer configuration, and restore) and takes faults.
 * Synthetic: no library code.
 */
public final class FakeDriveIO implements DriveIO {
    public final int n;
    public final boolean tank;
    public double wheelSpeedIn = 66.9;
    /** (track width + wheelbase) / 2 for mecanum; track width for tank. */
    public double rIn = 13.5;
    public double ticksPerIn = 40;
    public double podTicksPerIn = 2000;
    public double poweredTau = 0.05, floatTau = 0.4, brakeTau = 0.05;
    public double battery = 12.6;
    public long nanos = 5_000_000_000L;

    // state (project frame pose, robot-frame velocity)
    public final double[] pose = new double[3];
    public final double[] vel = new double[3];
    public final double[] wheelPos, wheelVel, power;
    public final double[] pods = new double[2], podVel = new double[2];

    // faults and hand input
    public boolean poseAvailable = true, deadLocalizer, nanPose, nanVelocity, velocityAvailable = true, imuAvailable = true;
    public boolean inverted;
    /** Extra left velocity per in/s of forward velocity (a drifting chassis). */
    public double driftLeft;
    /** When non-null, the robot moves at this robot-frame velocity whatever the powers (a student pushing it). */
    public double[] hand;

    // records
    public int setPowersCalls, nonFiniteSent, prepareCalls, restoreCalls;
    public final List<double[]> history = new ArrayList<double[]>();
    public final List<Boolean> brakeHistory = new ArrayList<Boolean>();
    public final List<boolean[]> configureCalls = new ArrayList<boolean[]>();
    public boolean brake;

    public FakeDriveIO(int motors) {
        this(motors, motors != 4);
    }

    public FakeDriveIO(int motors, boolean tank) {
        n = motors;
        this.tank = tank;
        wheelPos = new double[n];
        wheelVel = new double[n];
        power = new double[n];
        if (tank) rIn = 14;
    }

    /** Advances the drive by dt seconds. */
    public void step(double dt) {
        double[] target = new double[3];
        boolean powered = false;
        double sign = inverted ? -1 : 1;
        double[] s = new double[n];
        for (int i = 0; i < n; i++) {
            s[i] = sign * power[i] * wheelSpeedIn;
            if (power[i] != 0) powered = true;
        }
        if (tank) {
            int half = n / 2;
            double l = 0, r = 0;
            for (int i = 0; i < n; i++) {
                if (i < half) l += s[i] / half;
                else r += s[i] / (n - half);
            }
            target[0] = (l + r) / 2;
            target[2] = (r - l) / rIn;
        } else {
            target[0] = (s[0] + s[1] + s[2] + s[3]) / 4;
            target[1] = (-s[0] + s[1] + s[2] - s[3]) / 4;
            target[2] = (-s[0] + s[1] - s[2] + s[3]) / (4 * rIn);
        }
        target[1] += driftLeft * target[0];
        if (hand != null) {
            System.arraycopy(hand, 0, vel, 0, 3);
        } else {
            double tau = powered ? poweredTau : brake ? brakeTau : floatTau;
            double k = Math.min(1, dt / tau);
            for (int i = 0; i < 3; i++) vel[i] += (target[i] - vel[i]) * k;
        }
        double c = Math.cos(pose[2]), sn = Math.sin(pose[2]);
        pose[0] += (vel[0] * c - vel[1] * sn) * dt;
        pose[1] += (vel[0] * sn + vel[1] * c) * dt;
        pose[2] += vel[2] * dt;
        double[] w = wheels(vel[0], vel[1], vel[2]);
        for (int i = 0; i < n; i++) {
            wheelVel[i] = w[i] * ticksPerIn;
            wheelPos[i] += wheelVel[i] * dt;
        }
        podVel[0] = vel[0] * podTicksPerIn;
        podVel[1] = vel[1] * podTicksPerIn;
        pods[0] += podVel[0] * dt;
        pods[1] += podVel[1] * dt;
        nanos += (long) (dt * 1e9);
    }

    /** Wheel surface speeds for a robot-frame velocity. */
    double[] wheels(double f, double l, double w) {
        double[] out = new double[n];
        if (tank) {
            int half = n / 2;
            for (int i = 0; i < n; i++) out[i] = i < half ? f - w * rIn / 2 : f + w * rIn / 2;
        } else {
            out[0] = f - l - w * rIn;
            out[1] = f + l + w * rIn;
            out[2] = f + l - w * rIn;
            out[3] = f - l + w * rIn;
        }
        return out;
    }

    /** Moves the robot instantly (field frame), as a fault would. */
    public void teleport(double dx, double dy) {
        pose[0] += dx;
        pose[1] += dy;
    }

    public double maxAbsPower() {
        double m = 0;
        for (double p : power) m = Math.max(m, Math.abs(p));
        return m;
    }

    @Override
    public int motorCount() {
        return n;
    }

    @Override
    public void setPowers(double[] powers) {
        setPowersCalls++;
        double[] copy = new double[n];
        for (int i = 0; i < n; i++) {
            double p = powers[i];
            if (Double.isNaN(p) || Double.isInfinite(p)) {
                nonFiniteSent++;
                p = 0;
            }
            copy[i] = p;
            power[i] = p;
        }
        history.add(copy);
    }

    @Override
    public void zeroPowerBrake(boolean b) {
        brake = b;
        brakeHistory.add(b);
    }

    @Override
    public void wheelPositions(double[] out) {
        System.arraycopy(wheelPos, 0, out, 0, Math.min(out.length, n));
    }

    @Override
    public void wheelVelocities(double[] out) {
        System.arraycopy(wheelVel, 0, out, 0, Math.min(out.length, n));
    }

    @Override
    public boolean pose(double[] out) {
        if (!poseAvailable) return false;
        if (nanPose) {
            out[0] = out[1] = out[2] = Double.NaN;
            return true;
        }
        if (deadLocalizer) {
            out[0] = out[1] = out[2] = 0;
            return true;
        }
        System.arraycopy(pose, 0, out, 0, 3);
        return true;
    }

    @Override
    public boolean robotVelocity(double[] out) {
        if (!velocityAvailable) return false;
        if (nanVelocity) {
            out[0] = out[1] = out[2] = Double.NaN;
            return true;
        }
        if (deadLocalizer) {
            out[0] = out[1] = out[2] = 0;
            return true;
        }
        System.arraycopy(vel, 0, out, 0, 3);
        return true;
    }

    @Override
    public int pods(double[] posOut, double[] velOut) {
        int k = Math.min(2, Math.min(posOut.length, velOut.length));
        for (int i = 0; i < k; i++) {
            posOut[i] = pods[i];
            velOut[i] = podVel[i];
        }
        return 2;
    }

    @Override
    public boolean imuRates(double[] out) {
        if (!imuAvailable) return false;
        out[0] = 0;
        out[1] = 0;
        out[2] = vel[2];
        return true;
    }

    @Override
    public double batteryVolts() {
        return battery;
    }

    @Override
    public long nanoTime() {
        return nanos;
    }

    @Override
    public void prepareForTest() {
        prepareCalls++;
    }

    @Override
    public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
        configureCalls.add(new boolean[]{zeroOffsets, forwardDirections});
    }

    @Override
    public void restore() {
        restoreCalls++;
    }
}
