// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.PROBE_VOLTS_PER_S;
import static com.kinetic.tuning.MechanismValues.bool;
import static com.kinetic.tuning.MechanismValues.clamp;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * HOLD PROBE: at mid-travel (lift) or near horizontal (arm), raises open-loop volts until upward motion, then
 * lowers them until downward motion; kG = the midpoint and kS = half the band, computed here. "Never falls" when the
 * volts reach 0 without downward motion. With {@code repeat} (default true) it repeats at 25% and 75% of travel and
 * flags a spring or surgical tubing when kG changes with position (arms compare kG / cos θ). Motors FLOAT while the
 * volts search. {@code voltsPerS} (default 1.0); time cap 40 s. aux2 = the target position (raw ticks). Result
 * matches the app's {@code HoldProbeResult}: kG, kS, upVolts, downVolts (null when it never fell), neverFalls,
 * springOrTubing, and checks [{atFraction, kG}].
 *
 * <p>A mechanism lags its volts (about kA ÷ kV: the time its speed takes to follow), so motion shows up that long
 * after the volts passed the breakaway, while they kept ramping: each search reads about rate × lag past it, up
 * high and down low, which widens kS by that much and leaves kG alone (a KvKa lift with a 67 ms lag read kS 20%
 * high at 1 V/s). The encoder's whole ticks add a spread of the same size. So the first probe, whose kS is the
 * result, finds each breakaway twice: the search at {@code voltsPerS}, then (BACK) the volts back
 * {@link #REFINE_BACK_S} of that ramp before it until the mechanism is still, and the same search again at
 * {@link #REFINE_SLOW} of the rate, which cuts both errors by about that much. When the mechanism will not hold
 * still there (it moves {@code motionTicks} the other way, or is not still in {@link #REFINE_STOP_MAX_S}), the
 * first search's volts stand. The repeats need only kG (the lag cancels in the midpoint) and search once.
 */
final class MechanismHoldProbe extends MechanismProc {
    static final int MOVE = 1, SETTLE = 2, UP = 3, DOWN = 4, BACK_UP = 5, BACK_DOWN = 6;
    /** The first probe's second searches go at this fraction of {@code voltsPerS}. */
    static final double REFINE_SLOW = 0.25;
    /** They start this many seconds of the first search's ramp short of its breakaway (0.15 V at 1 V/s). */
    static final double REFINE_BACK_S = 0.15;
    /** The longest wait for the mechanism to stop before a second search (else the first search's volts stand). */
    static final double REFINE_STOP_MAX_S = 1.5;
    /** Still at rest while within this many ticks of the far point of the search (the lowest, or the highest). */
    static final double REST_TICKS = 1;
    /**
     * SETTLE judges stillness by position, not by the hub's velocity (whose 20 ticks/s step hides a creep): still
     * once the encoder has moved at most {@link #REST_TICKS} over the last {@link #STILL_WINDOW_S} for
     * {@link #STILL_S}; the volts step against any move of a tick or more over the last {@link #DIRECTION_WINDOW_S}.
     * SETTLE gives up waiting after {@link #SETTLE_MAX_S} (the search then starts from the far point anyway).
     */
    static final double STILL_WINDOW_S = 0.25, STILL_S = 0.25, DIRECTION_WINDOW_S = 0.1, SETTLE_MAX_S = 3;
    /** Loops of (time, position) history kept for the SETTLE windows (enough for 0.25 s at a 1 ms loop). */
    static final int HISTORY = 512;
    /** Tick crossings kept per search for the onset fit (the first ones; motionTicks is far fewer on most). */
    static final int CROSSINGS = 256;
    /** The onset fit tries the first tick's share δ in these steps (0.05 to 1). */
    static final int DELTA_STEPS = 20;
    final List<Double> fractions = new ArrayList<Double>();
    final List<Object> probes = new ArrayList<Object>();
    final double[] kg = new double[3], ks = new double[3], up = new double[3], down = new double[3];
    /** Where (up ticks) the upward and the downward motion began, per probe. */
    final double[] atUp = new double[3], atDown = new double[3];
    final boolean[] never = new boolean[3];
    final double[] histT = new double[HISTORY], histPos = new double[HISTORY];
    int histN, histHead;
    double rate = PROBE_VOLTS_PER_S, motionTicks, far, stillFor, restVolts;
    /** The ramp rate of the search under way (V/s): {@link #rate}, or the slower rate of a second search. */
    double searchRate = PROBE_VOLTS_PER_S;
    /** The first search's breakaway while a second one runs (BACK, then the slow search); BACK's far point. */
    double firstVolts, backFar;
    /** True while the search under way is a second (slow) one. */
    boolean refining;
    /**
     * The onset fit of one search: crossAt[k] is when (s from the phase start, the middle of the loop) the encoder
     * first counted k + 1 ticks from the far point; crossN of them so far. departT is the first sample that moved.
     */
    final double[] crossAt = new double[CROSSINGS];
    int crossN;
    double departT;
    int idx;
    MechanismCreeper creeper;

    MechanismHoldProbe(MechanismTests o) {
        super(o, "HOLD_PROBE");
    }

    @Override
    void checkType() {
        if (!"lift".equals(cfg.type) && !"arm".equals(cfg.type)) {
            throw new IllegalArgumentException("HOLD_PROBE is for lifts and arms (a " + cfg.type + " has no gravity"
                    + " to hold).");
        }
        if (!cfg.calibrated) {
            throw new IllegalArgumentException("HOLD_PROBE needs the calibration (Zero and Top) to find mid-travel.");
        }
    }

    @Override
    double defaultTimeoutS() {
        // three probes, each up to 6 s to move there and 3 s to settle, then two searches (four on the first)
        return 40;
    }

    @Override
    void parse() {
        rate = num(params, "voltsPerS", PROBE_VOLTS_PER_S);
        if (!(rate >= 0.25) || rate > 3) throw new IllegalArgumentException("voltsPerS must be 0.25 to 3.");
        double first = 0.5;
        if ("arm".equals(cfg.type)) {
            double h = cfg.horizontalUp();
            if (!finite(h)) {
                throw new IllegalArgumentException("HOLD_PROBE on an arm needs Horizontal: mark it in Calibrate.");
            }
            first = h / cfg.travel;
        }
        fractions.add(first);
        if (bool(params, "repeat", true)) {
            fractions.add(0.25);
            fractions.add(0.75);
        }
    }

    @Override
    void begin() {
        motionTicks = Math.max(4, 0.003 * cfg.travel);
        searchRate = rate;
        creeper = new MechanismCreeper(this);
        Arrays.fill(down, Double.NaN);
        Arrays.fill(up, Double.NaN);
        moveTo(0);
    }

    private double targetOf(int i) {
        double tgt = fractions.get(i) * cfg.travel;
        double tol = tol();
        return clamp(tgt, lo + 2 * tol, hi - 2 * tol);
    }

    private double tol() {
        return Math.max(10, 0.015 * cfg.travel);
    }

    private void moveTo(int i) {
        idx = i;
        floatAll(false);
        creeper.to(targetOf(i), tol(), Math.max(0.15 * cfg.travel, 50));
        enter(MOVE);
    }

    @Override
    int tick() {
        guardStall = false; // the probe searches for the volts where motion starts
        aux2 = zero + targetOf(idx) * sign;
        double v;
        if (phase == MOVE) {
            if (creeper.tick()) {
                enter(SETTLE);
                stillFor = 0;
                histN = 0;
            }
            if (inPhase() > 6) return fail("The " + cfg.type + " did not reach " + fmt(fractions.get(idx) * 100, 0)
                    + "% of travel in 6 s at the power cap: check for binding, or raise limits.powerCap.");
            return RUNNING;
        }
        if (phase == SETTLE) {
            remember();
            v = creeper.volts;
            double recent = pos - posAgo(DIRECTION_WINDOW_S);
            if (recent >= 1) v -= rate * dt;
            else if (recent <= -1) v += rate * dt;
            creeper.volts = clamp(v, -capVolts(), capVolts());
            boolean full = inPhase() >= STILL_WINDOW_S;
            stillFor = full && Math.abs(pos - posAgo(STILL_WINDOW_S)) <= REST_TICKS ? stillFor + dt : 0;
            all(pw(creeper.volts));
            if (stillFor >= STILL_S || inPhase() >= SETTLE_MAX_S) {
                enter(UP);
                floatAll(true);
                refining = false;
                startSearch(rate);
            }
            return RUNNING;
        }
        if (phase == BACK_UP || phase == BACK_DOWN) return backTick(phase == BACK_UP ? 1 : -1);
        if (phase == UP) {
            // the far point is the lowest seen (a mechanism still settling down keeps lowering it); motion is
            // confirmed at motionTicks above it, and the breakaway is the volts where the fitted motion began
            double in = creeper.volts; // the volts that acted since the last loop
            far = Math.min(far, pos);
            if (track(pos - far, in) >= motionTicks) {
                double found = onsetVolts(in, 1);
                atUp[idx] = far;
                if (idx == 0 && !refining) {
                    // the first probe searches again, slowly, from just short of this breakaway
                    beginBack(BACK_UP, found, Math.max(0, found - REFINE_BACK_S * rate));
                    return RUNNING;
                }
                up[idx] = found;
                startDown();
                return RUNNING;
            }
            creeper.volts += searchRate * dt;
            if (creeper.volts >= capVolts()) {
                return fail("The " + cfg.type + " did not rise at the power cap (" + fmt(capVolts(), 1) + " V): "
                        + "check for binding, or raise limits.powerCap.");
            }
            all(pw(creeper.volts));
            return RUNNING;
        }
        // DOWN: the far point is the highest seen (the mechanism may still coast up at first)
        double in = creeper.volts;
        far = Math.max(far, pos);
        boolean fell = track(far - pos, in) >= motionTicks;
        creeper.volts -= searchRate * dt;
        if (fell && idx == 0 && !refining) {
            // the first probe searches again, slowly, from just above this breakaway
            double found = onsetVolts(in, -1);
            atDown[idx] = far;
            beginBack(BACK_DOWN, found, found + REFINE_BACK_S * rate);
            return RUNNING;
        }
        if (refining && !fell && creeper.volts <= 0) {
            // the slow search reached zero although the first one fell: the first search's volts stand
            down[idx] = firstVolts;
            creeper.volts = 0;
            return finishProbe(true);
        }
        if (fell || creeper.volts <= 0) {
            atDown[idx] = far;
            down[idx] = fell ? onsetVolts(in, -1) : Double.NaN;
            return finishProbe(fell);
        }
        all(pw(Math.max(creeper.volts, 0)));
        return RUNNING;
    }

    /** The DOWN search after the upward breakaway {@code up[idx]}. */
    private void startDown() {
        enter(DOWN);
        refining = false;
        // back to just under the breakaway, so the mechanism stops soon instead of running on
        creeper.volts = Math.max(0, up[idx] - 0.05);
        startSearch(rate);
        all(pw(creeper.volts));
    }

    /**
     * BACK after the first probe's first search found {@code found}: hold {@code volts} until the mechanism is
     * still, then search the same way again at {@link #REFINE_SLOW} of the rate.
     */
    private void beginBack(int backPhase, double found, double volts) {
        enter(backPhase);
        firstVolts = found;
        backFar = pos;
        stillFor = 0;
        histN = 0;
        creeper.volts = clamp(volts, 0, capVolts());
        all(pw(creeper.volts));
    }

    /**
     * One BACK loop ({@code dir} +1 after the upward search, −1 after the downward one): the volts hold where
     * {@link #beginBack} put them until the mechanism is still (as SETTLE judges it), then the slow search starts
     * from there. Moving {@code motionTicks} the other way (the band is narrower than the step back) or not
     * stopping in {@link #REFINE_STOP_MAX_S} (it slides on at those volts) keeps the first search's volts.
     */
    private int backTick(int dir) {
        remember();
        backFar = dir > 0 ? Math.max(backFar, pos) : Math.min(backFar, pos);
        boolean wrongWay = dir > 0 ? backFar - pos >= motionTicks : pos - backFar >= motionTicks;
        if (wrongWay || inPhase() >= REFINE_STOP_MAX_S) {
            if (dir > 0) {
                up[idx] = firstVolts;
                startDown();
                return RUNNING;
            }
            down[idx] = firstVolts;
            return finishProbe(true);
        }
        boolean full = inPhase() >= STILL_WINDOW_S;
        stillFor = full && Math.abs(pos - posAgo(STILL_WINDOW_S)) <= REST_TICKS ? stillFor + dt : 0;
        all(pw(creeper.volts));
        if (stillFor >= STILL_S) {
            enter(dir > 0 ? UP : DOWN);
            refining = true;
            startSearch(rate * REFINE_SLOW);
        }
        return RUNNING;
    }

    /** Ends probe {@code idx} (kG and kS from up and down, or "never falls"), then moves on or finishes. */
    private int finishProbe(boolean fell) {
        never[idx] = !fell;
        if (fell) {
            kg[idx] = (up[idx] + down[idx]) / 2;
            ks[idx] = (up[idx] - down[idx]) / 2;
        } else {
            kg[idx] = up[idx] / 2;
            ks[idx] = up[idx] / 2;
        }
        refining = false;
        creeper.volts = Math.max(creeper.volts, 0);
        probes.add(Json.obj("atFraction", fractions.get(idx), "positionTicks", raw, "upVolts", up[idx],
                "downVolts", never[idx] ? null : d(down[idx]), "kG", kg[idx], "kS", ks[idx],
                "neverFalls", never[idx], "kGNormalized", normalized(idx)));
        if (idx + 1 >= fractions.size()) {
            floatAll(false);
            return DONE;
        }
        moveTo(idx + 1);
        return RUNNING;
    }

    /** Adds this loop's time and position to the SETTLE history (a ring; no allocation). */
    private void remember() {
        histHead = (histHead + 1) % HISTORY;
        histT[histHead] = t;
        histPos[histHead] = pos;
        if (histN < HISTORY) histN++;
    }

    /** The position {@code w} seconds ago (the newest sample at or before then; the oldest kept when none is). */
    private double posAgo(double w) {
        double when = t - w;
        int k = histHead;
        for (int i = 0; i < histN; i++) {
            if (histT[k] <= when) return histPos[k];
            if (i + 1 < histN) k = (k - 1 + HISTORY) % HISTORY;
        }
        return histN > 0 ? histPos[k] : pos;
    }

    /** A new search (UP or DOWN) here at {@code voltsPerS}: far point, onset fit, and rest volts start over. */
    private void startSearch(double voltsPerS) {
        searchRate = voltsPerS;
        far = pos;
        restVolts = creeper.volts;
        resetFit();
    }

    private void resetFit() {
        crossN = 0;
        departT = Double.NaN;
    }

    /**
     * One loop of a search, {@code moved} ticks from the far point with {@code in} volts acting since the last loop:
     * at rest (under half a tick) the fit starts over and {@code in} is the last volts at rest; once the encoder
     * has left rest, each tick it counts for the first time adds a crossing (at the middle of this loop) to the
     * onset fit. Returns {@code moved}.
     */
    private double track(double moved, double in) {
        if (moved < 0.5) {
            resetFit();
            restVolts = in;
            return moved;
        }
        if (moved <= REST_TICKS) restVolts = in;
        double tt = inPhase();
        if (!finite(departT)) departT = tt;
        while (crossN < CROSSINGS && moved >= crossN + 1) crossAt[crossN++] = tt - dt / 2;
        return moved;
    }

    /**
     * The volts where the motion of this search began. Under volts that ramp at a steady rate past the breakaway,
     * the distance grows about as the square of the time since the motion began (once the mechanism's own lag has
     * passed), so √distance is about linear in time and the line's zero is the start. The encoder counts whole
     * ticks from wherever the mechanism rested inside one, so the k-th tick it counts was crossed at a distance of
     * k − 1 + δ, where δ (0 to 1) is the unknown share of the first tick: for each δ a least-squares line through
     * (crossing time, √(k − 1 + δ)), and the best fit's zero. Fitting the counted crossings, not √ of the count at
     * each sample, keeps a slow move's first tick (reached after very little motion when the rest was near its
     * edge) from pulling the line back to the phase start. The start is kept between the phase start and the
     * first crossing, and the volts are the ramp's volts then. {@code dir} is +1 while the volts rise (UP), −1
     * while they fall. Falls back to the last volts at rest with under two crossings or a fit that does not rise.
     */
    private double onsetVolts(double in, int dir) {
        double now = inPhase() - dt / 2; // the middle of the interval the volts in acted over
        if (crossN < 2 || !finite(departT)) return restVolts;
        double meanT = 0;
        for (int k = 0; k < crossN; k++) meanT += crossAt[k];
        meanT /= crossN;
        double stt = 0;
        for (int k = 0; k < crossN; k++) stt += (crossAt[k] - meanT) * (crossAt[k] - meanT);
        if (!(stt > 0)) return restVolts;
        double bestSse = Double.POSITIVE_INFINITY, bestDelta = Double.NaN, start = Double.NaN;
        for (int i = 1; i <= DELTA_STEPS; i++) {
            double delta = (double) i / DELTA_STEPS;
            double meanY = 0;
            for (int k = 0; k < crossN; k++) meanY += Math.sqrt(k + delta);
            meanY /= crossN;
            double sty = 0;
            for (int k = 0; k < crossN; k++) sty += (crossAt[k] - meanT) * (Math.sqrt(k + delta) - meanY);
            double slope = sty / stt;
            if (!(slope > 0)) continue;
            double sse = 0;
            for (int k = 0; k < crossN; k++) {
                double e = Math.sqrt(k + delta) - meanY - slope * (crossAt[k] - meanT);
                sse += e * e;
            }
            // ties (two crossings fit every δ exactly) go to the δ nearest one half
            boolean better = sse < bestSse - 1e-12
                    || (Math.abs(sse - bestSse) <= 1e-12 && Math.abs(delta - 0.5) < Math.abs(bestDelta - 0.5));
            if (better) {
                bestSse = sse;
                bestDelta = delta;
                start = meanT - meanY / slope; // where the line reaches zero
            }
        }
        if (!finite(start)) return restVolts;
        start = clamp(start, 0, crossAt[0]);
        return in + dir * searchRate * (start - now);
    }

    /**
     * kG at probe {@code i} as kG at horizontal. Lifts: the midpoint. Arms: up = kG·cos θup + kS and
     * down = kG·cos θdown − kS, so kG = (up + down) ÷ (cos θup + cos θdown) at the angles where each motion began
     * NaN when the arm never fell (that only bounds kG·cos θ by kS, so it measures nothing to compare) or is within
     * about 73° of vertical (mean |cos θ| below 0.3); the first probe falls back to its own midpoint.
     */
    private double normalized(int i) {
        if (!"arm".equals(cfg.type)) return kg[i];
        double h = cfg.horizontalUp(), tpr = cfg.ticksPerRadian();
        if (!finite(h) || !finite(tpr) || tpr == 0) return i == 0 ? kg[i] : Double.NaN;
        if (never[i]) return i == 0 ? kg[i] : Double.NaN;
        double sum = Math.cos((atUp[i] - h) / tpr) + Math.cos((atDown[i] - h) / tpr);
        if (Math.abs(sum) < 0.6) return i == 0 ? kg[i] : Double.NaN;
        return (up[i] + down[i]) / sum;
    }

    @Override
    String phaseName() {
        String at = idx < fractions.size() ? fmt(fractions.get(idx) * 100, 0) + "% of travel" : "";
        if (phase == MOVE) return "moving to " + at;
        if (phase == SETTLE) return "settling at " + at;
        if (phase == UP) return (refining ? "raising volts slowly at " : "raising volts at ") + at;
        if (phase == BACK_UP || phase == BACK_DOWN) return "letting it stop at " + at;
        return (refining ? "lowering volts slowly at " : "lowering volts at ") + at;
    }

    @Override
    void addProgress(Map<String, Object> m) {
        if (creeper != null) m.put("volts", creeper.volts);
    }

    @Override
    void addResult(Map<String, Object> r) {
        int done = probes.size();
        if (done == 0) return;
        double k0 = normalized(0);
        r.put("kG", finite(k0) ? k0 : kg[0]);
        r.put("kS", ks[0]);
        r.put("upVolts", up[0]);
        r.put("downVolts", never[0] ? null : d(down[0]));
        r.put("neverFalls", never[0]);
        List<Object> checks = new ArrayList<Object>();
        boolean spring = false;
        double base = normalized(0);
        for (int i = 1; i < done; i++) {
            double k = normalized(i);
            // HoldProbeResult.checks carries numbers only; a repeat that measured nothing stays in probes
            if (!finite(k)) continue;
            checks.add(Json.obj("atFraction", fractions.get(i), "kG", k));
            if (finite(base) && Math.abs(k - base) > Math.max(0.15 * Math.abs(base), 0.1)) spring = true;
        }
        r.put("springOrTubing", spring);
        r.put("checks", checks);
        r.put("probes", probes);
    }
}
