// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticRoles;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.BURST_BAND_FRAC;
import static com.kinetic.tuning.MechanismTests.BURST_MAX_BALLS;
import static com.kinetic.tuning.MechanismTests.BURST_SETTLE_S;
import static com.kinetic.tuning.MechanismTests.BURST_TAIL_S;
import static com.kinetic.tuning.MechanismTests.FEED_PULSE_S;
import static com.kinetic.tuning.MechanismTests.LONGEST_DEFAULT_TIMEOUT_S;
import static com.kinetic.tuning.MechanismTests.SPIN_DOWN_S;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismValues.clamp;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;
import static com.kinetic.tuning.MechanismValues.str;

/**
 * BURST (flywheel, on blocks or into a net; {@code limits.powerCap} and {@code onBlocks} are required): holds
 * {@code setpoint} (units/s, negative for a wheel that shoots in reverse) with the live session gains; once the wheel
 * has held the at-speed band (the target ± {@code bandFrac}, default 5%) for {@code settleS} (default 0.5 s; within
 * {@code spinUpS}, default 5 s), it feeds {@code balls} game pieces (default 3, at most 20) every {@code intervalS}
 * (default 1 s) and counts the dips on the encoder: a dip starts when the speed falls below the band and ends back
 * inside it. The feeder is {@code feeder: {kind: "motor", name, direction?, power?, pulseS?}} (a motor pulsed at
 * {@code power}, default 1, for {@code pulseS}, default 0.25 s), {@code feeder: {kind: "servo", name, feedPosition?,
 * restPosition?, pulseS?}}, or none or {@code {kind: "hand"}} (the student feeds by hand when the progress card says
 * so). After the last feed it waits about one interval and until the wheel is back in the band (at most the interval
 * plus 2 s), then spins down. Time cap: the spin-up and settle, the feeds, plus 3 s, plus the spin-down. Results per
 * ball (entry speed, minimum speed, dip %, time back in band, interval) and for the burst (time to the band, time to
 * the first shot, mean and worst dip, shots per second, first-shot overshoot, and a suggested at-speed band). aux2
 * marks each ball: +k on the loop feed k starts, −k on the loop dip k starts (NaN otherwise). The team's shot counter
 * (role launchCount, or {@code shotCounter}) is read at the start and the end for the Counted versus fed check.
 */
final class MechanismBurst extends MechanismSpinProc {
    static final int SPIN_UP = 1, FEED = 2, RECOVER = 3, SPIN_DOWN = 4;
    static final double RECOVER_EXTRA_S = 2;
    static final int TABLE = 2 * BURST_MAX_BALLS;
    /** The Shot speed: sp (units/s) can be negative; spT is its size in ticks/s, along {@link #dir}. */
    double sp, spT, band, intervalS, settleS, spinUpS, pulseS, feedPower, feedPos, restPos;
    int balls, fed, dips;
    String feederKind;
    double inBandSince = Double.NaN, timeToBand = Double.NaN, pulseUntil = Double.NaN, preFeedPeak;
    double rippleAbove, rippleBelow, feedT0;
    boolean inDip, recorded;
    double dipStart, dipMin, lastInBand = Double.NaN;
    final double[] dStart = new double[TABLE], dEntry = new double[TABLE], dMin = new double[TABLE],
            dRec = new double[TABLE];
    String counter;
    double counterStart = Double.NaN, counterDelta = Double.NaN;

    MechanismBurst(MechanismTests o) {
        super(o, "BURST");
    }

    @Override
    boolean flywheelOnly() {
        return true;
    }

    @Override
    void parse() {
        requireMentorAndBlocks();
        sp = num(params, "setpoint", Double.NaN);
        if (sp == 0 || !finite(sp)) {
            throw new IllegalArgumentException("Burst needs setpoint, its Shot speed (in " + cfg.units
                    + " per second, not 0).");
        }
        dir = sp < 0 ? -1 : 1;
        double b = num(params, "balls", 3);
        if (!(b >= 1) || b > BURST_MAX_BALLS || b != Math.floor(b)) {
            throw new IllegalArgumentException("balls must be a whole number from 1 to " + BURST_MAX_BALLS + ".");
        }
        balls = (int) b;
        intervalS = num(params, "intervalS", 1.0);
        if (!(intervalS >= 0.3) || intervalS > 5) throw new IllegalArgumentException("intervalS must be 0.3 to 5.");
        settleS = num(params, "settleS", BURST_SETTLE_S);
        if (!(settleS >= 0.2) || settleS > 3) throw new IllegalArgumentException("settleS must be 0.2 to 3.");
        spinUpS = num(params, "spinUpS", 5);
        if (!(spinUpS >= 1) || spinUpS > 10) throw new IllegalArgumentException("spinUpS must be 1 to 10.");
        band = num(params, "bandFrac", BURST_BAND_FRAC);
        if (!(band >= 0.01) || band > 0.3) throw new IllegalArgumentException("bandFrac must be 0.01 to 0.3.");
        Map<String, Object> fd = DriveTests.obj(params, "feeder");
        pulseS = num(fd, "pulseS", FEED_PULSE_S);
        if (!(pulseS >= 0.05) || pulseS > 2 || pulseS >= intervalS) {
            throw new IllegalArgumentException("feeder.pulseS must be 0.05 to 2 s and shorter than intervalS.");
        }
        feedPower = num(fd, "power", 1);
        if (!(Math.abs(feedPower) > 0) || Math.abs(feedPower) > 1) {
            throw new IllegalArgumentException("feeder.power must be -1 to 1 and not 0.");
        }
        feedPos = num(fd, "feedPosition", 1);
        restPos = num(fd, "restPosition", 0);
        if (!(feedPos >= 0 && feedPos <= 1 && restPos >= 0 && restPos <= 1)) {
            throw new IllegalArgumentException("feeder.feedPosition and feeder.restPosition must be 0 to 1.");
        }
        cfg.useFeeder = true;
        feederKind = cfg.feederMotor != null ? "motor" : cfg.feederServo != null ? "servo" : "hand";
        requireGains();
    }

    @Override
    double defaultTimeoutS() {
        return Math.min(LONGEST_DEFAULT_TIMEOUT_S, spinUpS + settleS + balls * intervalS + BURST_TAIL_S
                + SPIN_DOWN_S);
    }

    @Override
    void begin() {
        if ("servo".equals(feederKind) && (ext == null || !ext.feederServo(restPos))) {
            throw new IllegalStateException("The feeder servo " + cfg.feederServo + " could not be moved: check "
                    + "its name on the Driver Station's Configure Robot screen.");
        }
        buildControl();
        spT = Math.abs(sp) * cfg.tpu;
        counter = findShotCounter(cfg);
        counterStart = counter == null ? Double.NaN : counterValue(counter);
        enter(SPIN_UP);
    }

    private boolean pulsing() {
        return finite(pulseUntil);
    }

    private void pulse(boolean on) {
        if ("motor".equals(feederKind)) feeder(on ? feedPower : 0);
        else if ("servo".equals(feederKind) && ext != null) ext.feederServo(on ? feedPos : restPos);
        pulseUntil = on ? t + pulseS : Double.NaN;
    }

    @Override
    void otherOutputsOff() {
        if ("servo".equals(feederKind) && ext != null) ext.feederServo(restPos);
    }

    /** The dip counter (FEED and RECOVER): a dip starts below the band and ends back inside it. */
    private void dipTrack(double v, boolean inBand) {
        if (!inDip) {
            if (inBand) lastInBand = v;
            if (v < spT * (1 - band)) {
                inDip = true;
                dipStart = t;
                dipMin = v;
                if (dips < TABLE) {
                    dStart[dips] = t - feedT0;
                    dEntry[dips] = finite(lastInBand) ? lastInBand : v;
                    dMin[dips] = v;
                    dRec[dips] = Double.NaN;
                }
                dips++;
                if (!finite(aux2)) aux2 = -dips;
            }
            return;
        }
        dipMin = Math.min(dipMin, v);
        if (dips <= TABLE) dMin[dips - 1] = dipMin;
        if (inBand) {
            inDip = false;
            if (dips <= TABLE) dRec[dips - 1] = t - dipStart;
            lastInBand = v;
        }
    }

    @Override
    int tick() {
        if (phase == SPIN_DOWN) {
            int r = spinDownTick();
            aux2 = Double.NaN; // aux2 carries only the per-ball markers
            return r;
        }
        all(hold(sp));
        motion = true;
        double v = dir * vel; // the speed in the shot direction: a wheel that spins the wrong way is never at speed
        boolean inBand = Math.abs(v - spT) <= band * spT;
        if (phase == SPIN_UP) {
            preFeedPeak = Math.max(preFeedPeak, v);
            if (inBand) {
                if (!finite(inBandSince)) inBandSince = t;
                if (!finite(timeToBand)) timeToBand = t;
                rippleAbove = Math.max(rippleAbove, v - spT);
                rippleBelow = Math.max(rippleBelow, spT - v);
            } else {
                inBandSince = Double.NaN;
            }
            if (finite(inBandSince) && t - inBandSince >= settleS) {
                enter(FEED);
                feedT0 = t;
            } else if (inPhase() >= spinUpS) {
                return fail("The flywheel did not hold " + fmt(sp, 0) + " " + cfg.units + "/s within "
                        + fmt(band * 100, 0) + "% for " + fmt(settleS, 1) + " s in " + fmt(spinUpS, 0) + " s: tune kV"
                        + " and kP first, lower the setpoint, or raise limits.powerCap.");
            }
            return RUNNING;
        }
        if (phase == FEED) {
            if (pulsing() && t >= pulseUntil) pulse(false);
            if (fed < balls && inPhase() >= fed * intervalS - 1e-9) {
                fed++;
                aux2 = fed;
                if (!"hand".equals(feederKind)) pulse(true);
            }
            if ("motor".equals(feederKind)) feeder(pulsing() ? feedPower : 0);
            dipTrack(v, inBand);
            if (fed >= balls && !pulsing()) enter(RECOVER);
            return RUNNING;
        }
        // RECOVER
        dipTrack(v, inBand);
        boolean settled = !inDip && inBand && inPhase() >= intervalS - pulseS;
        if (settled || inPhase() >= intervalS + RECOVER_EXTRA_S) {
            record();
            Arrays.fill(cmd, 0);
            beginSpinDown(SPIN_DOWN);
        }
        return RUNNING;
    }

    /** Reads the shot counter and keeps the burst for the Counted versus fed check (a finished burst only). */
    private void record() {
        if (recorded) return;
        recorded = true;
        double end = counter == null ? Double.NaN : counterValue(counter);
        counterDelta = finite(end) && finite(counterStart) ? end - counterStart : Double.NaN;
        owner.recordBurst(cfg.name, new MechanismTests.BurstRecord(fed, dips, counterDelta, counter));
    }

    @Override
    int onTimeout() {
        if (phase == SPIN_DOWN) return DONE;
        return super.onTimeout();
    }

    @Override
    String phaseName() {
        if (phase == SPIN_UP) return "spinning up to " + fmt(sp, 0) + " " + cfg.units + "/s";
        if (phase == FEED) {
            return "hand".equals(feederKind) ? "feed ball " + fed + " of " + balls + " now"
                    : "feeding ball " + fed + " of " + balls;
        }
        if (phase == RECOVER) return "recovering after the last ball";
        return "coasting down";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        m.put("fed", (double) fed);
        m.put("counted", (double) dips);
        m.put("setpointTps", dir * spT);
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("units", cfg.units);
        r.put("setpoint", sp);
        r.put("setpointTps", dir * spT);
        r.put("bandFrac", band);
        r.put("balls", (double) balls);
        r.put("fed", (double) fed);
        r.put("counted", (double) dips);
        r.put("intervalS", intervalS);
        r.put("feeder", feederKind);
        r.put("timeToBandS", d(timeToBand));
        int k = Math.min(dips, TABLE);
        List<Object> table = new ArrayList<Object>();
        double sum = 0, worst = Double.NaN;
        for (int i = 0; i < k; i++) {
            double dip = spT > 0 ? (spT - dMin[i]) / spT * 100 : Double.NaN;
            sum += finite(dip) ? dip : 0;
            if (finite(dip) && !(dip <= worst)) worst = dip;
            table.add(Json.obj("ball", (double) (i + 1), "startS", dStart[i], "entryTps", dir * dEntry[i], "minTps",
                    dir * dMin[i], "dipPct", d(dip), "recoveryS", d(dRec[i]), "intervalS",
                    i == 0 ? null : d(dStart[i] - dStart[i - 1])));
        }
        r.put("perBall", table);
        r.put("timeToFirstShotS", k > 0 ? d(feedT0 + dStart[0]) : null);
        r.put("meanDipPct", k > 0 ? d(sum / k) : null);
        r.put("worstDipPct", d(worst));
        r.put("shotsPerSecond", k > 1 && dStart[k - 1] > dStart[0] ? d((k - 1) / (dStart[k - 1] - dStart[0]))
                : null);
        r.put("firstShotOvershootPct", spT > 0 ? d(Math.max(0, preFeedPeak - spT) / spT * 100) : null);
        // Kinetic design values (not sourced): twice the ripple seen while settled, kept to 2% to 15%
        double floor = Math.max(STALL_TPS, Math.max(rippleAbove, rippleBelow));
        r.put("suggestedBand", spT > 0 ? Json.obj("belowFrac", clamp(2 * rippleBelow / spT, 0.02, 0.15),
                "aboveFrac", clamp(2 * rippleAbove / spT, 0.02, 0.15), "floor", d(units(floor))) : null);
        r.put("shotCounter", counter);
        r.put("counterDelta", d(counterDelta));
        putGains(r);
    }

    /**
     * The team's shot counter topic, found once per BURST (never per loop): {@code params.shotCounter} when given, else
     * the topic with role {@code launchCount} (one under the mechanism's name first), else {@code "<name>/Shots"}, else
     * {@code "Shooter/Shots"} (the simulator's). Null when there is none.
     */
    static String findShotCounter(MechanismConfig c) {
        try {
            String named = str(c.params, "shotCounter", null);
            if (named != null && !named.trim().isEmpty()) return named.trim();
            TopicStore store = KineticCore.get().topics();
            String any = null;
            for (Topic t : store.all()) {
                Map<String, Object> meta = t.meta();
                if (meta != null && KineticRoles.LAUNCH_COUNT.equals(meta.get("role"))) {
                    if (t.name.startsWith(c.name + "/")) return t.name;
                    if (any == null) any = t.name;
                }
            }
            if (any != null) return any;
            if (store.get(c.name + "/Shots") != null) return c.name + "/Shots";
            if (store.get("Shooter/Shots") != null) return "Shooter/Shots";
        } catch (Throwable ignored) {
            // no counter
        }
        return null;
    }

    /** The counter topic's number now, or NaN. */
    static double counterValue(String name) {
        try {
            Topic t = KineticCore.get().topics().get(name);
            Object v = t == null ? null : t.value();
            return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
        } catch (Throwable e) {
            return Double.NaN;
        }
    }
}
