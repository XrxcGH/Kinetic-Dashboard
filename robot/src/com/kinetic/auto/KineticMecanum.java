// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.HashMap;
import java.util.Map;

/**
 * Mecanum (and X-drive) wheel math for teams without a drive library: turns field-relative or
 * robot-relative speeds into four motor powers in the order front left, front right, back left, back right.
 * <pre>
 *   f = vx·cos h + vy·sin h;  l = (−vx·sin h + vy·cos h)·strafe;  r = (trackWidth + wheelbase) / 2
 *   FL = f − l − w·r;  FR = f + l + w·r;  BL = f + l − w·r;  BR = f − l + w·r          (in/s at each wheel)
 *   power = kV > 0 ? kV·s + kA·a + kStatic·sign(s) : s / maxWheelSpeed;  all scaled down together when one exceeds 1
 *   volts mode: the same sum is in volts, and power = volts / battery volts
 * </pre>
 * Positive power must drive each wheel forward (set motor directions so that power 1 on all four drives forward).
 *
 * <p>Feedforward units: power (the default, {@link #feedforward}) or volts ({@link #feedforwardVolts}, battery
 * compensated: pass a filtered reading to {@link #batteryVolts}; without one the hub's "Robot/Battery" reading is used,
 * then the nominal 12 V). {@link #liveFeedforward} reads kV, kA, and kStatic from dashboard numbers on every update.
 */
public final class KineticMecanum {
    /** Battery volts used in volts mode when no reading is available. */
    public static final double NOMINAL_VOLTS = 12.0;
    /** The live feedforward numbers {@link #fromProject} binds: "Auto/Controller/Feedforward/kV" (kA, kStatic). */
    public static final String FEEDFORWARD_PREFIX = KineticHolonomicController.PREFIX + "Feedforward/";
    /** Battery readings outside this range are ignored (no battery, a bad sensor). */
    static final double MIN_BATTERY_VOLTS = 6.0;
    static final double MAX_BATTERY_VOLTS = 20.0;

    private final double maxWheelSpeedIn;
    private final double trackWidthIn;
    private final double wheelbaseIn;
    private double kV;
    private double kA;
    private double kStatic;
    private boolean volts;
    private double batteryVolts = Double.NaN;
    private String livePrefix;
    private double strafe = 1.0;

    public KineticMecanum(double maxWheelSpeedIn, double trackWidthIn, double wheelbaseIn) {
        this.maxWheelSpeedIn = maxWheelSpeedIn > 0 ? maxWheelSpeedIn : 1;
        this.trackWidthIn = trackWidthIn;
        this.wheelbaseIn = wheelbaseIn;
    }

    /**
     * From the project's robot block (max wheel speed, track width, wheelbase, strafe multiplier) and controller
     * feedforward in its units (controller.feedforward.units). While live tuning is on, kV, kA, and kStatic are also
     * live under {@link #FEEDFORWARD_PREFIX} (defaults from the project; competition mode keeps the project values).
     */
    public static KineticMecanum fromProject(KineticProject p) {
        KineticProject q = p == null ? KineticProject.defaults() : p;
        KineticRobotConfig r = q.robot;
        KineticProject.Gains g = q.controller;
        KineticMecanum m = new KineticMecanum(r.maxWheelSpeedIn, r.trackWidthIn, r.wheelbaseIn)
                .strafeMultiplier(r.strafeMultiplierOrDefault());
        if (g.isVolts()) m.feedforwardVolts(g.kV, g.kA, g.kStatic);
        else m.feedforward(g.kV, g.kA, g.kStatic);
        if (liveTuningOn()) m.liveFeedforward(FEEDFORWARD_PREFIX);
        return m;
    }

    private static boolean liveTuningOn() {
        try {
            return Kinetic.isLiveTuning();
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * Feedforward in power units: kV per in/s, kA per in/s², and kStatic (the power that just overcomes friction).
     * kV = 0 (the default) uses speed / maxWheelSpeed instead.
     */
    public KineticMecanum feedforward(double kV, double kA, double kStatic) {
        this.kV = finite(kV);
        this.kA = finite(kA);
        this.kStatic = finite(kStatic);
        this.volts = false;
        return this;
    }

    /**
     * Feedforward in volts (battery compensated): kV volts per in/s, kA volts per in/s², and kS the static volts;
     * power = volts / battery volts. kV = 0 uses speed / maxWheelSpeed instead.
     */
    public KineticMecanum feedforwardVolts(double kVVoltsPerIn, double kAVoltsPerIn2, double kSVolts) {
        feedforward(kVVoltsPerIn, kAVoltsPerIn2, kSVolts);
        this.volts = true;
        KineticCore.get().needBattery();
        return this;
    }

    /**
     * The battery voltage for volts mode; pass a filtered reading (a sudden dip should not jerk the robot). Ignored in
     * power mode. NaN, or a value outside 6 to 20 V, clears it (the hub's reading, then 12 V, is used).
     */
    public KineticMecanum batteryVolts(double filteredVolts) {
        this.batteryVolts = validVolts(filteredVolts) ? filteredVolts : Double.NaN;
        return this;
    }

    /**
     * Reads {@code <prefix>kV}, {@code kA}, and {@code kStatic} through {@link Kinetic#number(String, double)} on every
     * update, with the values set in code as defaults (in this drive's units). In competition mode the code's values are
     * used. When the code's value changes (a new project) and nobody tuned the number, the number follows it. Null
     * turns it off.
     */
    public KineticMecanum liveFeedforward(String prefix) {
        this.livePrefix = prefix;
        if (prefix != null) {
            // define the three numbers now so they show in the app before the first update
            live("kV", kV);
            live("kA", kA);
            live("kStatic", kStatic);
        }
        return this;
    }

    /** True in volts mode ({@link #feedforwardVolts}). */
    public boolean isVolts() {
        return volts;
    }

    /** The default each live number was last read with (to follow project changes nobody tuned over). */
    private static final Map<String, Double> LAST_DEFAULTS = new HashMap<String, Double>();

    private double live(String name, double def) {
        String full = livePrefix + name;
        double v = Kinetic.number(full, def);
        synchronized (LAST_DEFAULTS) {
            Double last = LAST_DEFAULTS.get(full);
            if (last != null && last.doubleValue() != def && v == last.doubleValue()) {
                try {
                    TopicStore store = KineticCore.get().topics();
                    Topic t = store.get(full);
                    if (t != null) store.setValue(t, Double.valueOf(def), KineticCore.now());
                } catch (Throwable ignored) {
                    // the value below still follows the code
                }
                v = def;
            }
            LAST_DEFAULTS.put(full, def);
        }
        return Double.isNaN(v) || Double.isInfinite(v) ? def : v;
    }

    private static boolean validVolts(double v) {
        return !Double.isNaN(v) && v >= MIN_BATTERY_VOLTS && v <= MAX_BATTERY_VOLTS;
    }

    /** The battery voltage that volts mode divides by: {@link #batteryVolts}, else "Robot/Battery", else 12 V. */
    double effectiveBatteryVolts() {
        if (!Double.isNaN(batteryVolts)) return batteryVolts;
        try {
            Topic t = KineticCore.get().topics().get("Robot/Battery");
            Object v = t == null ? null : t.value();
            if (v instanceof Number && validVolts(((Number) v).doubleValue())) return ((Number) v).doubleValue();
        } catch (Throwable ignored) {
            // nominal below
        }
        return NOMINAL_VOLTS;
    }

    /** Scales sideways speed (mecanum strafes slower than it drives; 1.1 to 1.3 is common). Default 1.0. */
    public KineticMecanum strafeMultiplier(double m) {
        this.strafe = m > 0 ? m : 1.0;
        return this;
    }

    private static double finite(double v) {
        return Double.isNaN(v) || Double.isInfinite(v) ? 0 : v;
    }

    /** Field-relative speeds (in/s, in/s, rad/s) at robot heading headingRad -> {fl, fr, bl, br} powers. */
    public double[] fieldRelative(double vx, double vy, double omegaRadPerS, double headingRad) {
        return fieldRelative(vx, vy, omegaRadPerS, headingRad, 0, 0, 0);
    }

    /** Same with field-relative acceleration (in/s², in/s², rad/s²) for the kA term. */
    public double[] fieldRelative(double vx, double vy, double omegaRadPerS, double headingRad, double ax, double ay,
            double alphaRadPerS2) {
        double c = Math.cos(headingRad);
        double s = Math.sin(headingRad);
        return robotRelative(vx * c + vy * s, -vx * s + vy * c, omegaRadPerS, ax * c + ay * s, -ax * s + ay * c,
                alphaRadPerS2);
    }

    /** Robot-relative speeds (forward in/s, left in/s, rad/s) -> {fl, fr, bl, br} powers. */
    public double[] robotRelative(double forwardIn, double leftIn, double omegaRadPerS) {
        return robotRelative(forwardIn, leftIn, omegaRadPerS, 0, 0, 0);
    }

    /** Robot-relative speeds and accelerations -> {fl, fr, bl, br} powers. */
    public double[] robotRelative(double forwardIn, double leftIn, double omegaRadPerS, double forwardAcc,
            double leftAcc, double alpha) {
        double[] v = wheelSpeeds(forwardIn, leftIn, omegaRadPerS);
        double[] a = wheelSpeeds(forwardAcc, leftAcc, alpha);
        double[] p = new double[4];
        double max = 1;
        double fV = kV;
        double fA = kA;
        double fS = kStatic;
        if (livePrefix != null) {
            fV = live("kV", kV);
            fA = live("kA", kA);
            fS = live("kStatic", kStatic);
        }
        double scale = volts && fV > 0 ? 1.0 / effectiveBatteryVolts() : 1.0;
        for (int i = 0; i < 4; i++) {
            double w = v[i];
            double pw;
            if (fV > 0) {
                pw = (fV * w + fA * finite(a[i]) + (Math.abs(w) > 1e-6 ? fS * Math.signum(w) : 0)) * scale;
            } else {
                pw = w / maxWheelSpeedIn;
            }
            if (Double.isNaN(pw) || Double.isInfinite(pw)) pw = 0;
            p[i] = pw;
            max = Math.max(max, Math.abs(pw));
        }
        if (max > 1) {
            for (int i = 0; i < 4; i++) p[i] /= max;
        }
        return p;
    }

    /** Wheel surface speeds {fl, fr, bl, br} (in/s) for robot-relative forward, left, and turn speeds. */
    public double[] wheelSpeeds(double forwardIn, double leftIn, double omegaRadPerS) {
        double f = forwardIn;
        double l = leftIn * strafe;
        double wr = omegaRadPerS * (trackWidthIn + wheelbaseIn) / 2;
        return new double[]{f - l - wr, f + l + wr, f + l - wr, f - l + wr};
    }
}
