// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.NUDGE_POWER_CAP;
import static com.kinetic.tuning.MechanismValues.num;
import static com.kinetic.tuning.MechanismValues.str;

/**
 * NUDGE: the encoder-and-direction test. Each motor alone, then all together ({@code sequence}: "alone",
 * "together", or "both", the default); gravity types record 0.5 s of drift and nudge upward only, others nudge in
 * {@code direction} (+1 default). The paired run stopping on divergence ends the test with a fault. aux2 = the
 * second encoder's raw ticks. Result: per run the motors, breakaway power, and moves; drift; encoder alive; and the
 * direction.
 */
final class MechanismNudge extends MechanismProc {
    MechanismNudger nudger;

    MechanismNudge(MechanismTests o) {
        super(o, "NUDGE");
    }

    @Override
    double defaultCap() {
        return NUDGE_POWER_CAP;
    }

    @Override
    double maxCap() {
        return NUDGE_POWER_CAP;
    }

    @Override
    void parse() {
        String seq = str(params, "sequence", "both");
        if (!"alone".equals(seq) && !"together".equals(seq) && !"both".equals(seq)) {
            throw new IllegalArgumentException("sequence must be alone, together, or both.");
        }
    }

    @Override
    void begin() {
        nudger = new MechanismNudger(this, str(params, "sequence", "both"), num(params, "direction", 1));
        nudger.begin();
    }

    @Override
    int tick() {
        int r = nudger.tick();
        phase = nudger.sub == MechanismNudger.DRIFT ? 0 : nudger.run + 1;
        int s = secondEncoder();
        aux2 = s >= 0 ? chPos[s] : Double.NaN;
        if (r == FAULT) {
            message = nudger.divergeMessage;
            return FAULT;
        }
        return r;
    }

    @Override
    String phaseName() {
        if (nudger == null) return "starting";
        if (nudger.sub == MechanismNudger.DRIFT) return "recording drift";
        if (nudger.done()) return "done";
        return nudger.together() ? "nudging together" : "nudging " + cfg.motors[nudger.runs[nudger.run][0]]
                + " alone";
    }

    @Override
    void addResult(Map<String, Object> r) {
        if (nudger != null) nudger.addResult(r);
    }
}
