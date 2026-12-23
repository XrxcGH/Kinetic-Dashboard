// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.BATTERY_EVERY;
import static com.kinetic.tuning.MechanismTests.CHECK_IDS;
import static com.kinetic.tuning.MechanismTests.NUDGE_POWER_CAP;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;

/**
 * CHECKS, the self-test suite: Run mode, Encoder alive, Direction, Follower direction, Follower agreement (one nudge
 * sequence), Soft limits (a slow move toward each limit stops inside it), Stall (velocity rule, plus the hub's current
 * alert as a second signal when {@code limits.currentCheck} is on; no stall during the powered moves, or a 1 s move for
 * a flywheel or roller), Homing (the limit switch trips at the expected end, or stall homing with the contract
 * constants stops within 2% of Zero), Servo (the range finder's endpoints in params), and the flywheel checks:
 * Zero-power FLOAT (a bang-bang flywheel, {@code bangBang}: the team's code left every motor in FLOAT) and Counted
 * versus fed (a flywheel after a BURST this session: the team's shot counter matches the pieces fed; without a counter
 * that moved, Kinetic's dip count stands in and a match only warns). {@code checks} (a list of ids, default all) picks
 * some. A failed motion check skips the motion checks after it. A bang-bang flywheel is checked in FLOAT. The suite
 * always ends DONE with a result per check: {@code {id, result: "pass"|"warn"|"fail"|"skip", message}}. Time cap 40 s.
 * aux2 = the second encoder's raw ticks.
 */
final class MechanismChecks extends MechanismProc {
    static final int RUN_MODE = 1, NUDGE = 2, SOFT_UP = 3, SOFT_DOWN = 4, STALL = 5, HOMING = 6, PAUSE = 7;
    static final double PAUSE_S = 0.3, SOFT_MOVE_S = 8, OVERSHOOT_WINDOW_S = 0.3;
    /** The soft-limit moves go at this fraction of travel per second, and slow to the second within the third. */
    static final double SOFT_FAST = 0.35, SOFT_SLOW = 0.1, SOFT_NEAR = 0.15;
    final Map<String, Map<String, Object>> checks = new HashMap<String, Map<String, Object>>();
    List<String> wanted;
    MechanismNudger nudger;
    MechanismCreeper creeper;
    MechanismHomer homer;
    int[] plan;
    int planIdx = -1;
    boolean motionOk = true, stallSeen;
    String stallMessage;
    double holdEst, holdPos = Double.NaN, extreme, blockedAt = Double.NaN, overshootUp = Double.NaN,
            overshootDown = Double.NaN;
    boolean reachedUp, reachedDown, spunUp;
    int nextAfterPause;
    double peakAmps = Double.NaN;

    MechanismChecks(MechanismTests o) {
        super(o, "CHECKS");
    }

    @Override
    void checkType() {
        // every type: a servo runs only the Servo check
    }

    /** Bang-bang flywheels and rollers are checked in FLOAT (braking fights bang-bang); others in BRAKE. */
    private boolean checkFloat() {
        return cfg.bangBang && cfg.spins();
    }

    @Override
    boolean floatAtStart() {
        return checkFloat();
    }

    @Override
    boolean restFloat() {
        return checkFloat();
    }

    @Override
    public boolean powered() {
        return cfg == null || cfg.hasMotors();
    }

    /** Only the checks with a powered move need the top speed (Run mode only reads; Counted vs. fed is no step). */
    @Override
    boolean movesMotors() {
        if (plan == null) return super.movesMotors();
        for (int s : plan) {
            if (s != RUN_MODE) return true;
        }
        return false;
    }

    @Override
    boolean needsSoftLimits() {
        return false; // the Soft limits check reports missing limits instead
    }

    @Override
    boolean needsEncoder() {
        return false; // Encoder alive reports it
    }

    @Override
    double defaultTimeoutS() {
        return 40;
    }

    @Override
    void parse() {
        List<String> ids = new ArrayList<String>();
        Object o = params.get("checks");
        if (o instanceof List) {
            for (Object e : (List<?>) o) {
                if (!(e instanceof String) || !CHECK_IDS.contains(e)) {
                    throw new IllegalArgumentException("checks must list check ids: " + CHECK_IDS + ".");
                }
                ids.add((String) e);
            }
        } else {
            ids.addAll(CHECK_IDS);
        }
        wanted = ids;
    }

    private boolean want(String id) {
        return wanted.contains(id);
    }

    private void put(String id, String result, String msg) {
        if (!want(id)) return;
        checks.put(id, Json.obj("id", id, "result", result, "message", msg));
    }

    private boolean has(String id) {
        return checks.containsKey(id);
    }

    @Override
    void begin() {
        creeper = new MechanismCreeper(this);
        List<Integer> p = new ArrayList<Integer>();
        p.add(RUN_MODE);
        boolean motors = cfg.hasMotors();
        boolean encoderReads = finite(raw);
        if (motors && encoderReads && (want("encoderAlive") || want("direction") || want("followerDirection")
                || want("followerAgreement") || want("softLimits") || want("stall") || want("homing"))) {
            p.add(NUDGE); // the motion checks need a known encoder and direction first
        }
        if (motors && cfg.positional() && want("softLimits")) {
            p.add(SOFT_UP);
            p.add(SOFT_DOWN);
        }
        if (motors && want("stall") && (cfg.spins() || !want("softLimits") || !cfg.positional())) p.add(STALL);
        if (motors && cfg.positional() && want("homing")) p.add(HOMING);
        plan = new int[p.size()];
        for (int i = 0; i < plan.length; i++) plan[i] = p.get(i);
        if (motors && !encoderReads) {
            put("encoderAlive", "fail", "No reading from the encoder on " + cfg.motors[cfg.encoder] + ": check the "
                    + "encoder cable, and pick the motor whose encoder measures the " + cfg.type + ".");
            motionOk = false;
        }
        servoCheck();
        advance();
    }

    private void advance() {
        planIdx++;
        if (planIdx >= plan.length) return;
        int s = plan[planIdx];
        boolean needsMotion = s != RUN_MODE;
        if (needsMotion && !motionOk) {
            skipFrom(s);
            advance();
            return;
        }
        enter(s);
        if (s == NUDGE) {
            nudger = new MechanismNudger(this, "both", 1);
            nudger.begin();
        } else if (s == SOFT_UP || s == SOFT_DOWN) {
            if (!cfg.hasSoft) {
                put("softLimits", "fail", "No soft limits: mark Zero and Top in Calibrate, then set the limits.");
                planIdx++; // skip SOFT_DOWN too
                advance();
                return;
            }
            floatAll(checkFloat());
            double span = finite(cfg.travel) ? cfg.travel : hi - lo;
            double target = s == SOFT_UP ? hi + 0.1 * span : lo - 0.1 * span;
            creeper.volts = holdEst;
            creeper.to(target, 1, Math.max(SOFT_SLOW * span, 50));
            creeper.followGravity(armKg());
            extreme = pos;
            blockedAt = Double.NaN;
        } else if (s == STALL) {
            floatAll(checkFloat());
            spunUp = false;
            if (cfg.positional()) {
                double mid = finite(cfg.travel) ? 0.5 * cfg.travel : pos;
                creeper.volts = holdEst;
                creeper.to(mid, ofTravel(0.03, 20, 10), Math.max(ofTravel(0.15, 300, 50), 50));
            }
        } else if (s == HOMING) {
            if ("limitSwitch".equals(cfg.homing) && cfg.limitSwitch == null) {
                put("homing", "fail", "Homing is set to the limit switch, but no limit switch is named.");
                advance();
                return;
            }
            if (cfg.homing == null || "zeroHere".equals(cfg.homing)) {
                put("homing", "skip", cfg.homing == null ? "No homing is chosen yet (the Save step picks it)."
                        : "zeroHere trusts the start position: nothing to test.");
                advance();
                return;
            }
            homer = new MechanismHomer(this, "limitSwitch".equals(cfg.homing));
            homer.begin();
        }
    }

    private void skipFrom(int s) {
        String why = stallMessage != null ? "Skipped after the stall." : "Skipped: fix the failed check above first.";
        if (s == NUDGE) {
            for (String id : Arrays.asList("encoderAlive", "direction", "followerDirection", "followerAgreement")) {
                if (!has(id)) put(id, "skip", why);
            }
        }
        if ((s == SOFT_UP || s == SOFT_DOWN) && !has("softLimits")) put("softLimits", "skip", why);
        if (s == STALL && !has("stall")) put("stall", "skip", why);
        if (s == HOMING && !has("homing")) put("homing", "skip", why);
    }

    private void pause(int next) {
        enter(PAUSE);
        floatAll(checkFloat());
        nextAfterPause = next;
    }

    @Override
    int tick() {
        int s = planIdx < plan.length ? plan[planIdx] : -1;
        int sec = secondEncoder();
        aux2 = sec >= 0 ? chPos[sec] : Double.NaN;
        if (phase == PAUSE) {
            if (inPhase() >= PAUSE_S) advance();
            return planIdx >= plan.length ? finishChecks() : RUNNING;
        }
        if (s < 0) return finishChecks();
        if (s == RUN_MODE) {
            runModeCheck();
            zeroPowerFloatCheck();
            countedVsFedCheck();
            advance();
            return planIdx >= plan.length ? finishChecks() : RUNNING;
        }
        if (s == NUDGE) {
            int r = nudger.tick();
            if (r == FAULT) {
                zeroAll();
                nudgeChecks(true);
                motionOk = false;
                pause(0);
            } else if (r == DONE) {
                nudgeChecks(false);
                pause(0);
            }
            return RUNNING;
        }
        if (s == SOFT_UP || s == SOFT_DOWN) return softTick(s == SOFT_UP);
        if (s == STALL) return stallTick();
        if (s == HOMING) {
            if (homer.tick()) {
                homer.finishGuards();
                put("homing", homer.ok ? "pass" : "fail", homer.message);
                pause(0);
            }
            return RUNNING;
        }
        return RUNNING;
    }

    /**
     * The volts that hold a lift or arm where it is: the params' kG (cosine for an arm) when known, else the hold
     * estimate from the nudge; 0 for a mechanism without gravity.
     */
    private double holdHere() {
        if (cfg.gravity == KineticGains.Gravity.NONE) return 0;
        if (cfg.gains.kG() != 0) return cfg.gravityVolts(pos);
        return finite(holdEst) ? holdEst : 0;
    }

    /**
     * An arm's kG at horizontal for the slow moves' gravity feedforward: the params' kG, else the hold estimate
     * from the nudge divided by the cosine where it was measured ({@link #holdPos}). NaN when that cosine is
     * under 0.3 (near vertical, where the division would blow up), or for anything but an arm.
     */
    private double armKg() {
        if (cfg.gravity != KineticGains.Gravity.COSINE) return Double.NaN;
        if (cfg.gains.kG() != 0) return cfg.gains.kG();
        double c = creeper.cosAt(holdPos);
        return finite(holdEst) && finite(c) && Math.abs(c) >= 0.3 ? holdEst / c : Double.NaN;
    }

    private int softTick(boolean upward) {
        motion = true;
        holdVolts = finite(holdEst) ? holdEst : cfg.gravityVolts(pos);
        double span = finite(cfg.travel) ? cfg.travel : hi - lo;
        double dist = upward ? hi - pos : pos - lo;
        extreme = upward ? Math.max(extreme, pos) : Math.min(extreme, pos);
        double limit = upward ? hi : lo;
        boolean past = upward ? pos >= limit : pos <= limit;
        if (past && !finite(blockedAt)) blockedAt = t;
        if (!finite(blockedAt)) {
            creeper.speed = Math.max((dist > SOFT_NEAR * span ? SOFT_FAST : SOFT_SLOW) * span, 50);
            creeper.tick();
        } else if (!upward) {
            // stopped by the guard: power toward the limit is zero, but a lift or arm that back-drives would
            // sink on past the lower limit at zero power, so it holds its gravity volts (up, away from the limit)
            // while the overshoot is judged. At the upper limit power stays zero: sinking moves away from it.
            all(pw(holdHere()));
        }
        if (finite(blockedAt)) {
            motion = false; // stopped by the guard, not stalled
            if (t - blockedAt >= OVERSHOOT_WINDOW_S) {
                double over = upward ? extreme - hi : lo - extreme;
                if (upward) {
                    overshootUp = over;
                    reachedUp = true;
                } else {
                    overshootDown = over;
                    reachedDown = true;
                    softResult();
                }
                pause(0);
            }
            return RUNNING;
        }
        if (inPhase() >= SOFT_MOVE_S) {
            if (upward) overshootUp = Double.NaN;
            else {
                overshootDown = Double.NaN;
                softResult();
            }
            pause(0);
        }
        return RUNNING;
    }

    private void softResult() {
        double allow = ofTravel(0.02, 10, 10);
        String result;
        String msg;
        if (!reachedUp || !reachedDown) {
            result = "fail";
            msg = "The slow move did not reach the " + (!reachedUp ? "upper" : "lower") + " soft limit in "
                    + fmt(SOFT_MOVE_S, 0) + " s: check for binding, or raise limits.powerCap.";
        } else {
            double worst = Math.max(overshootUp, overshootDown);
            result = worst <= allow ? "pass" : worst <= 2 * allow ? "warn" : "fail";
            msg = result.equals("pass") ? "A slow move stopped inside both soft limits."
                    : "A slow move went " + fmt(worst, 0) + " ticks past a soft limit: lower the speed near the "
                    + "limits, or move the limits in.";
        }
        if (!has("softLimits")) put("softLimits", result, msg);
        if (want("stall") && !has("stall") && cfg.positional()) {
            put("stall", stallSeen ? "fail" : "pass", stallSeen ? stallMessage
                    : currentOn ? "No stall during the powered moves (motion and the hub's current alert at "
                    + fmt(alertAmps, 1) + " A)." : "No stall during the powered moves.");
        }
    }

    private int stallTick() {
        motion = true;
        holdVolts = cfg.gravityVolts(pos);
        readAmps();
        double p = Math.min(0.25, cap);
        if (cfg.positional()) {
            if (creeper.tick() && inPhase() > 0.3) {
                put("stall", "pass", stallPass());
                pause(0);
                return RUNNING;
            }
        } else {
            all(p);
            if (Math.abs(vel) > STALL_TPS) spunUp = true;
        }
        if (inPhase() >= 1.0 && (cfg.spins() || inPhase() >= 3)) {
            boolean ok = cfg.spins() ? spunUp : true;
            put("stall", ok ? "pass" : "fail", ok ? stallPass()
                    : "The " + cfg.type + " did not spin at power " + fmt(p, 2) + ".");
            pause(0);
        }
        return RUNNING;
    }

    @Override
    int onStall(String msg) {
        stallSeen = true;
        stallMessage = msg;
        put("stall", "fail", msg);
        int s = planIdx < plan.length ? plan[planIdx] : -1;
        if ((s == SOFT_UP || s == SOFT_DOWN) && !has("softLimits")) {
            put("softLimits", "skip", "Skipped after the stall.");
        }
        motionOk = false;
        pause(0);
        return RUNNING;
    }

    /** The Stall check's pass message, with the current alert and the peak current when the current check is on. */
    private String stallPass() {
        if (!currentOn) return "No stall during a short powered move.";
        return "No stall during a short powered move (motion and the hub's current alert at " + fmt(alertAmps, 1)
                + " A" + (finite(peakAmps) ? "; peak " + fmt(peakAmps, 1) + " A" : "") + ").";
    }

    /** During the Stall move with the current check on: the highest motor current, read every 5th loop. */
    private void readAmps() {
        if (!currentOn || loops % BATTERY_EVERY != 0) return;
        for (int i = 0; i < n; i++) {
            double a;
            try {
                a = ext.current(i);
            } catch (Throwable e) {
                a = Double.NaN;
            }
            if (finite(a) && !(a <= peakAmps)) peakAmps = a;
        }
    }

    /**
     * Zero-power FLOAT (bang-bang only): the zero-power behavior the team's code left on every motor must be
     * FLOAT, because braking fights bang-bang control.
     */
    private void zeroPowerFloatCheck() {
        if (!want("zeroPowerFloat")) return;
        if (!cfg.hasMotors()) {
            put("zeroPowerFloat", "skip", "A servo mechanism has no motors.");
            return;
        }
        if (!cfg.bangBang) {
            put("zeroPowerFloat", "skip", "Only for a flywheel with bang-bang control.");
            return;
        }
        if (!"flywheel".equals(cfg.type)) {
            put("zeroPowerFloat", "skip", "Bang-bang control is for a flywheel; this mechanism is a " + cfg.type
                    + ".");
            return;
        }
        if (ext == null) {
            put("zeroPowerFloat", "warn", "This robot could not read the zero-power behavior.");
            return;
        }
        List<String> brake = new ArrayList<String>();
        List<String> unknown = new ArrayList<String>();
        Map<String, Object> behaviors = new HashMap<String, Object>();
        for (int i = 0; i < n; i++) {
            String b = null;
            try {
                b = ext.previousZeroPowerBehavior(i);
            } catch (Throwable ignored) {
                // unknown
            }
            behaviors.put(cfg.motors[i], b);
            if (b == null || "UNKNOWN".equals(b)) unknown.add(cfg.motors[i]);
            else if (!"FLOAT".equals(b)) brake.add(cfg.motors[i] + " (" + b + ")");
        }
        if (!brake.isEmpty()) {
            put("zeroPowerFloat", "fail", "Your code left " + join(brake) + ". Bang-bang control needs FLOAT: set "
                    + "ZeroPowerBehavior.FLOAT in init, or braking fights the controller.");
        } else if (!unknown.isEmpty()) {
            put("zeroPowerFloat", "warn", "The zero-power behavior of " + join(unknown) + " could not be read.");
        } else {
            put("zeroPowerFloat", "pass", "Every motor was in FLOAT.");
        }
        Map<String, Object> c = checks.get("zeroPowerFloat");
        if (c != null) c.put("behaviors", behaviors);
    }

    /**
     * Counted versus fed (flywheel): after a BURST this session, the team's shot counter (role launchCount)
     * counted every piece fed. When the counter is missing or did not move during the BURST (it may count only in
     * the team's own OpMode), Kinetic's dip count on the encoder stands in: a match warns (the counter was not
     * checked), a mismatch fails (a feed jam).
     */
    private void countedVsFedCheck() {
        if (!want("countedVsFed")) return;
        if (!"flywheel".equals(cfg.type)) {
            put("countedVsFed", "skip", "Only for a flywheel.");
            return;
        }
        MechanismTests.BurstRecord b = owner.lastBurst(cfg.name);
        if (b == null) {
            put("countedVsFed", "skip", "Run Burst first: this check compares its feeds with the shot count.");
            return;
        }
        String result;
        String msg;
        if (b.counter != null && b.counterDelta > 0) {
            int counted = (int) Math.round(b.counterDelta);
            result = counted == b.fed ? "pass" : "fail";
            msg = result.equals("pass") ? "Your shot counter " + b.counter + " counted all " + b.fed + " fed."
                    : "Your shot counter " + b.counter + " counted " + counted + " of " + b.fed + " fed: adjust its"
                    + " dip threshold and refractory time (the Burst card suggests both), or look for a feed jam.";
        } else {
            String why = b.counter == null ? "No shot counter found (publish one with role launchCount), so"
                    : "Your shot counter " + b.counter + " did not count up during the burst (it may count only in"
                    + " your own OpMode), so";
            // the team's counter was not checked: a match is only a warning, a mismatch (a jam) still fails
            result = b.dips == b.fed ? "warn" : "fail";
            msg = why + " Kinetic's encoder dips stand in: " + b.dips + " counted for " + b.fed + " fed"
                    + (b.dips == b.fed ? ". Your own counter was not checked."
                    : ". Look for a feed jam, or pieces fed too close together.");
        }
        put("countedVsFed", result, msg);
        Map<String, Object> c = checks.get("countedVsFed");
        if (c != null) {
            c.put("fed", (double) b.fed);
            c.put("counted", b.counter != null && b.counterDelta > 0 ? b.counterDelta : (double) b.dips);
            c.put("shotCounter", b.counter);
        }
    }

    private int finishChecks() {
        floatAll(checkFloat());
        for (String id : CHECK_IDS) {
            if (want(id) && !has(id)) put(id, "skip", skipReason(id));
        }
        return DONE;
    }

    private String skipReason(String id) {
        if (!cfg.hasMotors() && !"servo".equals(id)) return "A servo mechanism has no motors.";
        if (("followerDirection".equals(id) || "followerAgreement".equals(id)) && cfg.motors.length < 2) {
            return "One motor: nothing to compare.";
        }
        if ("homing".equals(id) && !cfg.positional()) return "A " + cfg.type + " does not home.";
        if ("softLimits".equals(id) && !cfg.positional()) return "A " + cfg.type + " has no soft limits.";
        if ("servo".equals(id)) return "No servo in this mechanism.";
        return "Not run.";
    }

    private void runModeCheck() {
        if (!want("runMode")) return;
        if (!cfg.hasMotors()) {
            put("runMode", "skip", "A servo mechanism has no motors.");
            return;
        }
        List<String> other = new ArrayList<String>();
        List<String> unknown = new ArrayList<String>();
        Map<String, Object> modes = new HashMap<String, Object>();
        for (int i = 0; i < n; i++) {
            String m = null;
            try {
                m = io.previousRunMode(i);
            } catch (Throwable ignored) {
                // unknown
            }
            modes.put(cfg.motors[i], m);
            if (m == null) unknown.add(cfg.motors[i]);
            else if (!"RUN_WITHOUT_ENCODER".equals(m)) other.add(cfg.motors[i] + " (" + m + ")");
        }
        String result;
        String msg;
        if (!other.isEmpty()) {
            result = "warn";
            msg = "Your code left " + join(other) + ". Kinetic's gains need RUN_WITHOUT_ENCODER: set it in init, "
                    + "or the hub's own loop stacks with Kinetic's.";
        } else if (!unknown.isEmpty()) {
            result = "warn";
            msg = "The run mode of " + join(unknown) + " could not be read.";
        } else {
            result = "pass";
            msg = "Every motor was in RUN_WITHOUT_ENCODER.";
        }
        put("runMode", result, msg);
        Map<String, Object> c = checks.get("runMode");
        if (c != null) c.put("modes", modes);
    }

    private void nudgeChecks(boolean diverged) {
        boolean alive = nudger.anyMoved();
        put("encoderAlive", alive ? "pass" : "fail", alive ? "The encoder moved past " + fmt(nudger.threshold, 0)
                + " ticks." : "The encoder did not move at power " + fmt(Math.min(cap, NUDGE_POWER_CAP), 2) + ": "
                + "check the encoder cable, or the motor may push into a hard stop (reversed).");
        String dirWord = nudger.direction(nudger.mainRun());
        if (!alive) {
            put("direction", "skip", "Needs a working encoder.");
            motionOk = false;
        } else if ("up".equals(dirWord)) {
            put("direction", "pass", "Positive power moved the " + cfg.type + " "
                    + (cfg.spins() ? "forward." : "up."));
        } else if ("reversed".equals(dirWord)) {
            put("direction", "fail", "Positive power moved the " + cfg.type + " the wrong way: reverse the motor "
                    + "directions (or the encoder sign), then run the checks again.");
            motionOk = false;
        } else {
            put("direction", "warn", "The paired nudge did not move the encoder far enough to tell the direction.");
        }
        if (cfg.motors.length > 1) {
            int lead = nudger.aloneRun(firstLeader());
            String ld = nudger.direction(lead);
            List<String> bad = new ArrayList<String>();
            List<String> still = new ArrayList<String>();
            for (int i = 0; i < n; i++) {
                int k = nudger.aloneRun(i);
                if (k < 0) continue;
                String di = nudger.direction(k);
                if ("none".equals(di)) still.add(cfg.motors[i]);
                else if (!"none".equals(ld) && !di.equals(ld)) bad.add(cfg.motors[i]);
            }
            if (!bad.isEmpty()) {
                put("followerDirection", "fail", join(bad) + " alone moves the encoder the other way: reverse "
                        + (bad.size() == 1 ? "its" : "their") + " direction.");
                motionOk = false;
            } else if (!still.isEmpty()) {
                put("followerDirection", "warn", join(still) + " alone did not move the mechanism at power "
                        + fmt(Math.min(cap, NUDGE_POWER_CAP), 2) + ": check that it is connected and geared in.");
            } else {
                put("followerDirection", "pass", "Each motor alone moves the encoder the same way.");
            }
            if (diverged) {
                put("followerAgreement", "fail", nudger.divergeMessage);
            } else if (secondEncoder() < 0) {
                put("followerAgreement", "skip", "Only one encoder: nothing to compare.");
            } else {
                double pct = finite(nudger.worstDivergence) ? nudger.worstDivergence * 100 : 0;
                put("followerAgreement", "pass", "The encoders agree within " + fmt(Math.max(pct, 0), 1)
                        + "% of the move.");
            }
        }
        // hold estimate for the slow moves: the breakaway of the paired (or only) run
        double b = nudger.breakaway[nudger.mainRun()];
        holdPos = pos;
        holdEst = cfg.gains.kG() != 0 ? cfg.gravityVolts(pos)
                : cfg.gravity != KineticGains.Gravity.NONE && finite(b) ? b * batt() : 0;
    }

    private int firstLeader() {
        for (int i = 0; i < n; i++) if (!cfg.follower[i]) return i;
        return 0;
    }

    private void servoCheck() {
        if (!want("servo")) return;
        if (cfg.servo == null && !finite(cfg.servoMin) && !finite(cfg.servoMax)) return; // skipped at the end
        double a = cfg.servoMin, b = cfg.servoMax;
        if (!finite(a) || !finite(b)) {
            put("servo", "fail", "No servo endpoints: find them with the range finder on the Hardware page.");
        } else if (a < 0 || b > 1 || !(a < b)) {
            put("servo", "fail", "The servo endpoints must be between 0 and 1 with min below max (got " + fmt(a, 2)
                    + " and " + fmt(b, 2) + ").");
        } else if (b - a < 0.05) {
            put("servo", "warn", "The servo endpoints are very close (" + fmt(a, 2) + " to " + fmt(b, 2)
                    + "): check them with the range finder.");
        } else {
            put("servo", "pass", "The servo endpoints " + fmt(a, 2) + " to " + fmt(b, 2) + " are set.");
        }
    }

    private static String join(List<String> s) {
        if (s.size() <= 1) return s.isEmpty() ? "" : s.get(0);
        if (s.size() == 2) return s.get(0) + " and " + s.get(1);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.size(); i++) {
            if (i > 0) b.append(i == s.size() - 1 ? ", and " : ", ");
            b.append(s.get(i));
        }
        return b.toString();
    }

    @Override
    String phaseName() {
        switch (phase) {
            case RUN_MODE: return "reading the run modes";
            case NUDGE: return "nudging";
            case SOFT_UP: return "moving slowly to the upper soft limit";
            case SOFT_DOWN: return "moving slowly to the lower soft limit";
            case STALL: return "checking for a stall";
            case HOMING: return "homing";
            default: return "checking";
        }
    }

    @Override
    void addResult(Map<String, Object> r) {
        List<Object> list = new ArrayList<Object>();
        int pass = 0, warn = 0, fail = 0;
        for (String id : CHECK_IDS) {
            Map<String, Object> c = checks.get(id);
            if (c == null) continue;
            list.add(c);
            Object res = c.get("result");
            if ("pass".equals(res)) pass++;
            else if ("warn".equals(res)) warn++;
            else if ("fail".equals(res)) fail++;
        }
        r.put("checks", list);
        r.put("passed", (double) pass);
        r.put("warnings", (double) warn);
        r.put("failed", (double) fail);
        if (nudger != null) {
            Map<String, Object> nm = new HashMap<String, Object>();
            nudger.addResult(nm);
            r.put("nudge", nm);
        }
        if (homer != null && homer.done) r.put("homingStopTicks", d(zero + homer.stopPos * sign));
    }
}
