// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.MAX_SPEED_DEFAULT_S;
import static com.kinetic.tuning.MechanismTests.MAX_SPEED_MAX_S;
import static com.kinetic.tuning.MechanismTests.SPIN_DOWN_S;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * MAX SPEED (flywheel and roller, on blocks or into a net): {@code power} (default the power cap, which the
 * mentor setting raises; {@code limits.powerCap} is required, as is {@code onBlocks}) in RUN_WITHOUT_ENCODER and FLOAT
 * until the speed is steady or {@code durationS} (default 3 s, at most 5 s) passes, then a spin-down at zero power.
 * Records the peak and steady speeds (ticks/s) and the battery volts, for the advisory hub-PIDF helper and the kV
 * check. {@code direction} -1 spins backward. aux2 = the commanded volts.
 */
final class MechanismMaxSpeed extends MechanismSpinProc {
    static final int SPIN = 1, SPIN_DOWN = 2;
    double spinPower, durationS, steadyTps = Double.NaN, steadyAt = Double.NaN, volts = Double.NaN;
    boolean reachedSteady;

    MechanismMaxSpeed(MechanismTests o) {
        super(o, "MAX_SPEED");
    }

    @Override
    boolean exemptFromDefaultCap() {
        return true;
    }

    @Override
    boolean gatedTrials() {
        return true; // the full-power test
    }

    @Override
    void parse() {
        requireMentorAndBlocks();
        parseDirection();
        durationS = num(params, "durationS", MAX_SPEED_DEFAULT_S);
        if (!(durationS >= 0.5) || durationS > MAX_SPEED_MAX_S) {
            throw new IllegalArgumentException("durationS must be 0.5 to " + fmt(MAX_SPEED_MAX_S, 0) + ".");
        }
        spinPower = num(params, "power", cap);
        if (!(spinPower > 0) || spinPower > cap + 1e-9) {
            boolean teamCap = TuneLimits.teamMaxSet() && cap >= TuneLimits.teamMax() - 1e-9;
            throw new IllegalArgumentException("power must be above 0 and at most the power cap (" + fmt(cap, 2)
                    + (teamCap ? ", this robot's output cap from Kinetic.tuning.maxPower" : "") + ").");
        }
    }

    @Override
    double defaultTimeoutS() {
        return durationS + SPIN_DOWN_S + 1;
    }

    @Override
    void begin() {
        enter(SPIN);
        resetSteady();
        gateTrial(shown(), spinPower);
    }

    @Override
    int tick() {
        if (phase == SPIN) {
            peak = Math.max(peak, dir * vel);
            all(dir * spinPower);
            aux2 = dir * spinPower * batt();
            motion = true;
            if (steady()) {
                reachedSteady = true;
                steadyTps = dir * vel;
                steadyAt = inPhase();
                volts = vbatt;
                beginSpinDown(SPIN_DOWN);
            } else if (inPhase() >= durationS) {
                volts = vbatt;
                beginSpinDown(SPIN_DOWN);
            }
            return RUNNING;
        }
        return spinDownTick();
    }

    @Override
    int onTimeout() {
        return phase == SPIN_DOWN ? DONE : super.onTimeout();
    }

    @Override
    String phaseName() {
        return phase == SPIN ? "spinning at power " + fmt(spinPower, 2) : "coasting down";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        m.put("peakTps", peak);
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("power", spinPower);
        r.put("direction", dir);
        r.put("peakTps", peak);
        r.put("steadyTps", d(steadyTps));
        r.put("reachedSteady", reachedSteady);
        r.put("timeToSteadyS", d(steadyAt));
        r.put("batteryVolts", d(volts));
        r.put("peakUnitsPerS", d(units(peak)));
        r.put("units", cfg.units);
    }
}
