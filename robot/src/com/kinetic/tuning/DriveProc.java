// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.Json;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.DriveTests.finite;
import static com.kinetic.tuning.DriveTests.isTank;
import static com.kinetic.tuning.DriveTests.num;
import static com.kinetic.tuning.DriveTests.obj;
import static com.kinetic.tuning.DriveTests.round;
import static com.kinetic.tuning.DriveTests.str;

/**
 * Shared per-loop machinery for every drive test: guards, power cap, solo rules, restore, and result. A family class
 * sets {@link #cmd} in {@link #tick()} and returns RUNNING, DONE, or FAULT.
 *
 * <p><b>Restore.</b> {@code start} calls {@link DriveIO#prepareForTest()}; the end of a test (done, fault, or
 * {@code stopOutputs}) zeroes the motors and calls {@link DriveIO#restore()} exactly once.
 *
 * <p><b>Solo runs</b> (only when the testStart params carry {@code run}, which the app sends to a robot with
 * {@code hello.features.soloRun}) add these robot-side rules to every drive test:
 * <ul>
 *   <li>Each procedure reports its power, pose speed, and turn rate to the runner's {@link KineticTestGuard}
 *       ({@link KineticTestRunner.GuardFeed}), which stops a stall or a frozen localizer (0.3 power for 0.75 s under
 *       1 in/s); the ramps start the count after the first motion. DIRECTIONS (wheels off the floor on blocks) and a
 *       team follower's run (its power is unknown) report no power.</li>
 *   <li>Wheel encoders that move more than {@code MOVED_TICKS} in 0.75 s while the pose moves under 0.5 in and 2° stop
 *       the run (a team follower's run too); DIRECTIONS and hand tests are exempt.</li>
 *   <li>A latched powered run (not held, not by hand) needs a pose, except IMU, DIRECTIONS, and RAMP_ANGULAR.</li>
 *   <li>The team's output cap ({@code Kinetic.tuning.maxPower}, 0.6 by default) caps every power the test sends; the
 *       hold loops (PIDF_LOOP translational and heading) and Confirm Hold default to 0.5 when the app sends no cap, and
 *       stop past 18 in or 90° from the start (the hands-on fence).</li>
 *   <li>A loop test ({@link #LOOP_KINDS}) ends at {@code run.loopS}; on runs over 30 s a person presses A at least every
 *       30 s (10 s of grace after the prompt), or the run ends.</li>
 *   <li>VMAX, DECEL, BRAKE, and HEADING_BRAKE wait for A before every trial (motors at zero; the wait does not count
 *       toward the test's own time cap; 30 s without A ends the test).</li>
 *   <li>X, B, or BACK on either gamepad stops the run (also read here, behind the runner's guard). Only a person's
 *       gamepad confirms: input from a Kinetic virtual gamepad counts as a stop only.</li>
 *   <li>After a result, A keeps it ({@code review: "keep"}); X stops the run with {@code review: "again"}; B or BACK
 *       stops it with {@code review: "discard"}; with no answer in 20 s the result stands with no review. Not on held
 *       runs ({@code run.attend} "hold"), where the person is at the laptop.</li>
 * </ul>
 * None of this allocates per loop, and none of it acts in competition mode (a solo run stops).
 */
abstract class DriveProc extends DriveReadings implements TestProcedure, KineticTestRunner.GuardFeed {
    static final int FENCE_NONE = 0, FENCE_X = 1, FENCE_Y = 2, FENCE_RADIAL = 3;
    // solo rules
    /** The hands-on fence: a hold loop or Confirm Hold stops past this far, or turned this much, from its start. */
    static final double HANDS_ON_IN = 18, HANDS_ON_RAD = Math.PI / 2;
    /** The power limit of a hold loop or Confirm Hold when the app sends no {@code limits.powerCap}. */
    static final double HANDS_ON_CAP = 0.5;
    /** Long loop runs: a person presses A at least this often (s), with this much grace after the prompt. */
    static final double CHECK_IN_S = 30, CHECK_IN_GRACE_S = 10;
    /** The per-trial A gate waits this long (s) for A, then ends the test. */
    static final double GATE_WAIT_S = 30;
    /** After a result, the robot waits this long (s) for A, X, or B, then keeps the result with no review. */
    static final double REVIEW_S = 20;
    /** A review needs at least this long (s) before the runner's time cap, or the result ends the run at once. */
    static final double REVIEW_MIN_S = 3;
    /** The frozen-localizer window (s), and how far the pose must move in it while the wheels turn. */
    static final double FROZEN_WINDOW_S = 0.75, FROZEN_POSE_IN = 0.5, FROZEN_POSE_RAD = Math.toRadians(2);
    /** The pose speed and turn rate the guard sees are measured over this window (s), so a slow pose source does not read as a stop. */
    static final double SPEED_WINDOW_S = 0.15;
    /** Tape adjust on the D-pad during a solo push (in per press). */
    static final double TAPE_STEP_IN = 0.5;
    /** The solo push end rule: still this long (s) at this share of the lane or more, else still this long (s). */
    static final double PUSH_NEAR_STILL_S = 2, PUSH_NEAR_SHARE = 0.9, PUSH_FAR_STILL_S = 10;
    /** The runner's time cap when a drive test sends no {@code limits.timeoutS} (its drive family's default, s). */
    static final double RUNNER_DEFAULT_CAP_S = 300;
    /** The loop tests ({@code run.loopS} ends them; check-ins on long runs). */
    static final List<String> LOOP_KINDS = Collections.unmodifiableList(Arrays.asList(
            "FF_CHECK", "FEEDBACK", "PIDF_LOOP", "CENTRIPETAL", "LOCALIZATION"));
    /** The tests that drive without a pose (IMU, DIRECTIONS, RAMP_ANGULAR read the IMU or the wheels). */
    static final List<String> POSE_OPTIONAL = Collections.unmodifiableList(Arrays.asList(
            "IMU", "DIRECTIONS", "RAMP_ANGULAR"));

    static final String STOP_FROZEN = "Stopped: the wheels turned but the robot's position did not change. Check "
            + "the localizer and that the wheels touch the floor.";
    static final String STOP_NO_POSE = "Stopped: the localizer gave no position.";
    static final String REFUSED_NO_POSE = "Not started: the localizer gave no position, and a powered run that is "
            + "not held needs one. Check the localizer's configuration.";
    static final String GATE_TIMEOUT = "Ended: A was not pressed within " + (int) GATE_WAIT_S + " s.";
    static final String CHECK_IN_MISSED = "Ended: no check-in. On long runs, press A at least every "
            + (int) CHECK_IN_S + " s.";
    static final String CHECK_IN_PROMPT = "press A to keep going";
    static final String REVIEW_PROMPT = "press A to keep the result, X to run again, or B to discard it";
    static final String REVIEW_KEEP = "keep", REVIEW_AGAIN = "again", REVIEW_DISCARD = "discard";
    /** Past the lane's distance plus this, a test aborts (upstream Pedro OVERRUN). */
    static final double OVERRUN_IN = 24;
    /** Default cross-drift abort (upstream Pedro DRIFT). */
    static final double CROSS_DRIFT_IN = 48;

    final DriveTests owner;
    final String kind;
    boolean tank;
    Map<String, Object> params = Collections.emptyMap();

    /** The powers {@link #tick()} asks for, before the cap. */
    final double[] cmd;
    final double[] zeros;

    long t0;
    double phaseT0;
    int trial;

    // limits
    double powerCap, timeoutS, distanceIn, crossIn, headingLimitRad;
    boolean brakeDefault;
    private int brakeNow = -1;
    int fence = FENCE_NONE;
    final double[] fenceOrigin = new double[3];

    // life cycle
    int state = RUNNING;
    boolean started, prepared, restored, stopped;
    String message;
    private Map<String, Object> result;

    // solo run (params.run): everything below stays idle without it
    boolean solo, latched, handsOnRun, loopRun, checkIns;
    String attend = "";
    double loopS;
    /** The cap the app asked for (or the test's default), before the output cap and the hands-on limit. */
    double requestedCap;
    /** The runner's time cap less 1 s: gates and reviews never run into it (solo only). */
    double wallCapS = Double.POSITIVE_INFINITY;
    /** New presses on a person's gamepad this step, and the keys held on any gamepad (KineticTestGuard bits). */
    int pressed, held;
    private int padPrev1, padPrev2;
    private boolean padSeeded;
    private double spdT0 = Double.NaN, spdX, spdY, spdTurn;
    private double guardSpeed = Double.NaN, guardTurn = Double.NaN;
    private double frozenT0 = Double.NaN, frozenX, frozenY, frozenTurn;
    private final double[] frozenPos;
    /** The per-trial A gate: waiting, since when, and the time spent waiting (not counted toward the test's cap). */
    boolean gateWaiting;
    private double gateT0, pausedS;
    private String prompt;
    private double lastCheckIn;
    private boolean checkInCued;
    /** After a result: waiting for A, X, or B, since when, the result as it stood, and the answer. */
    boolean reviewing;
    private double reviewT0;
    private Map<String, Object> frozen;
    String review;

    DriveProc(DriveTests owner, String kind) {
        super(owner.io());
        this.owner = owner;
        this.kind = kind;
        cmd = new double[n];
        zeros = new double[n];
        frozenPos = new double[n];
    }

    // ---------------------------------------------------------------- hooks

    /** Power cap when {@code limits.powerCap} is absent. */
    abstract double defaultCap();

    /** Time cap (s) when {@code limits.timeoutS} is absent. */
    abstract double defaultTimeoutS();

    /** Lane distance (in) when neither {@code distanceIn} nor {@code limits.distanceIn} is given. */
    double defaultDistanceIn() {
        return 48;
    }

    /** Heading-count limit (rad) when {@code limits.headingRad} is absent; 0 = none. */
    double defaultHeadingLimitRad() {
        return 0;
    }

    /** Zero-power default when {@code params.zeroPower} is absent: true = BRAKE. */
    boolean defaultBrake() {
        return false;
    }

    boolean needsPose() {
        return false;
    }

    boolean needsImu() {
        return false;
    }

    boolean needsMecanum() {
        return false;
    }

    /**
     * True when this procedure sets the motor powers ({@link #cmd}, capped and checked here). False when the team's
     * follower drives the motors itself (the Pedro 2.x tests in {@code DriveLoopTests}): the base then sends
     * nothing while the test runs, the {@code p} columns read NaN, and every end still zeroes the motors directly.
     */
    boolean commandsMotors() {
        return true;
    }

    /**
     * Called once when the test ends (done, fault, or stop), after the motors were zeroed and before
     * {@link DriveIO#restore()}: undo what {@link #begin()} changed outside the drive IO. Must not throw.
     */
    void onEnd() {
    }

    /** Read and check this test's params (before any hardware is touched). Throw to refuse. */
    void parse() throws Exception {
    }

    /** Called once {@code prepareForTest} ran: configure the localizer for the test, if it needs that. */
    void configureLocalizer() {
    }

    /** After the first read, with {@link #start} set. Throw to refuse. */
    void begin() throws Exception {
    }

    /** One loop: set {@link #cmd} (it is zeroed before each call) and return RUNNING, DONE, or FAULT. */
    abstract int tick();

    /** What reaching the time cap means; default: a fault. */
    int onTimeout() {
        message = "The time cap (" + round(timeoutS) + " s) was reached; the test stopped.";
        return FAULT;
    }

    /** Add this test's values to the result map (called after the end, and on demand while running). */
    abstract void addResult(Map<String, Object> r);

    /** One word for the progress card. */
    String phaseName() {
        return "running";
    }

    /**
     * True for a test the person's hands may be on (the hold loops, PIDF_LOOP translational and heading; Confirm
     * Hold overrides it): in a solo run the hands-on fence applies, and the power limit is 0.5 unless the app sends
     * {@code limits.powerCap}. Read once at the start, before {@link #parse()}.
     */
    boolean handsOn() {
        return "PIDF_LOOP".equals(kind) && !"drive".equals(str(params, "loop", "translational"));
    }

    /** True for a full-power test whose every trial waits for A in a solo run ({@link #gateTrial(String)}). */
    boolean gatedTrials() {
        return false;
    }

    /** True for a test the stall and frozen-localizer rules skip (DIRECTIONS: on blocks the wheels spin in the air). */
    boolean motionExempt() {
        return false;
    }

    // ---------------------------------------------------------------- TestProcedure

    @Override
    public String[] columns() {
        return columns;
    }

    @Override
    public synchronized void start(Map<String, Object> p, long nowNanos) throws Exception {
        if (started) throw new IllegalStateException(kind + " was already started.");
        started = true;
        params = p == null ? Collections.<String, Object>emptyMap() : p;
        try {
            if (n < 2) throw new IllegalStateException("The drive reports " + n + " motors; a drive test needs 2 or more.");
            tank = isTank(params, n);
            if (needsMecanum() && (tank || n != 4)) {
                throw new IllegalArgumentException(kind + " needs a mecanum drive (four wheels).");
            }
            Map<String, Object> limits = obj(params, "limits");
            powerCap = num(limits, "powerCap", defaultCap());
            if (powerCap <= 0 || powerCap > 1) {
                throw new IllegalArgumentException("limits.powerCap must be above 0 and at most 1.");
            }
            requestedCap = powerCap;
            solo = params.get("run") instanceof Map;
            if (solo) {
                Map<String, Object> run = obj(params, "run");
                attend = str(run, "attend", "");
                loopS = num(run, "loopS", 0);
                if (!(loopS > 0)) loopS = 0;
                handsOnRun = handsOn();
                loopRun = loopS > 0 && LOOP_KINDS.contains(kind);
                checkIns = loopRun && loopS > CHECK_IN_S && !"hold".equals(attend);
                if (handsOnRun && !finite(num(limits, "powerCap", Double.NaN))) {
                    powerCap = Math.min(powerCap, HANDS_ON_CAP);
                }
                powerCap = Math.min(powerCap, TuneLimits.teamMax()); // the runner's guard stops anything above it
                wallCapS = TuneLimits.timeCapS(limits, RUNNER_DEFAULT_CAP_S) - 1;
            }
            timeoutS = num(limits, "timeoutS", defaultTimeoutS());
            if (timeoutS <= 0) timeoutS = defaultTimeoutS();
            distanceIn = num(params, "distanceIn", num(limits, "distanceIn", defaultDistanceIn()));
            if (distanceIn <= 0) throw new IllegalArgumentException("distanceIn must be above 0.");
            crossIn = num(limits, "crossDriftIn", CROSS_DRIFT_IN);
            if (crossIn <= 0) crossIn = CROSS_DRIFT_IN;
            headingLimitRad = num(limits, "headingRad", defaultHeadingLimitRad());
            String zp = str(params, "zeroPower", null);
            brakeDefault = zp == null ? defaultBrake() : "BRAKE".equals(zp);
            parse();
            latched = solo && powered() && !"hold".equals(attend);

            t0 = nowNanos;
            io.prepareForTest();
            prepared = true;
            setBrake(brakeDefault);
            configureLocalizer();
            sense();
            if (needsPose() && !hasPose) {
                throw new IllegalStateException(kind + " needs a pose from the localizer, and it gave none: check "
                        + "the localizer's configuration.");
            }
            if (latched && !hasPose && !POSE_OPTIONAL.contains(kind)) {
                throw new IllegalStateException(REFUSED_NO_POSE);
            }
            if (needsImu() && !hasImu) {
                throw new IllegalStateException(kind + " needs the hub IMU, and it gave no reading: check the IMU "
                        + "name in the configuration.");
            }
            System.arraycopy(pose, 0, start, 0, 3);
            System.arraycopy(pose, 0, fenceOrigin, 0, 3);
            System.arraycopy(pose, 0, lastMovePose, 0, 3);
            System.arraycopy(pos, 0, pos0, 0, n);
            System.arraycopy(pos, 0, lastPos, 0, n);
            System.arraycopy(podPos, 0, pod0, 0, MAX_PODS);
            System.arraycopy(podPos, 0, lastPod, 0, MAX_PODS);
            buildColumns();
            if (solo) readPads(); // a button already held at the start is not a press
            begin();
            io.setPowers(zeros);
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
            t = (nowNanos - t0) / 1e9;
            loops++;
            sense();
            if (reviewing) return reviewStep();
            if (needsPose() && !hasPose) {
                return fail("The localizer stopped giving a pose; the test stopped.");
            }
            if (latched && !hasPose && !POSE_OPTIONAL.contains(kind)) return fail(STOP_NO_POSE);
            if (needsImu() && !hasImu) {
                return fail("The IMU stopped giving readings; the test stopped.");
            }
            trackMotion();
            if (solo) {
                String s = soloStep();
                if (s != null) return fail(s);
                if (gateWaiting) return gateStep();
            }
            if (t - pausedS >= timeoutS || t >= wallCapS) return conclude(onTimeout());
            if (loopRun && t - pausedS >= loopS) {
                message = "Ended at the run length (" + round(loopS) + " s).";
                return conclude(DONE);
            }
            if (checkIns) {
                double since = t - lastCheckIn;
                if (since >= CHECK_IN_S + CHECK_IN_GRACE_S) {
                    message = CHECK_IN_MISSED;
                    return finish(DONE); // nobody answered, so no review either
                }
                if (since >= CHECK_IN_S && !checkInCued) {
                    checkInCued = true;
                    if (prompt == null) prompt = CHECK_IN_PROMPT;
                    cue();
                }
            }
            String f = fenceCheck();
            if (f != null) return fail(f);
            Arrays.fill(cmd, 0);
            Arrays.fill(extra, Double.NaN);
            int r = tick();
            if (r == RUNNING && commandsMotors() && !send()) {
                return fail("A computed power was not a finite number; the motors were stopped.");
            }
            if (!commandsMotors()) Arrays.fill(out, Double.NaN);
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
            stopped = true;
            state = FAULT;
            if (message == null) message = "Stopped.";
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
            r = Json.obj("test", kind, "durationS", t, "batteryStartV", vStart, "batteryEndV", vbatt);
            try {
                addResult(r);
            } catch (Throwable e) {
                r.put("resultError", String.valueOf(e));
            }
        }
        if (message != null) r.put(state == FAULT ? "error" : "note", message);
        if (stopped) r.put("stopped", Boolean.TRUE);
        if (review != null) r.put("review", review);
        if (state != RUNNING) result = r;
        return r;
    }

    /**
     * Copies the newest sample row into {@code dst}; returns the column count, or 0 when no new row is ready. Public
     * so that {@code TestProcedure} can declare it (the runner reads one row per step).
     */
    public synchronized int row(double[] dst) {
        if (!rowFresh || dst == null) return 0;
        int k = Math.min(dst.length, row.length);
        System.arraycopy(row, 0, dst, 0, k);
        rowFresh = false;
        return k;
    }

    /**
     * Live readouts for testProgress: {@code message} (the phase, one phrase) and numbers for {@code values}
     * ({@code phase}, {@code trial}, {@code distanceIn}, {@code headingDeg}, {@code speedInPerS}). Public so that
     * {@code TestProcedure} can declare it. Never throws.
     */
    public synchronized Map<String, Object> progress() {
        String name = prompt;
        if (name == null) {
            try {
                name = phaseName();
            } catch (Throwable e) {
                name = "running";
            }
        }
        Map<String, Object> m = Json.obj("message", name, "phase", (double) phase, "trial", (double) trial);
        if (hasPose) {
            m.put("distanceIn", Math.hypot(pose[0] - start[0], pose[1] - start[1]));
            m.put("headingDeg", Math.toDegrees(turned));
        }
        if (finite(v3[0])) m.put("speedInPerS", Math.hypot(v3[0], v3[1]));
        return m;
    }

    /**
     * True when the test drives the motors, so the runner requires hold-to-run ({@code testHeartbeat.held}); hand
     * tests (pushes and hand spins) keep the motors at zero and need no hold. Public so that
     * {@code TestProcedure} can declare it.
     */
    public boolean powered() {
        return true;
    }

    synchronized boolean isActive() {
        return started && state == RUNNING;
    }

    // ---------------------------------------------------------------- solo rules

    @Override
    public double guardPower() {
        if (!solo || motionExempt() || !commandsMotors() || gateWaiting || reviewing) return 0;
        double m = 0;
        for (int i = 0; i < n; i++) {
            double v = Math.abs(out[i]);
            if (v > m) m = v; // NaN never wins
        }
        return m;
    }

    @Override
    public double guardSpeed() {
        return guardSpeed;
    }

    @Override
    public double guardTurnRate() {
        return guardTurn;
    }

    @Override
    public double guardTopSpeed() {
        return 0; // drive tests: the guard's drive form compares the speed to 1 in/s
    }

    @Override
    public boolean guardStallAfterMotion() {
        return kind.startsWith("RAMP_"); // the ramps rise from zero power
    }

    /** True when a person newly pressed {@code key} (a {@link KineticTestGuard} key bit) on either gamepad this step. */
    boolean pressedNow(int key) {
        return (pressed & key) != 0;
    }

    /**
     * The per-trial A gate (solo runs of a {@link #gatedTrials()} test, not held): the trial waits with the motors at
     * zero until a person presses A, and its phase timer starts then. Call it right after entering the trial's first
     * phase, from {@link #begin()} or {@link #tick()} (which then returns RUNNING with no power set).
     */
    void gateTrial(String label) {
        if (!solo || "hold".equals(attend) || !gatedTrials()) return;
        gateWaiting = true;
        gateT0 = t;
        frozenT0 = Double.NaN;
        prompt = "press A to start " + label + " (power up to " + TuneLimits.capText(powerCap) + ")";
        cue();
    }

    private boolean cuePending;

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

    private int personHeld;

    private static boolean person(int bits) {
        return (bits & (GamepadFeedback.NOT_A_PERSON | GamepadFeedback.UNREADABLE)) == 0;
    }

    /**
     * The review answer a held stop key gives: a person's B or BACK discards, a person's X runs again; else null (a
     * Kinetic virtual gamepad's key stops only).
     */
    private String stopAnswer() {
        if ((personHeld & (KineticTestGuard.B | KineticTestGuard.BACK)) != 0) return REVIEW_DISCARD;
        if ((personHeld & KineticTestGuard.X) != 0) return REVIEW_AGAIN;
        return null;
    }

    /** The per-loop solo checks before the test's own step; returns a stop reason or null. */
    private String soloStep() {
        if (Kinetic.isCompetitionMode()) return KineticTestGuard.STOP_COMPETITION;
        readPads();
        if ((held & KineticTestGuard.STOP_KEYS) != 0) return KineticTestGuard.STOP_KEY;
        playCue();
        if (pressedNow(KineticTestGuard.A)) {
            lastCheckIn = t;
            checkInCued = false;
            if (prompt == CHECK_IN_PROMPT) prompt = null;
        }
        updateGuardSpeed();
        if (powered() && !motionExempt() && !gateWaiting) {
            String f = frozenCheck();
            if (f != null) return f;
        }
        if (handsOnRun && hasPose) {
            double d = Math.hypot(pose[0] - start[0], pose[1] - start[1]);
            if (d > HANDS_ON_IN) {
                return "Stopped: the robot moved " + round(d) + " in from where the hold started (limit "
                        + round(HANDS_ON_IN) + " in).";
            }
            if (Math.abs(turned) > HANDS_ON_RAD) {
                return "Stopped: the robot turned " + round(Math.toDegrees(Math.abs(turned)))
                        + "° from where the hold started (limit " + round(Math.toDegrees(HANDS_ON_RAD)) + "°).";
            }
        }
        return null;
    }

    /** One loop of the A gate: motors stay at zero; A starts the trial; 30 s without A ends the test. */
    private int gateStep() {
        if (pressedNow(KineticTestGuard.A)) {
            gateWaiting = false;
            pausedS += t - gateT0;
            prompt = null;
            phaseT0 = t; // the trial's phase starts now
        } else if (t - gateT0 >= GATE_WAIT_S || t >= wallCapS) {
            message = GATE_TIMEOUT;
            return finish(trial > 0 ? DONE : FAULT); // the trials already run are kept
        }
        safeZero(); // the motors stay at zero while the gate waits
        fillRow();
        return RUNNING;
    }

    /** True when a solo result is offered for review on the gamepad (not held, time left before the runner's cap). */
    private boolean reviewAllowed() {
        return solo && !"hold".equals(attend) && wallCapS - t >= REVIEW_MIN_S && !Kinetic.isCompetitionMode();
    }

    /** Ends the test with {@code r}, or, for a solo result, stops the drive and waits for A, X, or B first. */
    int conclude(int r) {
        if (r != DONE || !reviewAllowed()) return finish(r);
        safeZero();
        frozen = result(); // still running: not cached; later calls copy it and add the answer
        restoreOnce(); // the drive is released while the person answers
        reviewing = true;
        reviewT0 = t;
        prompt = REVIEW_PROMPT;
        cue();
        return RUNNING;
    }

    /** One loop of the review: A keeps the result; X, B, or BACK stop with their answer; 20 s keeps it unreviewed. */
    private int reviewStep() {
        if (solo && !Kinetic.isCompetitionMode()) {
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
            review = REVIEW_KEEP;
            return finish(DONE);
        }
        if (t - reviewT0 >= REVIEW_S || t >= wallCapS || Kinetic.isCompetitionMode()) return finish(DONE);
        Arrays.fill(out, 0);
        fillRow();
        return RUNNING;
    }

    /** The pose speed (in/s) and turn rate (rad/s) the guard sees, measured over {@link #SPEED_WINDOW_S}. */
    private void updateGuardSpeed() {
        if (!hasPose) {
            spdT0 = Double.NaN;
            guardSpeed = Double.NaN; // unknown: counts as not moving
            guardTurn = hasImu ? imu[2] : Double.NaN;
            return;
        }
        if (!(spdT0 == spdT0)) { // NaN: start a window
            spdT0 = t;
            spdX = pose[0];
            spdY = pose[1];
            spdTurn = turned;
            return;
        }
        double dt = t - spdT0;
        if (dt < SPEED_WINDOW_S) return;
        guardSpeed = Math.hypot(pose[0] - spdX, pose[1] - spdY) / dt;
        guardTurn = (turned - spdTurn) / dt;
        spdT0 = t;
        spdX = pose[0];
        spdY = pose[1];
        spdTurn = turned;
    }

    /**
     * The frozen-localizer rule: over each {@link #FROZEN_WINDOW_S} window, a wheel encoder that moved more than
     * {@link #MOVED_TICKS} while the pose moved less than 0.5 in and 2° stops the run. Null when it does not trip.
     */
    private String frozenCheck() {
        if (!hasPose) {
            frozenT0 = Double.NaN;
            return null;
        }
        if (!(frozenT0 == frozenT0) || t - frozenT0 >= FROZEN_WINDOW_S) {
            boolean judge = frozenT0 == frozenT0;
            boolean wheels = false;
            if (judge) {
                for (int i = 0; i < n; i++) if (Math.abs(pos[i] - frozenPos[i]) > MOVED_TICKS) wheels = true;
            }
            boolean still = Math.hypot(pose[0] - frozenX, pose[1] - frozenY) < FROZEN_POSE_IN
                    && Math.abs(turned - frozenTurn) < FROZEN_POSE_RAD;
            frozenT0 = t;
            frozenX = pose[0];
            frozenY = pose[1];
            frozenTurn = turned;
            System.arraycopy(pos, 0, frozenPos, 0, n);
            if (judge && wheels && still) return STOP_FROZEN;
        }
        return null;
    }

    // ---------------------------------------------------------------- helpers for the families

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

    void setBrake(boolean brake) {
        int b = brake ? 1 : 0;
        if (b == brakeNow) return;
        brakeNow = b;
        io.zeroPowerBrake(brake);
    }

    void enter(int ph) {
        phase = ph;
        phaseT0 = t;
    }

    double inPhase() {
        return t - phaseT0;
    }

    /** Robot-relative pattern into {@link #cmd}: forward f, left l (mecanum only), counter-clockwise w. */
    void drive(double f, double l, double w) {
        if (tank) {
            int half = n / 2;
            for (int i = 0; i < n; i++) cmd[i] = i < half ? f - w : f + w;
        } else {
            cmd[0] = f - l - w;
            cmd[1] = f + l + w;
            cmd[2] = f + l - w;
            cmd[3] = f - l + w;
        }
    }

    /** Arms the geofence from the current pose. */
    void fenceFrom(int kindOfFence) {
        fence = kindOfFence;
        System.arraycopy(pose, 0, fenceOrigin, 0, 3);
    }

    // ---------------------------------------------------------------- internals

    private String fenceCheck() {
        if (headingLimitRad > 0 && hasPose && Math.abs(turned) > headingLimitRad) {
            return "Turned " + round(Math.toDegrees(Math.abs(turned))) + "° (limit "
                    + round(Math.toDegrees(headingLimitRad)) + "°); the test stopped.";
        }
        if (fence == FENCE_NONE || !hasPose) return null;
        double limit = distanceIn + OVERRUN_IN;
        if (fence == FENCE_RADIAL) {
            double d = Math.hypot(pose[0] - fenceOrigin[0], pose[1] - fenceOrigin[1]);
            if (d > limit) {
                return "Moved " + round(d) + " in from the start (limit " + round(limit) + " in); the test stopped.";
            }
            return null;
        }
        double along = fence == FENCE_X ? fwdFrom(fenceOrigin) : leftFrom(fenceOrigin);
        double cross = fence == FENCE_X ? leftFrom(fenceOrigin) : fwdFrom(fenceOrigin);
        if (Math.abs(along) > limit) {
            return "Went past the end of the lane: " + round(Math.abs(along)) + " in from the start (limit "
                    + round(limit) + " in); the test stopped.";
        }
        if (Math.abs(cross) > crossIn) {
            return "Drifted " + round(Math.abs(cross)) + " in sideways (limit " + round(crossIn)
                    + " in): check the motor directions and the localizer.";
        }
        return null;
    }

    private boolean send() {
        double max = 0;
        for (int i = 0; i < n; i++) {
            if (!finite(cmd[i])) {
                safeZero();
                return false;
            }
            max = Math.max(max, Math.abs(cmd[i]));
        }
        double s = max > powerCap ? powerCap / max : 1;
        for (int i = 0; i < n; i++) out[i] = cmd[i] * s;
        io.setPowers(out);
        return true;
    }

    void safeZero() {
        try {
            Arrays.fill(out, 0);
            io.setPowers(zeros);
        } catch (Throwable ignored) {
            // DriveIO never throws; a broken one must not stop the restore
        }
    }

    private void restoreOnce() {
        if (!prepared || restored) return;
        restored = true;
        try {
            onEnd();
        } catch (Throwable ignored) {
            // onEnd never throws; a broken one must not stop the restore
        }
        try {
            io.restore();
        } catch (Throwable ignored) {
            // DriveIO.restore never throws
        }
    }

    // ---------------------------------------------------------------- gamepad

    private final double[] padBuf = new double[GamepadSnapshot.LENGTH];

    /** Reads gamepad1 into {@code padBuf}; false when there is no gamepad or no data. */
    boolean readPad() {
        GamepadSource g = owner.gamepad();
        if (g == null) return false;
        try {
            return g.sample(1, padBuf) != null;
        } catch (Throwable e) {
            return false;
        }
    }

    boolean padButton(int bit) {
        return (((long) padBuf[GamepadSnapshot.BUTTONS]) & bit) != 0;
    }

    /** Robot-centric stick drive from gamepad1 into {@link #cmd} (left stick moves, right stick x turns). */
    void padDrive() {
        double f = -padBuf[GamepadSnapshot.LEFT_STICK_Y];
        double l = tank ? 0 : -padBuf[GamepadSnapshot.LEFT_STICK_X];
        double w = -padBuf[GamepadSnapshot.RIGHT_STICK_X];
        drive(f, l, w);
    }
}
