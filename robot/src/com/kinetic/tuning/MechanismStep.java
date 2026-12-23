// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.HARD_STOP_STEP_TIMEOUT_S;
import static com.kinetic.tuning.MechanismTests.STEP_PREDICT_S;
import static com.kinetic.tuning.MechanismTests.STEP_TRAVEL_FRAC;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * STEP (dynamic): constant {@code volts} (default 2 V for a lift, arm, or turret, 4 V for a flywheel or roller;
 * at most 4 V and 6 V) in {@code direction} for {@code durationS} (default 1 s, 2 s spinning), then 0.5 s of coast.
 * On a lift, arm, or turret the volts are lowered so the predicted 0.5 s travel (from the params' kS, kV, and kG)
 * stays under 40% of the distance to the soft limit, and the step ends early near the limit. Time cap 4 s on
 * mechanisms with hard stops (the step and its coast must fit inside it). aux2 = the commanded volts.
 */
final class MechanismStep extends MechanismProc {
    static final int STEP = 1, COAST = 2;
    static final double COAST_S = 0.5;
    double volts, dir = 1, durationS, requested, peak;
    boolean reduced, endedAtLimit;

    MechanismStep(MechanismTests o) {
        super(o, "STEP");
    }

    @Override
    double defaultTimeoutS() {
        if (cfg.positional()) return HARD_STOP_STEP_TIMEOUT_S;
        return Math.max(TuneLimits.DEFAULT_TIME_CAP_S, durationS + COAST_S + 1);
    }

    @Override
    void parse() {
        double maxV = cfg.spins() ? 6 : 4;
        requested = num(params, "volts", cfg.spins() ? 4 : 2);
        if (!(requested > 0) || requested > maxV) {
            throw new IllegalArgumentException("volts must be above 0 and at most " + fmt(maxV, 0) + " V for a "
                    + cfg.type + ".");
        }
        dir = num(params, "direction", 1) < 0 ? -1 : 1;
        durationS = num(params, "durationS", cfg.spins() ? 2 : 1);
        if (!(durationS >= 0.1) || durationS > 10) throw new IllegalArgumentException("durationS must be 0.1 to 10.");
    }

    @Override
    void begin() {
        if (durationS + COAST_S >= timeoutS) {
            throw new IllegalArgumentException("durationS (" + fmt(durationS, 1) + " s) and the " + fmt(COAST_S, 1)
                    + " s coast must fit inside the " + fmt(timeoutS, 0) + " s time cap: shorten the step.");
        }
        volts = requested;
        if (cfg.positional()) {
            double dist = dir > 0 ? hi - pos : pos - lo;
            if (!(dist > ofTravel(0.02, 20, 5))) {
                throw new IllegalStateException("The " + cfg.type + " is already at its " + (dir > 0 ? "upper"
                        : "lower") + " soft limit: move it away first.");
            }
            double kv = cfg.gains.kV(), ks = cfg.gains.kS();
            if (kv > 0 && finite(cfg.tpu)) {
                double kvTicks = kv / cfg.tpu; // V per tick/s
                double grav = dir * cfg.gravityVolts(pos);
                double allowed = STEP_TRAVEL_FRAC * dist / STEP_PREDICT_S; // ticks/s
                double maxVolts = ks + grav + kvTicks * allowed;
                if (volts > maxVolts) {
                    volts = Math.max(maxVolts, 0.1);
                    reduced = true;
                    message = "The step was lowered to " + fmt(volts, 2) + " V so the predicted travel in "
                            + fmt(STEP_PREDICT_S, 1) + " s stays under 40% of the distance to the soft limit.";
                }
            }
        }
        volts = Math.min(volts, capVolts());
        enter(STEP);
    }

    @Override
    int tick() {
        if (phase == STEP) {
            peak = Math.max(peak, dir * vel);
            double margin = Math.abs(vel) * 0.15 + ofTravel(0.01, 10, 5);
            boolean near = cfg.positional() && (dir > 0 ? pos + margin >= hi : pos - margin <= lo);
            if (near) endedAtLimit = true;
            if (near || inPhase() >= durationS) {
                enter(COAST);
                aux2 = 0;
                return RUNNING;
            }
            all(pw(dir * volts));
            aux2 = dir * volts;
            motion = true;
            holdVolts = cfg.gravityVolts(pos);
            return RUNNING;
        }
        aux2 = 0;
        return inPhase() >= COAST_S ? DONE : RUNNING;
    }

    @Override
    String phaseName() {
        return phase == STEP ? "stepping at " + fmt(volts, 1) + " V" : "coasting";
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("volts", volts);
        r.put("requestedVolts", requested);
        r.put("direction", dir);
        r.put("reduced", reduced);
        r.put("endedAtLimit", endedAtLimit);
        r.put("peakTps", peak);
    }
}
