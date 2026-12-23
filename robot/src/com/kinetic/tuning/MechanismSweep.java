// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.LONGEST_DEFAULT_TIMEOUT_S;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;

/**
 * SWEEP: every motor FLOATs at zero power while the student moves the mechanism by hand between its stops; position
 * streams, and the app marks Zero, Top, and Horizontal from the samples. Unpowered (no hold-to-run). Ends when the
 * app stops it (a normal end) or after {@code limits.timeoutS} (default 120 s). aux2 = the limit switch (1 pressed,
 * 0 not, NaN none). Result: start, end, min, and max raw ticks, and where the switch first read pressed.
 */
final class MechanismSweep extends MechanismProc {
    double min = Double.NaN, max = Double.NaN, switchAt = Double.NaN;

    MechanismSweep(MechanismTests o) {
        super(o, "SWEEP");
    }

    @Override
    public boolean powered() {
        return false;
    }

    @Override
    boolean soloRules() {
        return false; // no gate, no review, no gamepad read: in Calibrate, gamepad A marks in the app
    }

    @Override
    boolean floatAtStart() {
        return true;
    }

    @Override
    boolean needsSoftLimits() {
        return false;
    }

    @Override
    double defaultTimeoutS() {
        return LONGEST_DEFAULT_TIMEOUT_S;
    }

    @Override
    boolean stopIsDone() {
        return true;
    }

    @Override
    int onTimeout() {
        message = "The sweep time ran out.";
        return DONE;
    }

    @Override
    void begin() {
        min = max = raw;
    }

    @Override
    int tick() {
        phase = 1;
        if (raw < min) min = raw;
        if (raw > max) max = raw;
        aux2 = cfg.limitSwitch == null ? Double.NaN : sw ? 1 : 0;
        if (sw && !finite(switchAt)) switchAt = raw;
        return RUNNING;
    }

    @Override
    String phaseName() {
        return "move it by hand from stop to stop";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        m.put("minTicks", min);
        m.put("maxTicks", max);
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("minTicks", d(min));
        r.put("maxTicks", d(max));
        r.put("rangeTicks", d(max - min));
        if (cfg.limitSwitch != null) r.put("switchPressedAtTicks", d(switchAt));
    }
}
