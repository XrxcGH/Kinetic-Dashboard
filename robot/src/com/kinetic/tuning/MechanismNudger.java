// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.DRIFT_S;
import static com.kinetic.tuning.MechanismTests.NUDGE_MAX_TRAVEL_FRAC;
import static com.kinetic.tuning.MechanismTests.NUDGE_POWER_CAP;
import static com.kinetic.tuning.MechanismTests.NUDGE_RAMP_PER_S;
import static com.kinetic.tuning.MechanismTests.NUDGE_TICKS;
import static com.kinetic.tuning.MechanismTests.NUDGE_TRAVEL_FRAC;
import static com.kinetic.tuning.MechanismTests.PAIR_DIVERGE_FRAC;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;

/**
 * The nudge sequence: each motor alone (the others FLOAT), then all together; each run ramps power from 0 at
 * {@link MechanismTests#NUDGE_RAMP_PER_S} until the encoder moves past the threshold, at most the cap
 * ({@link MechanismTests#NUDGE_POWER_CAP}) and {@link MechanismTests#NUDGE_MAX_TRAVEL_FRAC} of travel. Gravity types
 * first record {@link MechanismTests#DRIFT_S} of drift at zero power and only nudge upward. The paired run stops when
 * the encoders diverge past {@link MechanismTests#PAIR_DIVERGE_FRAC} of the move. Each run's move (direction, encoder
 * changes) is read when its ramp ends, before the motors settle at zero power, so a lift or arm that back-drives while
 * settling still reads the way the power moved it.
 */
final class MechanismNudger {
    static final int DRIFT = 0, RAMP = 1, SETTLE = 2, DONE_ = 3;
    static final double SETTLE_S = 0.4, AT_CAP_S = 0.5, DIVERGE_MIN_TICKS = 3;

    final MechanismProc p;
    final int[][] runs;
    final double dir;
    final boolean drift;
    double threshold, maxMove;
    int run = -1, sub;
    double subT0, ramp, atCapSince, runStartPos, restRamp;
    double driftStart, driftTicks = Double.NaN;
    final double[] breakaway, upTicks;
    final boolean[] moved;
    final double[][] chDelta;
    boolean diverged;
    double worstDivergence = Double.NaN;
    String divergeMessage;

    MechanismNudger(MechanismProc p, String sequence, double direction) {
        this.p = p;
        int n = p.n;
        List<int[]> r = new ArrayList<int[]>();
        boolean alone = !"together".equals(sequence), together = !"alone".equals(sequence);
        if (n == 1) {
            r.add(new int[] {0});
        } else {
            if (alone) for (int i = 0; i < n; i++) r.add(new int[] {i});
            if (together) {
                int[] all = new int[n];
                for (int i = 0; i < n; i++) all[i] = i;
                r.add(all);
            }
        }
        runs = r.toArray(new int[0][]);
        drift = p.cfg.gravity != KineticGains.Gravity.NONE;
        dir = drift ? 1 : direction < 0 ? -1 : 1;
        breakaway = new double[runs.length];
        upTicks = new double[runs.length];
        moved = new boolean[runs.length];
        chDelta = new double[runs.length][n];
        Arrays.fill(breakaway, Double.NaN);
        Arrays.fill(upTicks, Double.NaN);
        threshold = p.ofTravel(NUDGE_TRAVEL_FRAC, NUDGE_TICKS, NUDGE_TICKS);
        maxMove = Math.max(p.ofTravel(NUDGE_MAX_TRAVEL_FRAC, Double.POSITIVE_INFINITY, 0), 1.5 * threshold);
    }

    void begin() {
        if (drift) {
            sub = DRIFT;
            subT0 = p.t;
            driftStart = p.pos;
            p.floatAll(p.restFloat());
        } else {
            startRun(0);
        }
    }

    boolean done() {
        return sub == DONE_;
    }

    /** True while the paired (together) run is the current one. */
    boolean together() {
        return run >= 0 && run < runs.length && runs[run].length > 1;
    }

    private void startRun(int k) {
        run = k;
        if (k >= runs.length) {
            sub = DONE_;
            p.floatAll(p.restFloat());
            return;
        }
        sub = RAMP;
        subT0 = p.t;
        ramp = 0;
        restRamp = 0;
        atCapSince = Double.NaN;
        runStartPos = p.pos;
        for (int i = 0; i < p.n; i++) p.chStart[i] = p.chPos[i];
        for (int i = 0; i < p.n; i++) p.floatCh(i, p.restFloat() || !in(runs[k], i));
    }

    private static boolean in(int[] a, int v) {
        for (int x : a) if (x == v) return true;
        return false;
    }

    /** One loop: sets the run's powers. RUNNING, DONE (every run finished), or FAULT (paired runs diverged). */
    int tick() {
        if (sub == DONE_) return TestProcedure.DONE;
        if (sub == DRIFT) {
            if (p.t - subT0 >= DRIFT_S) {
                driftTicks = p.pos - driftStart;
                startRun(0);
            }
            return TestProcedure.RUNNING;
        }
        if (sub == SETTLE) {
            if (p.t - subT0 >= SETTLE_S) {
                // the run's move was read when its ramp ended (endRamp): a gravity mechanism that back-drives
                // sinks here at zero power, so where it comes to rest says nothing about the direction
                if (together() && !diverged && divergence()) {
                    diverged = true;
                    sub = DONE_;
                    p.floatAll(p.restFloat());
                    return TestProcedure.FAULT;
                }
                startRun(run + 1);
                if (sub == DONE_) return TestProcedure.DONE;
            }
            return TestProcedure.RUNNING;
        }
        // RAMP
        double cap = Math.min(p.cap, NUDGE_POWER_CAP);
        double delta = p.pos - runStartPos;
        if (together() && divergence()) {
            readMove();
            sub = DONE_;
            p.floatAll(p.restFloat());
            diverged = true;
            return TestProcedure.FAULT;
        }
        if (Math.abs(delta) <= 1) restRamp = ramp;
        if (Math.abs(delta) >= threshold || Math.abs(delta) >= maxMove) {
            moved[run] = true;
            // the breakaway: the last power at rest, or earlier when the move's shape says so (t³ start)
            double sp = Math.abs(p.vel);
            double lag = sp > 0 ? Math.min(3 * Math.abs(delta) / sp, p.t - subT0) : 0;
            breakaway[run] = Math.max(0, Math.min(restRamp, ramp - NUDGE_RAMP_PER_S * lag));
            endRamp();
            return TestProcedure.RUNNING;
        }
        ramp = Math.min(cap, ramp + NUDGE_RAMP_PER_S * p.dt);
        if (ramp >= cap) {
            if (!finite(atCapSince)) atCapSince = p.t;
            if (p.t - atCapSince >= AT_CAP_S) {
                endRamp();
                return TestProcedure.RUNNING;
            }
        }
        for (int i : runs[run]) p.cmd[i] = dir * ramp;
        return TestProcedure.RUNNING;
    }

    /** The ramp ends: the run's move is read now, the last loop its power held, then the motors settle. */
    private void endRamp() {
        readMove();
        sub = SETTLE;
        subT0 = p.t;
    }

    /** The run's move: the leader's up ticks and every encoder's change since the run started. */
    private void readMove() {
        upTicks[run] = p.pos - runStartPos;
        for (int i = 0; i < p.n; i++) chDelta[run][i] = p.chPos[i] - p.chStart[i];
    }

    /** True (and the message set) when another encoder's move differs from the leader's past the limit. */
    private boolean divergence() {
        double dl = Math.abs(p.pos - runStartPos);
        for (int i = 0; i < p.n; i++) {
            if (i == p.cfg.encoder || !finite(p.chPos[i]) || !finite(p.chStart[i])) continue;
            double di = Math.abs(p.chPos[i] - p.chStart[i]);
            double move = Math.max(dl, di);
            double diff = Math.abs(di - dl);
            if (move > 0) {
                double f = diff / move;
                if (!finite(worstDivergence) || f > worstDivergence) worstDivergence = f;
            }
            if (move >= threshold / 2 && diff > Math.max(PAIR_DIVERGE_FRAC * move, DIVERGE_MIN_TICKS)) {
                divergeMessage = "The encoders of " + p.cfg.motors[p.cfg.encoder] + " and " + p.cfg.motors[i]
                        + " disagree: " + fmt(dl, 0) + " and " + fmt(di, 0) + " ticks (more than "
                        + fmt(PAIR_DIVERGE_FRAC * 100, 0) + "% of the move), so the paired nudge stopped. Check "
                        + "for a slipping belt, a loose set screw, or one motor pushing the other.";
                return true;
            }
        }
        return false;
    }

    /** Index of the run where only {@code ch} drives, or -1. */
    int aloneRun(int ch) {
        for (int k = 0; k < runs.length; k++) {
            if (runs[k].length == 1 && runs[k][0] == ch) return k;
        }
        return -1;
    }

    /** The run that decides the direction: the paired run, else the only run. */
    int mainRun() {
        return runs.length - 1;
    }

    boolean anyMoved() {
        for (boolean m : moved) if (m) return true;
        return false;
    }

    /** "up" (the power's sign moved the mechanism the right way), "reversed", or "none" for run {@code k}. */
    String direction(int k) {
        if (k < 0 || !moved[k] || !finite(upTicks[k]) || upTicks[k] == 0) return "none";
        return upTicks[k] * dir > 0 ? "up" : "reversed";
    }

    void addResult(Map<String, Object> r) {
        List<Object> list = new ArrayList<Object>();
        for (int k = 0; k < runs.length; k++) {
            if (k > run) break;
            List<String> names = new ArrayList<String>();
            for (int i : runs[k]) names.add(p.cfg.motors[i]);
            double[] enc = chDelta[k].clone();
            list.add(Json.obj("motors", names, "breakawayPower", d(breakaway[k]), "moved", moved[k],
                    "upTicks", d(upTicks[k]), "encoderTicks", enc, "direction", direction(k)));
        }
        r.put("runs", list);
        r.put("thresholdTicks", threshold);
        r.put("nudgeDirection", dir);
        if (drift) r.put("driftTicks", d(driftTicks));
        r.put("encoderAlive", anyMoved());
        r.put("direction", direction(mainRun()));
        if (finite(worstDivergence)) r.put("divergencePct", worstDivergence * 100);
        if (diverged) r.put("diverged", Boolean.TRUE);
    }
}
