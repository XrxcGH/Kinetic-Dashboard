// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.FULL_BATTERY_V;
import static com.kinetic.tuning.MechanismTests.LONGEST_DEFAULT_TIMEOUT_S;
import static com.kinetic.tuning.MechanismTests.RAMP_VOLTS_PER_S;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismValues.bool;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * RAMP (quasistatic): volts ramp at {@code voltsPerS} (default 1.5; 0.25 to 4) forward to the power cap or until
 * the soft limit is near, coast 0.5 s, then the same in reverse ({@code reverse}, default true). aux1 = the phase
 * (1 forward, 2 coast, 3 reverse, 4 coast), aux2 = the commanded volts. The default time cap fits the ramps at
 * this rate (at least 10 s). Rows feed the app's fit.
 */
final class MechanismRamp extends MechanismProc {
    static final int FWD = 1, COAST1 = 2, REV = 3, COAST2 = 4;
    static final double COAST_S = 0.5;
    double rate = RAMP_VOLTS_PER_S, volts, startVoltsF = Double.NaN, startVoltsR = Double.NaN;
    double peakF, peakR, maxVoltsF, maxVoltsR;
    boolean reverse = true, movedOnce;
    String endF, endR;

    MechanismRamp(MechanismTests o) {
        super(o, "RAMP");
    }

    @Override
    void parse() {
        rate = num(params, "voltsPerS", RAMP_VOLTS_PER_S);
        if (!(rate >= 0.25) || rate > 4) throw new IllegalArgumentException("voltsPerS must be 0.25 to 4.");
        reverse = bool(params, "reverse", true);
    }

    /**
     * Long enough for each ramp to reach the power cap on a full battery (14 V) plus its coast, and never under
     * the 10 s default: at 1 V/s and the 0.4 cap, a forward and reverse ramp needs about 12 s.
     */
    @Override
    double defaultTimeoutS() {
        double one = cap * FULL_BATTERY_V / rate + COAST_S;
        return Math.min(LONGEST_DEFAULT_TIMEOUT_S, Math.max(TuneLimits.DEFAULT_TIME_CAP_S,
                (reverse ? 2 : 1) * one + 1));
    }

    @Override
    void begin() {
        enter(FWD);
    }

    /** True when the soft limit in direction {@code dir} is close at this speed. */
    private boolean nearLimit(int dir) {
        if (!cfg.positional()) return false;
        double margin = Math.abs(vel) * 0.3 + ofTravel(0.02, 20, 5);
        return dir > 0 ? finite(hi) && pos + margin >= hi : finite(lo) && pos - margin <= lo;
    }

    @Override
    int tick() {
        if (phase == FWD || phase == REV) {
            int dir = phase == FWD ? 1 : -1;
            volts += rate * dt;
            String end = null;
            if (volts >= capVolts()) end = "power cap";
            else if (nearLimit(dir)) end = "soft limit";
            if (Math.abs(vel) > STALL_TPS) {
                movedOnce = true;
                if (dir > 0 && !finite(startVoltsF)) startVoltsF = volts;
                if (dir < 0 && !finite(startVoltsR)) startVoltsR = volts;
            }
            if (dir > 0) {
                peakF = Math.max(peakF, vel);
                maxVoltsF = volts;
            } else {
                peakR = Math.max(peakR, -vel);
                maxVoltsR = volts;
            }
            if (end != null) {
                if (dir > 0) endF = end;
                else endR = end;
                enter(dir > 0 ? COAST1 : COAST2);
                volts = 0;
                movedOnce = false;
                return RUNNING;
            }
            all(pw(dir * volts));
            aux2 = dir * volts;
            motion = movedOnce; // a quasistatic ramp below breakaway is not a stall
            holdVolts = cfg.gravityVolts(pos);
            return RUNNING;
        }
        aux2 = 0;
        if (inPhase() >= COAST_S) {
            if (phase == COAST1 && reverse) {
                enter(REV);
                return RUNNING;
            }
            return DONE;
        }
        return RUNNING;
    }

    @Override
    String phaseName() {
        return phase == FWD ? "ramping forward" : phase == REV ? "ramping in reverse" : "coasting";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        m.put("volts", phase == REV ? -volts : volts);
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("voltsPerS", rate);
        r.put("forward", Json.obj("breakawayVolts", d(startVoltsF), "maxVolts", maxVoltsF, "peakTps", peakF,
                "ended", endF));
        if (reverse) {
            r.put("reverse", Json.obj("breakawayVolts", d(startVoltsR), "maxVolts", maxVoltsR, "peakTps", peakR,
                    "ended", endR));
        }
    }
}
