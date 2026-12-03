package com.kinetic.tuning.fakes;

import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneIO;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * A one-axis mechanism for the mechanism-test unit tests, and the {@link MechanismTests.Devices} that binds it: position
 * x in "up ticks" between hard stops at 0 and {@link #top}, driven by volts = the average over motors of power × battery
 * × each motor's effect (+1, or -1 when it is wired or mounted backwards), against gravity (constant, cosine for an arm,
 * plus an optional spring), static friction kS, viscous kV, and inertia kA, in 1 ms substeps. BRAKE at zero power adds a
 * strong damping. Each channel's encoder reads {@code zero + sign × x} (NaN without an encoder). It records every call
 * the tests check (powers, zero-power choices, prepare, run modes, and restore) and takes faults. Synthetic: no library
 * code.
 */
public final class FakeTuneIO implements TuneIO, MechanismTests.Devices {
    // plant (volts, ticks, seconds)
    public double x, v;
    public double top = 3000;
    public double kG = 1.2, kS = 0.25, kV = 0.004, kA = 0.0005;
    /** Extra gravity volts per tick above mid-travel (a spring or surgical tubing). */
    public double springPerTick;
    /** Cosine gravity (an arm): kG × cos((x − horizontal) / ticksPerRad). */
    public boolean cosine;
    public double horizontal = 1500, ticksPerRad = 1000;
    /** Damping in volts per tick/s while every power is zero and a motor brakes. */
    public double brakeDamping = 0.05;
    public double battery = 12.6;
    public long now = 2_000_000_000L;

    // devices and faults
    public String[] names = new String[0];
    public boolean[] reversed = new boolean[0];
    public int encoder;
    public String limitSwitch;
    /** Per channel: +1 normal, -1 wired or mounted backwards. Set before bind (length = motor count) or after. */
    public double[] effect = new double[0];
    /** Per channel: false = no encoder cable (NaN). */
    public boolean[] hasEncoder = new boolean[0];
    /** Per channel: the encoder's sign relative to up, and a scale (a slipping belt reads less). */
    public double[] encoderSign = new double[0], encoderScale = new double[0];
    public double zeroRaw = 100;
    /** The switch reads pressed within this many ticks of the bottom (or of the top when {@link #switchAtTop}). */
    public double switchTicks = 5;
    public boolean switchAtTop;
    public boolean stuck, encoderDead;
    /** A hub-like encoder: whole counts (floor) and a velocity rounded to this step (ticks/s; 0 = exact). */
    public boolean wholeTicks;
    public double velocityQuantum;
    /** The mode each motor was in before the test (the team's code). */
    public String[] modeBefore = new String[0];
    public boolean[] floatBefore = new boolean[0];
    public int binds;
    public MechanismTests.Channels channels;

    // what the tests check
    public double[] power = new double[0];
    public String[] mode = new String[0];
    public boolean[] floatNow = new boolean[0];
    public boolean[] prepared = new boolean[0];
    private String[] recordedMode = new String[0];
    private boolean[] recordedFloat = new boolean[0];
    public final List<String> floatLog = new ArrayList<String>();
    public final List<double[]> powerLog = new ArrayList<double[]>();
    public int prepareCalls, restoreCalls;
    public double maxAbsPower, maxX = Double.NEGATIVE_INFINITY, minX = Double.POSITIVE_INFINITY;
    /** True when any NaN or infinite power reached this IO. */
    public boolean sawNonFinite;

    public FakeTuneIO() {
    }

    /** A plant with {@code motors} channels named m0, m1, ...; sizes every per-channel array. */
    public FakeTuneIO(int motors) {
        size(motors);
    }

    public void size(int n) {
        effect = fill(new double[n], 1);
        hasEncoder = new boolean[n];
        Arrays.fill(hasEncoder, true);
        encoderSign = fill(new double[n], 1);
        encoderScale = fill(new double[n], 1);
        modeBefore = new String[n];
        Arrays.fill(modeBefore, "RUN_WITHOUT_ENCODER");
        floatBefore = new boolean[n];
        power = new double[n];
        mode = modeBefore.clone();
        floatNow = new boolean[n];
        prepared = new boolean[n];
        recordedMode = new String[n];
        recordedFloat = new boolean[n];
    }

    private static double[] fill(double[] a, double v) {
        Arrays.fill(a, v);
        return a;
    }

    // ------------------------------------------------------------------------------------------------ Devices

    @Override
    public TuneIO bind(MechanismTests.Channels c) throws Exception {
        binds++;
        channels = c;
        int n = c.motorCount();
        if (effect.length != n) size(n);
        names = new String[n];
        reversed = new boolean[n];
        for (int i = 0; i < n; i++) {
            names[i] = c.motor(i);
            reversed[i] = c.reversed(i);
            if ("missing".equals(names[i])) throw new IllegalArgumentException("No motor named missing in the configuration.");
        }
        encoder = c.encoderChannel();
        limitSwitch = c.limitSwitch();
        mode = modeBefore.clone();
        floatNow = floatBefore.clone();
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
        maxAbsPower = Math.max(maxAbsPower, Math.abs(p));
    }

    @Override
    public double position(int ch) {
        if (ch < 0 || ch >= hasEncoder.length || !hasEncoder[ch]) return Double.NaN;
        if (encoderDead) return zeroRaw;
        double p = zeroRaw + encoderSign[ch] * encoderScale[ch] * x;
        return wholeTicks ? Math.floor(p) : p;
    }

    @Override
    public double velocity(int ch) {
        if (ch < 0 || ch >= hasEncoder.length || !hasEncoder[ch]) return Double.NaN;
        if (encoderDead) return 0;
        double s = encoderSign[ch] * encoderScale[ch] * v;
        return velocityQuantum > 0 ? Math.round(s / velocityQuantum) * velocityQuantum : s;
    }

    @Override
    public boolean digital(int ch) {
        if (ch != 0 || limitSwitch == null) return false;
        return switchAtTop ? x >= top - switchTicks : x <= switchTicks;
    }

    @Override
    public void prepareForTest(int ch) {
        prepareCalls++;
        if (prepared[ch]) return;
        prepared[ch] = true;
        recordedMode[ch] = mode[ch];
        recordedFloat[ch] = floatNow[ch];
        mode[ch] = "RUN_WITHOUT_ENCODER";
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
        return ch >= 0 && ch < prepared.length && prepared[ch] ? recordedMode[ch] : null;
    }

    @Override
    public void restore() {
        restoreCalls++;
        for (int i = 0; i < power.length; i++) {
            power[i] = 0;
            if (!prepared[i]) continue;
            mode[i] = recordedMode[i];
            floatNow[i] = recordedFloat[i];
            prepared[i] = false;
        }
    }

    // ------------------------------------------------------------------------------------------------ physics

    /** The volts the motors apply now (average of power × battery × effect × direction). */
    public double volts() {
        int n = power.length;
        if (n == 0) return 0;
        double s = 0;
        for (int i = 0; i < n; i++) s += power[i] * effect[i];
        return s * battery / n;
    }

    public double gravity(double at) {
        double g = cosine ? kG * Math.cos((at - horizontal) / ticksPerRad) : kG;
        return g + springPerTick * (at - top / 2);
    }

    /** Advances {@code dt} seconds in 1 ms substeps and the clock with it. */
    public void step(double dt) {
        powerLog.add(power.clone());
        int steps = Math.max(1, (int) Math.round(dt / 0.001));
        double h = dt / steps;
        boolean allZero = true, brake = false;
        for (int i = 0; i < power.length; i++) {
            if (power[i] != 0) allZero = false;
            if (!floatNow[i]) brake = true;
        }
        double vin = volts();
        for (int k = 0; k < steps; k++) {
            if (stuck) {
                v = 0;
                continue;
            }
            double net = vin - gravity(x) - kV * v - (allZero && brake ? brakeDamping * v : 0);
            if (v == 0) {
                if (Math.abs(net) <= kS) continue;
                double a = (net - kS * Math.signum(net)) / kA;
                v = a * h;
            } else {
                double a = (net - kS * Math.signum(v)) / kA;
                double nv = v + a * h;
                v = nv * v < 0 ? 0 : nv;
            }
            x += v * h;
            if (x <= 0) {
                x = 0;
                if (v < 0) v = 0;
            }
            if (x >= top) {
                x = top;
                if (v > 0) v = 0;
            }
        }
        maxX = Math.max(maxX, x);
        minX = Math.min(minX, x);
        now += Math.round(dt * 1e9);
    }
}
