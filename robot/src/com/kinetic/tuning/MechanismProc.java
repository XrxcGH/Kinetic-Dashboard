// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.Json;

import java.util.Arrays;
import java.util.Collections;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.ALERT_READS;
import static com.kinetic.tuning.MechanismTests.BATTERY_EVERY;
import static com.kinetic.tuning.MechanismTests.COLUMNS;
import static com.kinetic.tuning.MechanismTests.DEFAULT_ALERT_AMPS;
import static com.kinetic.tuning.MechanismTests.DEFAULT_BATTERY;
import static com.kinetic.tuning.MechanismTests.LONGEST_DEFAULT_TIMEOUT_S;
import static com.kinetic.tuning.MechanismTests.MAX_MOTORS;
import static com.kinetic.tuning.MechanismTests.REFUSED_TOP_SPEED;
import static com.kinetic.tuning.MechanismTests.STALL_POWER;
import static com.kinetic.tuning.MechanismTests.STALL_S;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismTests.extras;
import static com.kinetic.tuning.MechanismTests.topTps;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;
import static com.kinetic.tuning.MechanismValues.str;

/**
 * Shared per-loop machinery for every mechanism test: reads, guards, power cap, sample row, restore, and result. A
 * kind sets {@link #cmd} (per motor channel, power) in {@link #tick()} and returns RUNNING, DONE, or FAULT.
 */
abstract class MechanismProc implements TestProcedure, KineticTestRunner.GuardFeed {
    final MechanismTests owner;
    final String kind;
    Map<String, Object> params = Collections.emptyMap();
    MechanismConfig cfg;
    TuneIO io;
    int n;
    /** BURST's feeder motor channel (after the mechanism's motors), or -1. */
    int feedCh = -1;
    /** The IO's extra readings and settings, or null when it has none. */
    TuneIO.Extras ext;
    /** The Stall rule's second signal: the hub's current alert, set when {@code limits.currentCheck}. */
    boolean currentOn;
    double alertAmps = Double.NaN;
    private final int[] alertRun = new int[MAX_MOTORS];

    // readings, refreshed every step (no allocation per loop)
    final double[] chPos = new double[MAX_MOTORS], chStart = new double[MAX_MOTORS];
    final double[] cmd = new double[MAX_MOTORS], out = new double[MAX_MOTORS];
    private final int[] floatNow = new int[MAX_MOTORS];
    double raw = Double.NaN, rawVel = Double.NaN, pos = Double.NaN, vel = Double.NaN;
    double startRaw = Double.NaN, startPos = Double.NaN;
    boolean sw;
    double zero = Double.NaN, sign = 1;
    double vbatt = Double.NaN, vStart = Double.NaN;
    private double prevPos = Double.NaN, prevT;
    double power;
    int loops;

    // time
    long t0, tn;
    double t, dt, phaseT0;
    int phase;
    double aux2 = Double.NaN;

    // limits and guards
    double cap, timeoutS;
    double lo = Double.NaN, hi = Double.NaN;
    boolean motion, guardSoft = true, guardStall = true, blockedNow;
    double holdVolts;
    private double stallSince = Double.NaN;

    // life cycle
    int state = RUNNING;
    boolean started, prepared, restored, stopped;
    String message;
    private Map<String, Object> result;

    // samples
    final double[] row = new double[COLUMNS.length];
    boolean rowFresh;

    // solo run (params.run): see MechanismTests; everything below stays idle without it
    boolean solo;
    String attend = "";
    /** The top encoder speed for the stall rule (ticks/s), or NaN; read at the start of a solo run. */
    double topTps = Double.NaN;
    /** The runner's time cap less 1 s: the A gate and the review never run into it (solo only). */
    double wallCapS = Double.POSITIVE_INFINITY;
    /** Time spent waiting at the A gate (s), not counted toward the test's own time cap. */
    double pausedS;
    /** The power the guard sees: the last step's power beyond the gravity hold while the stall rule is armed. */
    private double feedPower;
    /** New presses on a person's gamepad this step, and the keys held on any gamepad (KineticTestGuard bits). */
    int pressed, held;
    private int personHeld, padPrev1, padPrev2;
    private boolean padSeeded, cuePending;
    /** The A gate: waiting, and since when. */
    boolean gateWaiting;
    private double gateT0;
    /** The prompt the progress message shows instead of the phase (the gate, the review), or null. */
    String prompt;
    /** After a result: waiting for A, X, or B, since when, the result as it stood, and the answer. */
    boolean reviewing;
    private double reviewT0;
    private Map<String, Object> frozen;
    String review;

    MechanismProc(MechanismTests owner, String kind) {
        this.owner = owner;
        this.kind = kind;
        Arrays.fill(floatNow, -1);
    }

    // ---------------------------------------------------------------- hooks

    /** Power cap when {@code limits.powerCap} is absent. */
    double defaultCap() {
        return TuneLimits.DEFAULT_POWER_CAP;
    }

    /** The cap is never above this, whatever the params say. */
    double maxCap() {
        return TuneLimits.MAX_POWER_CAP;
    }

    /**
     * True for a test the Kinetic default output cap does not apply to (only a cap the team's code sets does):
     * {@link MechanismMaxSpeed}, which spins a flywheel or roller in place.
     */
    boolean exemptFromDefaultCap() {
        return false;
    }

    /** Time cap (s) when {@code limits.timeoutS} is absent. */
    double defaultTimeoutS() {
        return TuneLimits.DEFAULT_TIME_CAP_S;
    }

    /** Throw to refuse this mechanism type. Default: motor types only. */
    void checkType() {
        if ("servo".equals(cfg.type)) {
            throw new IllegalArgumentException(kind + " drives motors; a servo mechanism runs CHECKS only (its "
                    + "range comes from the range finder on the Hardware page).");
        }
    }

    /** True when a powered lift, arm, or turret needs soft limits before this test. */
    boolean needsSoftLimits() {
        return true;
    }

    /** True when the test cannot run without an encoder reading. */
    boolean needsEncoder() {
        return true;
    }

    /** Zero-power behavior at the start: FLOAT when true. */
    boolean floatAtStart() {
        return false;
    }

    /** Zero-power behavior of the shared moves' braked motors (the nudge): FLOAT when true (bang-bang checks). */
    boolean restFloat() {
        return false;
    }

    /** Read and check this kind's params (before any hardware is touched). Throw to refuse. */
    void parse() throws Exception {
    }

    /** After the first read ({@link #pos}, {@link #lo}, {@link #hi} set). Throw to refuse. */
    void begin() throws Exception {
    }

    /** One loop: set {@link #cmd} (zeroed before each call) and return RUNNING, DONE, or FAULT. */
    abstract int tick();

    /** What reaching the time cap means; default: a fault. */
    int onTimeout() {
        message = "The time cap (" + fmt(timeoutS, 0) + " s) was reached; the test stopped.";
        return FAULT;
    }

    /** A stall during commanded motion; default: the test stops with {@code msg}. */
    int onStall(String msg) {
        return fail(msg);
    }

    /** True when a STOP from the app ends this test normally (SWEEP). */
    boolean stopIsDone() {
        return false;
    }

    /** Add this test's values to the result map. */
    abstract void addResult(Map<String, Object> r);

    /** Add live numbers to the progress map. */
    void addProgress(Map<String, Object> m) {
    }

    /** One phrase for the progress card. */
    String phaseName() {
        return "running";
    }

    /** False for a test that ignores {@code params.run} (SWEEP: in Calibrate, gamepad A belongs to the app's marks). */
    boolean soloRules() {
        return true;
    }

    /** True for a full-power test that waits for a person's A in a solo run before it powers anything (Max speed). */
    boolean gatedTrials() {
        return false;
    }

    /** True when a solo result waits for keep, again, or discard (false for JOG and SETPOINT RUN). */
    boolean reviewed() {
        return true;
    }

    /**
     * True when this test drives motors, so a solo run needs the top speed for its stall rule. Read after
     * {@link #begin()}.
     */
    boolean movesMotors() {
        return powered() && cfg != null && cfg.hasMotors();
    }

    // ---------------------------------------------------------------- TestProcedure

    @Override
    public String[] columns() {
        return COLUMNS.clone();
    }

    @Override
    public synchronized void start(Map<String, Object> p, long nowNanos) throws Exception {
        if (started) throw new IllegalStateException(kind + " was already started.");
        started = true;
        params = p == null ? Collections.<String, Object>emptyMap() : p;
        try {
            if (Kinetic.isCompetitionMode()) {
                throw new IllegalStateException("Mechanism tests do not run in competition mode.");
            }
            cfg = MechanismConfig.parse(params);
            checkType();
            cap = Math.min(TuneLimits.powerCap(cfg.limits, defaultCap(), exemptFromDefaultCap()), maxCap());
            if (powered() && cfg.positional() && needsSoftLimits() && !cfg.hasSoft) {
                throw new IllegalArgumentException(kind + " moves the " + cfg.type + ": calibrate it first (mark "
                        + "Zero and Top), so the test has soft limits.");
            }
            parse();
            timeoutS = cfg.timeoutS > 0 ? Math.min(cfg.timeoutS, TuneLimits.MAX_TIME_CAP_S) : defaultTimeoutS();
            solo = soloRules() && params.get("run") instanceof Map;
            if (solo) {
                attend = str(DriveTests.obj(params, "run"), "attend", "");
                wallCapS = TuneLimits.timeCapS(cfg.limits, LONGEST_DEFAULT_TIMEOUT_S) - 1; // the runner's cap
                readPads(); // a button already held at the start is not a press
            }
            io = owner.bind(cfg);
            n = cfg.motors.length;
            feedCh = cfg.useFeeder && cfg.feederMotor != null ? n : -1;
            ext = extras(io);
            t0 = nowNanos;
            for (int i = 0; i < n; i++) io.prepareForTest(i);
            if (feedCh >= 0) io.prepareForTest(feedCh);
            prepared = true;
            floatAll(floatAtStart());
            setCurrentAlerts();
            sense();
            if (needsEncoder() && !finite(raw)) {
                throw new IllegalStateException("No encoder reading from " + cfg.motors[cfg.encoder] + ": pick the "
                        + "motor whose encoder measures the " + cfg.type + ", and check its encoder cable.");
            }
            startRaw = raw;
            startPos = pos;
            for (int i = 0; i < n; i++) chStart[i] = chPos[i];
            if (cfg.hasSoft) {
                lo = cfg.softMin;
                hi = cfg.softMax;
            }
            begin();
            if (solo) {
                topTps = topTps(cfg);
                if (movesMotors() && !(topTps > 0)) throw new IllegalStateException(REFUSED_TOP_SPEED);
            }
            zeroAll();
        } catch (Exception e) {
            safeZero();
            restoreOnce();
            state = FAULT;
            message = e.getMessage();
            throw e;
        }
    }

    @Override
    public synchronized int step(long nowNanos) {
        if (state != RUNNING || !started) return state;
        try {
            tn = nowNanos - t0;
            double nt = tn / 1e9;
            dt = Math.max(0, nt - t);
            t = nt;
            loops++;
            sense();
            if (reviewing) return reviewStep();
            if (needsEncoder() && !finite(pos)) {
                return fail("The encoder on " + cfg.motors[cfg.encoder] + " stopped giving readings; the test "
                        + "stopped.");
            }
            if (solo) {
                String s = soloStep();
                if (s != null) return fail(s);
                if (gateWaiting) return gateStep();
            }
            if (t - pausedS >= timeoutS || t >= wallCapS) {
                int r = onTimeout();
                fillRow();
                return conclude(r);
            }
            Arrays.fill(cmd, 0);
            motion = false;
            holdVolts = 0;
            aux2 = Double.NaN;
            int r = tick();
            if (r == RUNNING) {
                if (!send()) return fail("A computed power was not a finite number; the motors were stopped.");
                String st = stallCheck();
                if (st != null) {
                    zeroAll();
                    r = onStall(st);
                }
            } else {
                zeroAll();
            }
            // the guard sees power only where this test's own stall rule is armed, beyond the gravity hold
            feedPower = r == RUNNING && motion && guardStall && !blockedNow
                    ? Math.min(Math.abs(power - pw(holdVolts)), Math.abs(power)) : 0;
            fillRow();
            if (r != RUNNING) return conclude(r);
            return RUNNING;
        } catch (Throwable e) {
            return fail("The test stopped on an error: " + e);
        }
    }

    @Override
    public synchronized void stopOutputs() {
        safeZero();
        if (started && state == RUNNING) {
            if (reviewing) {
                // the runner's guard saw X, B, or BACK first: the key is still held, so it gives the answer
                readPads();
                review = stopAnswer();
                message = null;
            }
            if (stopIsDone() && !reviewing) {
                state = DONE;
            } else {
                stopped = true;
                state = FAULT;
                if (message == null) message = "Stopped.";
            }
        }
        restoreOnce();
    }

    @Override
    public synchronized Map<String, Object> result() {
        if (result != null) return result;
        Map<String, Object> r;
        if (frozen != null) { // the result as it stood when the review began
            r = Json.obj();
            r.putAll(frozen);
        } else {
            r = Json.obj("test", kind, "mechanism", cfg == null ? null : cfg.name, "durationS", t,
                    "batteryStartV", d(vStart), "batteryEndV", d(vbatt), "startTicks", d(startRaw), "endTicks",
                    d(raw));
            try {
                if (cfg != null) addResult(r);
            } catch (Throwable e) {
                r.put("resultError", String.valueOf(e));
            }
        }
        if (message != null) r.put(state == FAULT ? "error" : "note", message);
        if (stopped) r.put("stopped", Boolean.TRUE);
        if (currentOn) r.put("currentAlertA", alertAmps);
        if (review != null) r.put("review", review);
        if (state != RUNNING) result = r;
        return r;
    }

    @Override
    public synchronized int row(double[] dst) {
        if (!rowFresh || dst == null) return 0;
        int k = Math.min(dst.length, row.length);
        System.arraycopy(row, 0, dst, 0, k);
        rowFresh = false;
        return k;
    }

    @Override
    public synchronized Map<String, Object> progress() {
        String name = prompt;
        if (name == null) {
            try {
                name = phaseName();
            } catch (Throwable e) {
                name = "running";
            }
        }
        Map<String, Object> m = Json.obj("message", name, "phase", (double) phase, "positionTicks", raw,
                "velocityTps", rawVel, "power", power);
        try {
            addProgress(m);
        } catch (Throwable ignored) {
            // the readouts are optional
        }
        return m;
    }

    @Override
    public boolean powered() {
        return true;
    }

    synchronized boolean isActive() {
        return started && state == RUNNING;
    }

    // ---------------------------------------------------------------- solo rules

    @Override
    public double guardPower() {
        return solo && !gateWaiting && !reviewing ? feedPower : 0;
    }

    @Override
    public double guardSpeed() {
        return Math.abs(vel); // encoder ticks/s; NaN (unknown) stays NaN, which the guard counts as not moving
    }

    @Override
    public double guardTurnRate() {
        return Double.NaN;
    }

    /**
     * The top encoder speed for the 2% stall rule. A test that drives no motors (an unpowered SWEEP, a servo, the
     * read-only checks) never feeds a power, so it reports a placeholder above 0 rather than be refused.
     */
    @Override
    public double guardTopSpeed() {
        return topTps > 0 ? topTps : 1;
    }

    @Override
    public boolean guardStallAfterMotion() {
        return false; // the feed already starts only where this test's own stall rule is armed
    }

    /**
     * True when a person newly pressed {@code key} (a {@link KineticTestGuard} key bit) on either gamepad this step.
     */
    boolean pressedNow(int key) {
        return (pressed & key) != 0;
    }

    /**
     * The A gate (solo runs of a {@link #gatedTrials()} test, not held): the test waits with the motors at zero until
     * a person presses A, and its phase timer starts then. Call it right after entering the first powered phase, from
     * {@link #begin()}. The prompt names the power ({@code "at full power"} at 1).
     */
    void gateTrial(String label, double atPower) {
        if (!solo || "hold".equals(attend) || !gatedTrials()) return;
        gateWaiting = true;
        gateT0 = t;
        prompt = "press A to start " + label + (Math.abs(atPower) >= 1 - 1e-9 ? " at full power"
                : " at power " + TuneLimits.capText(Math.abs(atPower)));
        cue();
    }

    /** Asks for the confirm cue (an event); played on the next solo step, after the runner's own start cue. */
    void cue() {
        cuePending = true;
    }

    private void playCue() {
        if (!cuePending) return;
        cuePending = false;
        try {
            if (!Kinetic.isCompetitionMode()) GamepadFeedback.cueBoth(GamepadFeedback.Cue.CONFIRM);
        } catch (Throwable ignored) {
            // a cue never stops a test
        }
    }

    /**
     * Reads both Driver Station gamepads once: {@link #held} (keys down on any gamepad, a virtual one too) and
     * {@link #pressed} (new presses on a gamepad a person holds, none while a stop key is down). The first read only
     * remembers the keys. No allocation.
     */
    void readPads() {
        int b1 = GamepadFeedback.buttons(GamepadFeedback.pad(1)), b2 = GamepadFeedback.buttons(GamepadFeedback.pad(2));
        int k1 = b1 & KineticTestGuard.ALL_KEYS, k2 = b2 & KineticTestGuard.ALL_KEYS;
        held = k1 | k2;
        personHeld = (person(b1) ? k1 : 0) | (person(b2) ? k2 : 0);
        if (!padSeeded) {
            padSeeded = true;
            pressed = 0;
        } else {
            pressed = (person(b1) ? k1 & ~padPrev1 : 0) | (person(b2) ? k2 & ~padPrev2 : 0);
            if ((held & KineticTestGuard.STOP_KEYS) != 0) pressed = 0;
        }
        padPrev1 = k1;
        padPrev2 = k2;
    }

    private static boolean person(int bits) {
        return (bits & (GamepadFeedback.NOT_A_PERSON | GamepadFeedback.UNREADABLE)) == 0;
    }

    /**
     * The review answer a held stop key gives: a person's B or BACK discards, a person's X runs again; else null (a
     * Kinetic virtual gamepad's key stops only).
     */
    private String stopAnswer() {
        if ((personHeld & (KineticTestGuard.B | KineticTestGuard.BACK)) != 0) return DriveTests.Proc.REVIEW_DISCARD;
        if ((personHeld & KineticTestGuard.X) != 0) return DriveTests.Proc.REVIEW_AGAIN;
        return null;
    }

    /** The per-loop solo checks before the test's own step; returns a stop reason or null. */
    private String soloStep() {
        if (Kinetic.isCompetitionMode()) return KineticTestGuard.STOP_COMPETITION;
        readPads();
        if ((held & KineticTestGuard.STOP_KEYS) != 0) return KineticTestGuard.STOP_KEY;
        playCue();
        return null;
    }

    /** One loop of the A gate: motors stay at zero; A starts the test; 30 s without A ends it. */
    private int gateStep() {
        if (pressedNow(KineticTestGuard.A)) {
            gateWaiting = false;
            pausedS += t - gateT0;
            prompt = null;
            phaseT0 = t; // the phase starts now
        } else if (t - gateT0 >= DriveTests.Proc.GATE_WAIT_S || t >= wallCapS) {
            message = DriveTests.Proc.GATE_TIMEOUT;
            return finish(FAULT);
        }
        safeZero(); // the motors stay at zero while the gate waits
        fillRow();
        return RUNNING;
    }

    /**
     * True when a solo result is offered for review on the gamepad: a run started to stand back or walk up (not held,
     * not a reading, not by hand), with time left before the runner's cap.
     */
    private boolean reviewAllowed() {
        return solo && reviewed() && !"hold".equals(attend) && !"read".equals(attend) && !"hand".equals(attend)
                && wallCapS - t >= DriveTests.Proc.REVIEW_MIN_S && !Kinetic.isCompetitionMode();
    }

    /** Ends the test with {@code r}, or, for a solo result, stops the motors and waits for A, X, or B first. */
    int conclude(int r) {
        if (r != DONE || !reviewAllowed()) return finish(r);
        safeZero();
        frozen = result(); // still running: not cached; later calls copy it and add the answer
        restoreOnce(); // the motors are put back as the team's code left them while the person answers
        reviewing = true;
        reviewT0 = t;
        prompt = DriveTests.Proc.REVIEW_PROMPT;
        cue();
        return RUNNING;
    }

    /** One loop of the review: A keeps the result; X, B, or BACK stop with their answer; 20 s keeps it unreviewed. */
    private int reviewStep() {
        if (!Kinetic.isCompetitionMode()) {
            readPads();
            playCue();
        }
        if ((held & KineticTestGuard.STOP_KEYS) != 0) {
            review = stopAnswer();
            stopped = true;
            message = KineticTestGuard.STOP_KEY;
            return finish(FAULT);
        }
        if (pressedNow(KineticTestGuard.A)) {
            review = DriveTests.Proc.REVIEW_KEEP;
            return finish(DONE);
        }
        if (t - reviewT0 >= DriveTests.Proc.REVIEW_S || t >= wallCapS || Kinetic.isCompetitionMode()) {
            return finish(DONE);
        }
        power = 0; // the motors were zeroed and put back when the review began
        fillRow();
        return RUNNING;
    }

    // ---------------------------------------------------------------- helpers for the kinds

    int fail(String msg) {
        message = msg;
        return finish(FAULT);
    }

    int finish(int r) {
        safeZero();
        restoreOnce();
        state = r == DONE ? DONE : FAULT;
        if (state == FAULT && message == null) message = "The test stopped.";
        result = null;
        result();
        return state;
    }

    void enter(int ph) {
        phase = ph;
        phaseT0 = t;
    }

    double inPhase() {
        return t - phaseT0;
    }

    /** The battery volts to turn volts into power (the last reading, or 12 V before one). */
    double batt() {
        return finite(vbatt) && vbatt > 0 ? vbatt : DEFAULT_BATTERY;
    }

    /** The power for {@code volts}. */
    double pw(double volts) {
        return volts / batt();
    }

    /** The power cap in volts. */
    double capVolts() {
        return cap * batt();
    }

    /** Every motor at {@code p}. */
    void all(double p) {
        for (int i = 0; i < n; i++) cmd[i] = p;
    }

    void floatAll(boolean on) {
        for (int i = 0; i < n; i++) floatCh(i, on);
    }

    void floatCh(int ch, boolean on) {
        int v = on ? 1 : 0;
        if (floatNow[ch] == v) return;
        floatNow[ch] = v;
        try {
            io.setFloat(ch, on);
        } catch (Throwable ignored) {
            // TuneIO never throws
        }
    }

    /** Travel in up ticks, or NaN. */
    double travel() {
        return cfg.travel;
    }

    /** {@code frac} of travel, or {@code def} ticks when the travel is unknown; never below {@code min}. */
    double ofTravel(double frac, double def, double min) {
        double tr = cfg.travel;
        return Math.max(finite(tr) ? frac * tr : def, min);
    }

    /**
     * With {@code limits.currentCheck} on, sets each motor's hub current alert to {@code limits.currentLimitA} (default
     * {@link MechanismTests#DEFAULT_ALERT_AMPS}); {@link TuneIO#restore} puts the team's alerts back. Only Kinetic
     * Mechanism Tuning runs these tests, so the alert is set only there.
     */
    private void setCurrentAlerts() {
        currentOn = n > 0 && ext != null && Boolean.TRUE.equals(cfg.limits.get("currentCheck"));
        if (!currentOn) return;
        double a = num(cfg.limits, "currentLimitA", DEFAULT_ALERT_AMPS);
        alertAmps = a > 0 ? a : DEFAULT_ALERT_AMPS;
        for (int i = 0; i < n; i++) {
            try {
                ext.currentAlert(i, alertAmps);
            } catch (Throwable ignored) {
                // TuneIO never throws
            }
        }
    }

    /** Sends the feeder motor's power (BURST), when there is one. */
    void feeder(double p) {
        if (feedCh >= 0) io.setPower(feedCh, TuneLimits.clampPower(p, 1.0)); // the team's output cap applies
    }

    /** Every output this test drives besides the motors is put in its safe state (BURST's feeder servo). */
    void otherOutputsOff() {
    }

    /** The first channel other than the encoder's with a finite reading, or -1. */
    int secondEncoder() {
        for (int i = 0; i < n; i++) {
            if (i != cfg.encoder && finite(chPos[i])) return i;
        }
        return -1;
    }

    // ---------------------------------------------------------------- internals

    void sense() {
        for (int i = 0; i < n; i++) chPos[i] = io.position(i);
        raw = n > 0 ? chPos[cfg.encoder] : Double.NaN;
        rawVel = n > 0 ? io.velocity(cfg.encoder) : Double.NaN;
        if (loops % BATTERY_EVERY == 0 || !finite(vbatt)) {
            double v = io.batteryVolts();
            if (finite(v) && v > 0) {
                vbatt = v;
                if (!finite(vStart)) vStart = v;
            }
        }
        sw = cfg.limitSwitch != null && io.digital(0);
        if (!finite(zero) && finite(raw)) {
            zero = cfg.calibrated ? cfg.zero : raw;
            sign = cfg.sign;
        }
        pos = finite(raw) && finite(zero) ? (raw - zero) * sign : Double.NaN;
        if (finite(rawVel)) {
            vel = rawVel * sign;
        } else if (finite(pos) && finite(prevPos) && t > prevT) {
            vel = (pos - prevPos) / (t - prevT);
        } else {
            vel = finite(pos) ? 0 : Double.NaN;
        }
        if (finite(pos)) {
            prevPos = pos;
            prevT = t;
        }
    }

    /** Caps, blocks, and sends {@link #cmd}; false (motors zeroed) when a power is not finite. */
    private boolean send() {
        blockedNow = false;
        double rep = 0;
        for (int i = 0; i < n; i++) {
            double c = cmd[i];
            if (!finite(c)) {
                safeZero();
                return false;
            }
            double o = TuneLimits.clampPower(c, cap, exemptFromDefaultCap());
            if (guardSoft && finite(pos)) {
                if (o > 0 && finite(hi) && pos >= hi) o = 0;
                if (o < 0 && finite(lo) && pos <= lo) o = 0;
            }
            if (sw && ((cfg.switchAtMax && o > 0) || (!cfg.switchAtMax && o < 0))) o = 0;
            if (o == 0 && c != 0) blockedNow = true;
            out[i] = o;
            if (Math.abs(o) > Math.abs(rep)) rep = o;
        }
        for (int i = 0; i < n; i++) io.setPower(i, out[i]);
        power = rep;
        return true;
    }

    /**
     * The stall rule: a message when it trips, else null. With the current check on, the hub's current alert is a
     * second signal: flagged on {@link MechanismTests#ALERT_READS} reads in a row (read every
     * {@link MechanismTests#BATTERY_EVERY} loops) during commanded motion stops the test too.
     */
    private String stallCheck() {
        // a power the soft-limit guard or the limit switch zeroed is not commanded motion (no stall against a block)
        if (!motion || !guardStall || !finite(vel) || blockedNow) {
            stallSince = Double.NaN;
            Arrays.fill(alertRun, 0);
            return null;
        }
        if (currentOn && loops % BATTERY_EVERY == 0) {
            for (int i = 0; i < n; i++) {
                boolean on;
                try {
                    on = out[i] != 0 && ext.currentAlert(i);
                } catch (Throwable e) {
                    on = false;
                }
                alertRun[i] = on ? alertRun[i] + 1 : 0;
                if (alertRun[i] >= ALERT_READS) {
                    Arrays.fill(alertRun, 0);
                    stallSince = Double.NaN;
                    return "The " + cfg.type + " stalled: the hub flagged " + cfg.motors[i] + " over its "
                            + fmt(alertAmps, 1) + " A current alert. Check for binding, a hard stop, or a motor that"
                            + " pushes the wrong way.";
                }
            }
        }
        double hold = pw(holdVolts);
        if (Math.abs(vel) < STALL_TPS && Math.abs(power - hold) > STALL_POWER) {
            if (!finite(stallSince)) stallSince = t;
            if (t - stallSince >= STALL_S) {
                stallSince = Double.NaN;
                return "The " + cfg.type + " stalled: power " + fmt(power, 2) + " for " + fmt(STALL_S, 1)
                        + " s with no motion. Check for binding, a hard stop, or a motor that pushes the wrong way.";
            }
        } else {
            stallSince = Double.NaN;
        }
        return null;
    }

    void zeroAll() {
        for (int i = 0; i < n; i++) {
            out[i] = 0;
            io.setPower(i, 0);
        }
        if (feedCh >= 0) io.setPower(feedCh, 0);
        power = 0;
    }

    void safeZero() {
        power = 0;
        if (io == null) return;
        for (int i = 0; i < n; i++) {
            out[i] = 0;
            try {
                io.setPower(i, 0);
            } catch (Throwable ignored) {
                // TuneIO never throws; a broken one must not stop the restore
            }
        }
        try {
            if (feedCh >= 0) io.setPower(feedCh, 0);
            otherOutputsOff();
        } catch (Throwable ignored) {
            // never throws
        }
    }

    private void restoreOnce() {
        if (!prepared || restored) return;
        restored = true;
        try {
            io.restore();
        } catch (Throwable ignored) {
            // TuneIO.restore never throws
        }
    }

    private void fillRow() {
        row[0] = tn;
        row[1] = power;
        row[2] = vbatt;
        row[3] = finite(vbatt) ? power * vbatt : Double.NaN;
        row[4] = raw;
        row[5] = rawVel;
        row[6] = phase;
        row[7] = aux2;
        rowFresh = true;
    }
}
