// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

import static com.kinetic.tuning.MechanismTests.JOG_POWER_CAP;
import static com.kinetic.tuning.MechanismTests.JOG_WINDOW_TICKS;
import static com.kinetic.tuning.MechanismTests.NUDGE_TICKS;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * JOG ("can't move it by hand"): while the Run control is held, drives every motor at {@code power} (default and at
 * most 0.2) in {@code direction} (+1 up, -1 down), with the stall guard, inside a window: the calibrated soft limits,
 * or before calibration ± {@code windowTicks} (default 300) around {@code windowCenterTicks} (raw; default the
 * reading at the start). Ends at the window's edge; before the encoder sign is known, at whichever edge the reading
 * moves past. Result: the move and the encoder sign it showed.
 */
final class MechanismJog extends MechanismProc {
    double dir = 1, jogPower = JOG_POWER_CAP, window = JOG_WINDOW_TICKS;
    boolean atEdge, signKnown;

    MechanismJog(MechanismTests o) {
        super(o, "JOG");
    }

    @Override
    double defaultCap() {
        return JOG_POWER_CAP;
    }

    @Override
    double maxCap() {
        return JOG_POWER_CAP;
    }

    @Override
    boolean reviewed() {
        return false; // a positioning move, held at the laptop
    }

    @Override
    boolean needsSoftLimits() {
        return false;
    }

    @Override
    void parse() {
        dir = num(params, "direction", 1) < 0 ? -1 : 1;
        jogPower = num(params, "power", JOG_POWER_CAP);
        if (!(jogPower > 0)) throw new IllegalArgumentException("power must be above 0.");
        window = num(params, "windowTicks", JOG_WINDOW_TICKS);
        if (!(window >= 20) || window > 100000) {
            throw new IllegalArgumentException("windowTicks must be 20 to 100,000.");
        }
    }

    @Override
    void begin() {
        if (!cfg.hasSoft) {
            double center = num(params, "windowCenterTicks", raw);
            double c = (center - zero) * sign;
            lo = c - window;
            hi = c + window;
        }
        // Before calibration the encoder sign may be unknown (finding it is one of JOG's jobs), so "up" power may
        // lower the reading: the window then ends the jog by where the reading goes, not by the power's sign.
        signKnown = cfg.calibrated || finite(num(DriveTests.obj(params, "calibration"), "encoderSign", Double.NaN));
        guardSoft = signKnown;
        if (signKnown && ((dir > 0 && pos >= hi) || (dir < 0 && pos <= lo))) {
            throw new IllegalStateException("The " + cfg.type + " is already at the " + (dir > 0 ? "upper" : "lower")
                    + " edge of the jog window: jog the other way.");
        }
    }

    /**
     * True when the jog reached the window's edge. With the sign unknown: a jog that starts inside ends at either edge;
     * one that starts outside (after a jog that ended at an edge) ends when it moves {@link MechanismTests#NUDGE_TICKS}
     * further out (more than the coast of the last jog) or crosses to the other edge.
     */
    private boolean pastEdge() {
        if (signKnown) return (dir > 0 && pos >= hi) || (dir < 0 && pos <= lo);
        if (startPos > lo && startPos < hi) return pos >= hi || pos <= lo;
        if (startPos >= hi) return pos > startPos + NUDGE_TICKS || pos <= lo;
        return pos < startPos - NUDGE_TICKS || pos >= hi;
    }

    @Override
    int tick() {
        phase = 1;
        if (pastEdge()) {
            atEdge = true;
            message = "Reached the edge of the jog window.";
            return DONE;
        }
        all(dir * Math.min(jogPower, cap));
        motion = true;
        holdVolts = cfg.gravityVolts(pos);
        aux2 = cfg.limitSwitch == null ? Double.NaN : sw ? 1 : 0;
        return RUNNING;
    }

    @Override
    String phaseName() {
        return dir > 0 ? "jogging up" : "jogging down";
    }

    @Override
    void addResult(Map<String, Object> r) {
        double moved = raw - startRaw;
        r.put("movedTicks", d(moved));
        r.put("direction", dir);
        r.put("windowMinTicks", d(zero + lo * sign));
        r.put("windowMaxTicks", d(zero + hi * sign));
        r.put("atEdge", atEdge);
        r.put("encoderSign", finite(moved) && Math.abs(moved) >= NUDGE_TICKS ? Math.signum(moved) * dir : 0.0);
    }
}
