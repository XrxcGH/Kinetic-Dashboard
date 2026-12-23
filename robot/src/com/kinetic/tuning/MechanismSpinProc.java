// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.core.Json;

import java.util.Arrays;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.SPIN_DOWN_FRAC;
import static com.kinetic.tuning.MechanismTests.SPIN_DOWN_S;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismTests.STEADY_FRAC;
import static com.kinetic.tuning.MechanismTests.STEADY_MIN_S;
import static com.kinetic.tuning.MechanismTests.STEADY_WINDOW_S;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * Shared machinery of the flywheel and roller tests: FLOAT from the start (a spinning wheel
 * coasts instead of braking, and COAST and bang-bang need FLOAT), the steady-speed detector, the closed loop
 * with the live session gains (EXERCISE, BURST), and the spin-down at zero power after the test. Speeds inside are
 * up ticks/s ({@link #vel}); params give them in units per second.
 */
abstract class MechanismSpinProc extends MechanismProc {
    /** The steady detector keeps a speed every {@link MechanismTests#STEADY_WINDOW_S} / 3 s. */
    static final int STEADY_SLOTS = 4;
    private final double[] ring = new double[STEADY_SLOTS];
    private int ringN, ringAt;
    private double ringT = Double.NaN;
    double dir = 1, peak;
    KineticMechanismControl control;
    KineticGains gains;
    private double spinDownFrom;

    MechanismSpinProc(MechanismTests o, String kind) {
        super(o, kind);
    }

    /**
     * The test's name as the app's card shows it, for messages (the kind stays the protocol id): Burst, Max speed,
     * Exercise, or Spin-down.
     */
    String shown() {
        if ("BURST".equals(kind)) return "Burst";
        if ("MAX_SPEED".equals(kind)) return "Max speed";
        if ("EXERCISE".equals(kind)) return "Exercise";
        if ("COAST".equals(kind)) return "Spin-down";
        return kind;
    }

    /** True for a flywheel-only test (EXERCISE, BURST); false for flywheels and rollers. */
    boolean flywheelOnly() {
        return false;
    }

    @Override
    void checkType() {
        boolean ok = flywheelOnly() ? "flywheel".equals(cfg.type) : cfg.spins();
        if (!ok) {
            throw new IllegalArgumentException(shown() + " runs on a flywheel" + (flywheelOnly() ? "" : " or a roller")
                    + "; this mechanism is a " + cfg.type + ".");
        }
    }

    @Override
    boolean needsSoftLimits() {
        return false;
    }

    @Override
    boolean floatAtStart() {
        return true;
    }

    /** MAX SPEED and BURST: the mentor's power setting and "on blocks or into a net" confirmed. */
    void requireMentorAndBlocks() {
        if (!cfg.capGiven) {
            throw new IllegalArgumentException(shown() + " needs the mentor power setting (limits.powerCap): a mentor "
                    + "raises the power cap for this test.");
        }
        if (!cfg.onBlocks) {
            throw new IllegalArgumentException(shown() + " spins the " + cfg.type + " fast: put the robot on blocks or "
                    + "aim the " + cfg.type + " into a net, then confirm it (params.onBlocks).");
        }
    }

    /** {@code params.direction}: -1 spins backward, anything else forward. */
    void parseDirection() {
        dir = num(params, "direction", 1) < 0 ? -1 : 1;
    }

    /** EXERCISE and BURST hold speeds with the session gains: they need ticksPerUnit and kV or kP. */
    void requireGains() {
        if (!finite(cfg.tpu)) {
            throw new IllegalArgumentException(shown() + " needs ticksPerUnit to turn " + cfg.units
                    + " into encoder ticks.");
        }
        gains = owner.sessionGains(cfg.name);
        synchronized (gains) {
            if (cfg.hasGains) {
                MechanismConfig c = cfg;
                gains.set(c.gains.kP(), c.gains.kI(), c.gains.kD(), c.gains.kS(), c.gains.kV(), c.gains.kA(),
                        c.gains.kG());
            }
            gains.gravity(KineticGains.Gravity.NONE);
            if (!(gains.kV() > 0) && !(gains.kP() > 0)) {
                throw new IllegalArgumentException(shown() + " holds a speed with your gains, and kV and kP are both "
                        + "0: find kV first (Measure automatically, or its quick steps), then apply it.");
            }
        }
    }

    /** The closed loop over the session gains (after {@link #requireGains}). */
    void buildControl() {
        control = new KineticMechanismControl(cfg.name, cfg.controlType).units(cfg.units).ticksPerUnit(cfg.tpu)
                .maxPower(cap).useGains(gains);
    }

    /** One closed-loop step toward {@code unitsPerS}; returns the power. */
    double hold(double unitsPerS) {
        control.velocity(unitsPerS);
        synchronized (gains) {
            return control.update(pos, vel, batt(), dt);
        }
    }

    /** The reference in raw ticks/s for aux2. */
    double rawRef(double unitsPerS) {
        return unitsPerS * cfg.tpu * sign;
    }

    void resetSteady() {
        ringN = 0;
        ringAt = 0;
        ringT = Double.NaN;
    }

    /**
     * True once the speed is steady: after {@link MechanismTests#STEADY_MIN_S} in this phase, it changed by less than
     * {@link MechanismTests#STEADY_FRAC} over {@link MechanismTests#STEADY_WINDOW_S} and is above the stall speed. Call
     * once per loop.
     */
    boolean steady() {
        double every = STEADY_WINDOW_S / (STEADY_SLOTS - 1);
        if (!finite(ringT) || t - ringT >= every - 1e-9) {
            ring[ringAt] = dir * vel;
            ringAt = (ringAt + 1) % STEADY_SLOTS;
            if (ringN < STEADY_SLOTS) ringN++;
            ringT = t;
        }
        if (ringN < STEADY_SLOTS || inPhase() < STEADY_MIN_S) return false;
        double newest = ring[(ringAt + STEADY_SLOTS - 1) % STEADY_SLOTS], oldest = ring[ringAt];
        return newest > STALL_TPS && Math.abs(newest - oldest) <= STEADY_FRAC * newest;
    }

    /** Starts the spin-down: zero power (from this loop on) in FLOAT. */
    void beginSpinDown(int ph) {
        Arrays.fill(cmd, 0);
        enter(ph);
        spinDownFrom = Math.max(peak, Math.abs(vel));
        floatAll(true);
    }

    /**
     * The spin-down: DONE below {@link MechanismTests#SPIN_DOWN_FRAC} of the top speed, or after
     * {@link MechanismTests#SPIN_DOWN_S}.
     */
    int spinDownTick() {
        aux2 = 0;
        if (Math.abs(vel) <= Math.max(STALL_TPS, SPIN_DOWN_FRAC * spinDownFrom) || inPhase() >= SPIN_DOWN_S) {
            return DONE;
        }
        return RUNNING;
    }

    /** {@code tps} (up ticks/s) in units per second, or NaN without ticksPerUnit. */
    double units(double tps) {
        return finite(cfg.tpu) ? tps / cfg.tpu : Double.NaN;
    }

    void putGains(Map<String, Object> r) {
        if (gains == null) return;
        synchronized (gains) {
            r.put("gains", Json.obj("kP", gains.kP(), "kI", gains.kI(), "kD", gains.kD(), "kS", gains.kS(),
                    "kV", gains.kV(), "kA", gains.kA()));
        }
    }

    /** The zero-power behavior motor 0 reads now (after the restore at the end: the team's), or null. */
    String zeroPowerNow() {
        try {
            return ext == null || n == 0 ? null : ext.zeroPowerBehavior(0);
        } catch (Throwable e) {
            return null;
        }
    }
}
