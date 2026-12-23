// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;

import static com.kinetic.tuning.MechanismTests.HOME_STALL_S;
import static com.kinetic.tuning.MechanismTests.HOME_STALL_TPS;
import static com.kinetic.tuning.MechanismTests.HOME_VOLTS;
import static com.kinetic.tuning.MechanismTests.homeTimeoutS;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;

/**
 * Homing with the stall-homing contract (the generated {@code home()}): toward the bottom at
 * {@link MechanismTests#HOME_VOLTS} until |velocity| ≤ {@link MechanismTests#HOME_STALL_TPS} for
 * {@link MechanismTests#HOME_STALL_S} (stall), or until the limit switch reads pressed (limitSwitch; a top switch adds
 * kG for a lift); gives up after {@link MechanismTests#homeTimeoutS} (at least {@link MechanismTests#HOME_TIMEOUT_S};
 * longer for a tall or slow mechanism, from the calibrated travel and the fastest speed it reached, at most
 * {@link MechanismTests#HOME_TIMEOUT_MAX_S}). Soft limits and the stall guard are off while it runs.
 */
final class MechanismHomer {
    final MechanismProc p;
    final boolean bySwitch;
    double startT, stillSince, peakTps;
    boolean done, ok, timedOut;
    double stopPos = Double.NaN;
    String message;

    MechanismHomer(MechanismProc p, boolean bySwitch) {
        this.p = p;
        this.bySwitch = bySwitch;
    }

    void begin() {
        startT = p.t;
        stillSince = p.t;
        p.floatAll(false);
    }

    /** One loop; true when finished ({@link #ok} says how). */
    boolean tick() {
        if (done) return true;
        p.guardSoft = false;
        p.guardStall = false;
        double now = p.t;
        if (finite(p.rawVel)) peakTps = Math.max(peakTps, Math.abs(p.rawVel));
        if (bySwitch) {
            if (p.sw) {
                stopPos = p.pos;
                done = true;
                double tr = p.cfg.travel;
                boolean atEnd = !finite(tr) || (p.cfg.switchAtMax ? stopPos >= 0.95 * tr : stopPos <= 0.05 * tr);
                ok = atEnd;
                message = atEnd ? "The limit switch reads pressed at the " + (p.cfg.switchAtMax ? "top" : "bottom")
                        + "." : "The limit switch read pressed " + fmt(stopPos, 0) + " ticks from Zero, not at the "
                        + (p.cfg.switchAtMax ? "top" : "bottom") + ": check where it is mounted and limitSwitchEnd.";
                return true;
            }
        } else {
            if (!finite(p.rawVel) || Math.abs(p.rawVel) > HOME_STALL_TPS) stillSince = now;
            if (now - stillSince >= HOME_STALL_S) {
                stopPos = p.pos;
                done = true;
                double tol = p.ofTravel(0.02, Double.POSITIVE_INFINITY, 0);
                ok = Math.abs(stopPos) <= tol;
                message = ok ? "Stall homing stopped " + fmt(stopPos, 0) + " ticks from Zero."
                        : "Stall homing stopped " + fmt(stopPos, 0) + " ticks from Zero (more than 2% of travel):"
                        + " check for something blocking the way down, or mark Zero again.";
                return true;
            }
        }
        double limit = timeoutS();
        if (now - startT > limit) {
            done = true;
            timedOut = true;
            ok = false;
            stopPos = p.pos;
            message = bySwitch ? "The limit switch never read pressed in " + fmt(limit, 0) + " s: check "
                    + "its wiring and where it is mounted." : "Homing did not stop in " + fmt(limit, 0)
                    + " s: the motor may be too weak at " + fmt(HOME_VOLTS, 1) + " V, or the mechanism never "
                    + "reached a stop.";
            return true;
        }
        double v;
        if (bySwitch && p.cfg.switchAtMax) {
            v = HOME_VOLTS + (p.cfg.gravity == KineticGains.Gravity.STATIC ? Math.max(0, p.cfg.gains.kG()) : 0);
        } else {
            v = -HOME_VOLTS;
        }
        p.all(p.pw(v));
        return false;
    }

    /**
     * The wait before giving up now: {@link MechanismTests#homeTimeoutS} for the calibrated travel and the fastest
     * speed yet.
     */
    double timeoutS() {
        return homeTimeoutS(p.cfg.travel, peakTps);
    }

    void finishGuards() {
        p.guardSoft = true;
        p.guardStall = true;
    }
}
