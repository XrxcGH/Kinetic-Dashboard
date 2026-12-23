package com.kinetic.tuning.fakes;

import com.kinetic.core.KineticCore;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneIO;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * A flywheel (or roller) for the flywheel mechanism-test unit tests, with the {@link TuneIO.Extras} readings, and the
 * {@link MechanismTests.Devices} that binds it: speed v in ticks/s from volts = the average power of the wheel's motors
 * × battery, against static friction kS, viscous kV, and inertia kA, in 1 ms substeps; BRAKE at zero power adds a strong
 * damping, FLOAT only a light drag. A game piece fed through the feeder (a rising feeder-motor power or the servo's
 * feed position) leaves {@link #ballDelayS} later and takes {@link #ballLoss} of the speed (none while
 * {@link #jam}med); it also adds one to {@link #counterTopic} when set. Current = |volts − kV × v| / {@link #ohms};
 * the current alert flags above the alert set. Records what the tests check. Synthetic: no library code.
 */
public final class FakeFlywheelIO implements TuneIO, TuneIO.Extras, MechanismTests.Devices {
    // plant (volts, ticks, seconds)
    public double v, x;
    public double kS = 0.3, kV = 0.004, kA = 0.0008;
    public double brakeDamping = 0.02, floatDrag = 0.0002;
    public double battery = 12.6;
    public long now = 2_000_000_000L;
    /** A game piece takes this fraction of the speed, this long after the feed. */
    public double ballLoss = 0.2, ballDelayS = 0.05;
    public boolean jam, stuck;
    public double ohms = 0.4;
    /** A Kinetic topic counted up per piece (the team's shot counter), or null. */
    public String counterTopic;
    public int shots;

    // devices
    public MechanismTests.Channels channels;
    public int wheelMotors, feederCh = -1;
    public String feederServoName;
    public boolean hasFeederServo = true;
    public boolean[] floatBefore = new boolean[0];
    public double[] alertBefore = new double[0];

    // what the tests check
    public double[] power = new double[0];
    public boolean[] floatNow = new boolean[0], prepared = new boolean[0];
    public double[] alertNow = new double[0];
    private boolean[] recordedFloat = new boolean[0];
    public final List<String> floatLog = new ArrayList<String>();
    public final List<Double> servoLog = new ArrayList<Double>();
    public int restoreCalls, binds, alertReads, currentReads;
    public double maxWheelPower, maxFeederPower;
    public boolean sawNonFinite;
    private double lastFeed;
    private double servoPos = Double.NaN;
    private final List<Double> pending = new ArrayList<Double>();
    private double time;

    /** A wheel with {@code motors} motors (m0, m1, ...): sizes the per-channel arrays before bind. */
    public FakeFlywheelIO(int motors) {
        floatBefore = new boolean[motors];
        alertBefore = new double[motors];
        Arrays.fill(alertBefore, 5.0);
    }

    // ------------------------------------------------------------------------------------------------ Devices

    @Override
    public TuneIO bind(MechanismTests.Channels c) throws Exception {
        binds++;
        channels = c;
        int n = c.motorCount();
        feederCh = c.feederChannel();
        wheelMotors = feederCh >= 0 ? feederCh : n;
        feederServoName = c.feederServo();
        if (feederServoName != null && !hasFeederServo) {
            throw new IllegalArgumentException("No servo named " + feederServoName + " in the configuration.");
        }
        power = new double[n];
        prepared = new boolean[n];
        recordedFloat = new boolean[n];
        floatNow = new boolean[n];
        for (int i = 0; i < n && i < floatBefore.length; i++) floatNow[i] = floatBefore[i];
        alertNow = new double[n];
        for (int i = 0; i < n; i++) alertNow[i] = i < alertBefore.length ? alertBefore[i] : 5.0;
        return this;
    }

    @Override
    public long nanoTime() {
        return now;
    }

    @Override
    public double batteryVolts() {
        return battery;
    }

    // ------------------------------------------------------------------------------------------------ TuneIO

    @Override
    public void setPower(int ch, double p) {
        if (ch < 0 || ch >= power.length) return;
        if (Double.isNaN(p) || Double.isInfinite(p)) {
            sawNonFinite = true;
            p = 0;
        }
        power[ch] = p;
        if (ch == feederCh) maxFeederPower = Math.max(maxFeederPower, Math.abs(p));
        else maxWheelPower = Math.max(maxWheelPower, Math.abs(p));
    }

    @Override
    public double position(int ch) {
        return ch == 0 ? x : ch < power.length ? 0 : Double.NaN;
    }

    @Override
    public double velocity(int ch) {
        return ch == 0 ? v : ch < power.length ? 0 : Double.NaN;
    }

    @Override
    public boolean digital(int ch) {
        return false;
    }

    @Override
    public void prepareForTest(int ch) {
        if (ch < 0 || ch >= prepared.length || prepared[ch]) return;
        prepared[ch] = true;
        recordedFloat[ch] = floatNow[ch];
        floatNow[ch] = false;
    }

    @Override
    public void setFloat(int ch, boolean on) {
        if (ch < 0 || ch >= prepared.length || !prepared[ch]) return;
        floatNow[ch] = on;
        floatLog.add(ch + (on ? ":FLOAT" : ":BRAKE"));
    }

    @Override
    public String previousRunMode(int ch) {
        return ch >= 0 && ch < prepared.length && prepared[ch] ? "RUN_WITHOUT_ENCODER" : null;
    }

    @Override
    public void restore() {
        restoreCalls++;
        for (int i = 0; i < power.length; i++) {
            power[i] = 0;
            if (!prepared[i]) continue;
            floatNow[i] = recordedFloat[i];
            alertNow[i] = i < alertBefore.length ? alertBefore[i] : 5.0;
            prepared[i] = false;
        }
    }

    // ------------------------------------------------------------------------------------------------ Extras

    @Override
    public String zeroPowerBehavior(int ch) {
        return ch >= 0 && ch < floatNow.length ? (floatNow[ch] ? "FLOAT" : "BRAKE") : null;
    }

    @Override
    public String previousZeroPowerBehavior(int ch) {
        return ch >= 0 && ch < prepared.length && prepared[ch] ? (recordedFloat[ch] ? "FLOAT" : "BRAKE") : null;
    }

    @Override
    public double current(int ch) {
        currentReads++;
        if (ch < 0 || ch >= power.length) return Double.NaN;
        return Math.abs(power[ch] * battery - (ch < wheelMotors ? kV * v : 0)) / ohms;
    }

    @Override
    public void currentAlert(int ch, double amps) {
        if (ch < 0 || ch >= prepared.length || !prepared[ch] || !(amps > 0)) return;
        alertNow[ch] = amps;
    }

    @Override
    public boolean currentAlert(int ch) {
        alertReads++;
        return ch >= 0 && ch < alertNow.length && current(ch) > alertNow[ch];
    }

    @Override
    public boolean feederServo(double position) {
        if (feederServoName == null) return false;
        servoLog.add(position);
        if (position > 0.5 && !(servoPos > 0.5)) feed();
        servoPos = position;
        return true;
    }

    // ------------------------------------------------------------------------------------------------ physics

    /** A game piece enters now (by hand, or from the feeder). */
    public void feed() {
        if (!jam) pending.add(time + ballDelayS);
    }

    /** The volts the wheel's motors apply now (average of power × battery). */
    public double volts() {
        if (wheelMotors == 0) return 0;
        double s = 0;
        for (int i = 0; i < wheelMotors; i++) s += power[i];
        return s * battery / wheelMotors;
    }

    /** Advances {@code dt} seconds in 1 ms substeps and the clock with it. */
    public void step(double dt) {
        double fp = feederCh >= 0 ? power[feederCh] : 0;
        if (fp != 0 && lastFeed == 0) feed();
        lastFeed = fp;
        boolean allZero = true, brake = false;
        for (int i = 0; i < wheelMotors; i++) {
            if (power[i] != 0) allZero = false;
            if (!floatNow[i]) brake = true;
        }
        double vin = volts();
        int steps = Math.max(1, (int) Math.round(dt / 0.001));
        double h = dt / steps;
        for (int k = 0; k < steps; k++) {
            time += h;
            for (int i = pending.size() - 1; i >= 0; i--) {
                if (time >= pending.get(i)) {
                    pending.remove(i);
                    v *= 1 - ballLoss;
                    shots++;
                    if (counterTopic != null) KineticCore.get().topics().putDouble(counterTopic, shots);
                }
            }
            if (stuck) {
                v = 0;
                continue;
            }
            double drag = allZero ? (brake ? brakeDamping : floatDrag) * v : 0;
            double net = vin - kV * v - drag;
            if (v == 0) {
                if (Math.abs(net) <= kS) continue;
                v = (net - kS * Math.signum(net)) / kA * h;
            } else {
                double nv = v + (net - kS * Math.signum(v)) / kA * h;
                v = nv * v < 0 ? 0 : nv;
            }
            x += v * h;
        }
        now += Math.round(dt * 1e9);
    }
}
