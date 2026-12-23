// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Arrays;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * COAST (flywheel and roller): spins up at {@code volts} (default 6 V, at most 12 V and the power cap) until
 * the speed is steady or {@code spinUpS} (default 3 s) passes, then cuts the power in FLOAT and records the spin-down
 * until the wheel stops or {@code coastS} (default 6 s) passes: rows for the coast-down fit. FLOAT is set
 * from the start; the restore at the end puts back the zero-power behavior the team's code left (the result's
 * {@code zeroPowerAfter}). {@code direction} -1 spins backward. aux2 = the commanded volts.
 */
final class MechanismCoast extends MechanismSpinProc {
    static final int SPIN_UP = 1, COAST = 2;
    double requested, volts, spinUpS, coastS, cutTps = Double.NaN, stopAt = Double.NaN, endTps = Double.NaN;
    boolean reachedSteady, stoppedSpinning;

    MechanismCoast(MechanismTests o) {
        super(o, "COAST");
    }

    @Override
    void parse() {
        parseDirection();
        requested = num(params, "volts", 6);
        if (!(requested > 0) || requested > 12) {
            throw new IllegalArgumentException("volts must be above 0 and at most 12.");
        }
        spinUpS = num(params, "spinUpS", 3);
        if (!(spinUpS >= 0.5) || spinUpS > 6) throw new IllegalArgumentException("spinUpS must be 0.5 to 6.");
        coastS = num(params, "coastS", 6);
        if (!(coastS >= 1) || coastS > 15) throw new IllegalArgumentException("coastS must be 1 to 15.");
    }

    @Override
    double defaultTimeoutS() {
        return spinUpS + coastS + 1;
    }

    @Override
    void begin() {
        volts = Math.min(requested, capVolts());
        enter(SPIN_UP);
        resetSteady();
    }

    @Override
    int tick() {
        if (phase == SPIN_UP) {
            peak = Math.max(peak, dir * vel);
            all(pw(dir * volts));
            aux2 = dir * volts;
            motion = true;
            boolean st = steady();
            if (st) reachedSteady = true;
            if (st || inPhase() >= spinUpS) {
                cutTps = dir * vel;
                if (!(cutTps > 5 * STALL_TPS)) {
                    return fail("The " + cfg.type + " did not spin up at " + fmt(volts, 1) + " V: check the motor "
                            + "and its direction, or raise limits.powerCap.");
                }
                Arrays.fill(cmd, 0);
                enter(COAST);
                floatAll(true);
                aux2 = 0;
            }
            return RUNNING;
        }
        aux2 = 0;
        if (Math.abs(vel) <= STALL_TPS) {
            stoppedSpinning = true;
            stopAt = inPhase();
            endTps = dir * vel;
            return DONE;
        }
        if (inPhase() >= coastS) {
            endTps = dir * vel;
            return DONE;
        }
        return RUNNING;
    }

    @Override
    int onTimeout() {
        return phase == COAST ? DONE : super.onTimeout();
    }

    @Override
    String phaseName() {
        return phase == SPIN_UP ? "spinning up at " + fmt(volts, 1) + " V" : "coasting in FLOAT";
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("volts", volts);
        r.put("requestedVolts", requested);
        r.put("direction", dir);
        r.put("reachedSteady", reachedSteady);
        r.put("cutTps", d(cutTps));
        r.put("stopped", stoppedSpinning);
        r.put("stopTimeS", d(stopAt));
        r.put("endTps", d(endTps));
        r.put("zeroPowerAfter", zeroPowerNow());
    }
}
