// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The drive side of the tuning engine (DRIVE-TUNING-SPEC §3.5, §4.3): builds one {@link TestProcedure} per drive test
 * kind over a {@link DriveIO}, and answers the drive {@code testApply}, {@code testRead}, and {@code testRebuild}
 * commands through {@link TargetAccess} and {@link FollowerBridge}. The runner ({@code KineticTestRunner}) owns the
 * guards that are the same for every test (STOP, heartbeat, hold-to-run, its own time cap, and the {@code PowerGuard});
 * the procedures here add the drive guards (time caps on every phase, geofence, overrun and drift, NaN readings, and the
 * power cap) and never wait on a condition that may never come. Fitting happens in the app; the robot only drives,
 * guards, and streams. Internal: not a team API. Java 8, no lambdas.
 *
 * <p>Families (package-private): {@code DriveSetupTests} (IMU, DIRECTIONS, PUSH_FORWARD, PUSH_LATERAL, SPIN_OFFSETS,
 * OTOS, ODOMETRY_CHECK, LOCALIZATION, and OCTOQUAD, Phase 3), {@code DriveRampTests} (RAMP_FORWARD, RAMP_LATERAL,
 * RAMP_ANGULAR), {@code DriveCoastTests} (VMAX, DECEL, HEADING_BRAKE, HEADING_ID, BRAKE, TRANSLATIONAL_ID),
 * {@code DriveFollowTests} (FF_CHECK, FEEDBACK, VALIDATE), and {@code DriveLoopTests} (PREDICTIVE_BRAKE, PIDF_LOOP, and
 * CENTRIPETAL, Phase 2: Pedro Pathing 2.x).
 *
 * <p><b>Motor order.</b> Mecanum: {@code fl, fr, bl, br} (the {@code KineticMecanum} order). Tank: the left side's
 * motors (or groups) first, then the right side's, half and half. A positive power drives that wheel forward.
 * Directions: x forward, y left, heading counter-clockwise positive.
 *
 * <p><b>Samples.</b> Each test declares its columns at start (up to 32): {@code t} (seconds since the start),
 * {@code phase}, the test's own columns, {@code p0..} (the powers sent), {@code vbatt}, {@code x, y, h} (pose, project
 * frame, inches and radians), {@code vx, vy, w} (robot-frame velocity), {@code pos0.., vel0..} (wheel ticks and
 * ticks/s), {@code gx, gy, gz} (IMU rad/s), and {@code pod0.., podv0..}; lower groups are left out when the row would
 * pass 32. {@code Proc.row(double[])} copies the newest row.
 *
 * <p><b>Restore.</b> {@code start} calls {@link DriveIO#prepareForTest()}; the end of a test (done, fault, or
 * {@code stopOutputs}) zeroes the motors and calls {@link DriveIO#restore()} exactly once.
 *
 * <p><b>Solo runs</b> (SOLO-TESTING-SPEC §5 Phase C; only when the testStart params carry {@code run}, which the app
 * sends to a robot with {@code hello.features.soloRun}): the base procedure adds the robot-side solo rules for every
 * drive test, so the ramp and loop families get them too. Without {@code run} nothing below applies.
 * <ul>
 *   <li>Each procedure reports its power, pose speed, and turn rate to the runner's {@link KineticTestGuard}
 *       ({@link KineticTestRunner.GuardFeed}), which stops a stall or a frozen localizer (0.3 power for 0.75 s under
 *       1 in/s); the ramps start the count after the first motion. DIRECTIONS (wheels off the floor on blocks) and a
 *       team follower's run (its power is unknown) report no power.</li>
 *   <li>Wheel encoders that move more than {@code MOVED_TICKS} in 0.75 s while the pose moves under 0.5 in and 2° stop
 *       the run (the frozen-localizer rule for a team follower's run too); DIRECTIONS and hand tests are exempt.</li>
 *   <li>A latched powered run (not held, not by hand) needs a pose, except IMU, DIRECTIONS, and RAMP_ANGULAR.</li>
 *   <li>The team's output cap ({@code Kinetic.tuning.maxPower}, 0.6 by default) caps every power the test sends; the
 *       hold loops (PIDF_LOOP translational and heading) and Confirm Hold default to 0.5 when the app sends no cap, and
 *       stop past 18 in or 90° from the start (the hands-on fence).</li>
 *   <li>A loop test (FF_CHECK, FEEDBACK, PIDF_LOOP, CENTRIPETAL, LOCALIZATION) ends at {@code run.loopS}; on runs over
 *       30 s a person presses A at least every 30 s (10 s of grace after the prompt), or the run ends.</li>
 *   <li>VMAX, DECEL, BRAKE, and HEADING_BRAKE wait for A before every trial (motors at zero; the wait does not count
 *       toward the test's own time cap; 30 s without A ends the test).</li>
 *   <li>X, B, or BACK on either gamepad stops the run (also read here, behind the runner's guard). Only a person's
 *       gamepad confirms: input from a Kinetic virtual gamepad counts as a stop only.</li>
 *   <li>After a result, A keeps it ({@code review: "keep"}); X stops the run with {@code review: "again"}; B or BACK
 *       stops it with {@code review: "discard"}; with no answer in 20 s the result stands with no review. Not on held
 *       runs ({@code run.attend} "hold"), where the person is at the laptop.</li>
 * </ul>
 * None of this allocates per loop (a stop message is built once, when the run stops), and none of it acts in
 * competition mode (a solo run stops).
 */
public final class DriveTests {
    /**
     * Test kinds this robot runs (protocol.ts {@code DriveTestKind}): Phase 1, then the Phase 2 Pedro 2.x kinds, then
     * the Phase 3 OctoQuad calibration.
     */
    public static final List<String> KINDS = Collections.unmodifiableList(Arrays.asList(
            "IMU", "DIRECTIONS", "PUSH_FORWARD", "PUSH_LATERAL", "SPIN_OFFSETS", "OTOS",
            "RAMP_FORWARD", "RAMP_LATERAL", "RAMP_ANGULAR",
            "VMAX", "DECEL", "HEADING_BRAKE", "HEADING_ID", "BRAKE", "TRANSLATIONAL_ID",
            "FF_CHECK", "FEEDBACK", "ODOMETRY_CHECK", "LOCALIZATION", "VALIDATE",
            "PREDICTIVE_BRAKE", "PIDF_LOOP", "CENTRIPETAL", "OCTOQUAD"));
    /** Reserved names (a later phase): refused with a message. None today. */
    public static final List<String> RESERVED = Collections.unmodifiableList(Arrays.<String>asList());

    private final DriveIO io;
    private final GamepadSource gamepad;
    private Proc active;
    private Object follower;

    /** Tests over {@code io} with no gamepad (LOCALIZATION and the FF_CHECK reposition then refuse). */
    public DriveTests(DriveIO io) {
        this(io, null);
    }

    /** Tests over {@code io}; {@code gamepad} (gamepad1, may be null) drives LOCALIZATION and the FF_CHECK reposition. */
    public DriveTests(DriveIO io, GamepadSource gamepad) {
        if (io == null) throw new IllegalArgumentException("DriveTests needs a DriveIO");
        this.io = io;
        this.gamepad = gamepad;
    }

    public DriveIO io() {
        return io;
    }

    /** True for a kind this robot runs. */
    public static boolean isKind(String kind) {
        return kind != null && KINDS.contains(kind);
    }

    /** True while a procedure this object built is started and not finished or stopped. */
    public synchronized boolean busy() {
        return active != null && active.isActive();
    }

    /** The team follower or drive from the last {@link #rebuild}, or null. */
    public synchronized Object follower() {
        return follower;
    }

    /**
     * A new procedure for {@code kind}. Throws with a readable message for an unknown or reserved kind, or while
     * another drive test is still running.
     */
    synchronized TestProcedure create(String kind) throws Exception {
        if (kind == null || kind.length() == 0) throw new IllegalArgumentException("No drive test was named.");
        if (busy()) throw new IllegalStateException("A drive test is already running: stop it first.");
        Proc p;
        if ("IMU".equals(kind)) p = new DriveSetupTests.Imu(this);
        else if ("DIRECTIONS".equals(kind)) p = new DriveSetupTests.Directions(this);
        else if ("PUSH_FORWARD".equals(kind)) p = new DriveSetupTests.Push(this, kind, false);
        else if ("PUSH_LATERAL".equals(kind)) p = new DriveSetupTests.Push(this, kind, true);
        else if ("SPIN_OFFSETS".equals(kind)) p = new DriveSetupTests.SpinOffsets(this);
        else if ("OTOS".equals(kind)) p = new DriveSetupTests.Otos(this);
        else if ("ODOMETRY_CHECK".equals(kind)) p = new DriveSetupTests.OdometryCheck(this);
        else if ("LOCALIZATION".equals(kind)) p = new DriveSetupTests.Localization(this);
        else if ("OCTOQUAD".equals(kind)) p = new DriveSetupTests.OctoQuadPods(this);
        else if ("RAMP_FORWARD".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.FORWARD);
        else if ("RAMP_LATERAL".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.LATERAL);
        else if ("RAMP_ANGULAR".equals(kind)) p = new DriveRampTests.Ramp(this, kind, DriveRampTests.ANGULAR);
        else if ("VMAX".equals(kind)) p = new DriveCoastTests.Vmax(this);
        else if ("DECEL".equals(kind)) p = new DriveCoastTests.Decel(this);
        else if ("HEADING_BRAKE".equals(kind)) p = new DriveCoastTests.HeadingBrake(this);
        else if ("HEADING_ID".equals(kind)) p = new DriveCoastTests.HeadingId(this);
        else if ("BRAKE".equals(kind)) p = new DriveCoastTests.Brake(this);
        else if ("TRANSLATIONAL_ID".equals(kind)) p = new DriveCoastTests.TranslationalId(this);
        else if ("FF_CHECK".equals(kind)) p = new DriveFollowTests.FfCheck(this);
        else if ("FEEDBACK".equals(kind)) p = new DriveFollowTests.ByFollower(this, kind); // params.follower picks
        else if ("VALIDATE".equals(kind)) p = new DriveFollowTests.ByFollower(this, kind); // kinetic or the team's
        else if ("PREDICTIVE_BRAKE".equals(kind)) p = new DriveLoopTests.PredictiveBrake(this);
        else if ("PIDF_LOOP".equals(kind)) p = new DriveLoopTests.PidfLoop(this);
        else if ("CENTRIPETAL".equals(kind)) p = new DriveLoopTests.Centripetal(this);
        else if (RESERVED.contains(kind)) {
            throw new IllegalArgumentException(kind + " is not built into this version of Kinetic yet: update Kinetic "
                    + "on the robot when a version with it is out.");
        } else {
            throw new IllegalArgumentException("\"" + kind + "\" is not a drive test.");
        }
        active = p;
        return p;
    }

    /**
     * {@code testApply}: sets one target-map value live and reads it back. {@code target} is
     * {@code {id, path, kind, applies, valid: {min, max}}}. Returns {@code {target, before, after, readBack, applies,
     * error}}. Refused (error set, nothing changed) while a drive test runs. Never throws.
     */
    public Map<String, Object> apply(Map<String, Object> target, Object value) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        String path = Json.str(t, "path");
        String kind = Json.str(t, "kind");
        if (busy()) {
            return answer(t, null, null, null, applies(t, kind), "Stop the running test before applying a value.");
        }
        double[][] valid = valid(t.get("valid"));
        TargetAccess.Result r = TargetAccess.apply(path, kind, value, valid[0], valid[1]);
        return answer(t, r.before, r.after, r.readBack, applies(t, r.applies), r.error);
    }

    /** {@code testRead}: reads one target-map value ({@code before = after = readBack}). Never throws. */
    public Map<String, Object> read(Map<String, Object> target) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        TargetAccess.Result r = TargetAccess.read(Json.str(t, "path"), Json.str(t, "kind"));
        return answer(t, r.readBack, r.readBack, r.readBack, applies(t, r.applies), r.error);
    }

    /**
     * {@code testRebuild}: builds the team's follower or drive again with {@link FollowerBridge#create} so values
     * marked {@code rebuild} take effect, and binds it as the {@code follower} root for {@link TargetAccess} setters.
     * Returns {@code {factory, ok, className, error}}. Refused while a test runs. Never throws.
     */
    public Map<String, Object> rebuild(String factory, Object hardwareMap) {
        if (busy()) {
            return Json.obj("factory", factory, "ok", false, "className", null, "error",
                    "Stop the running test before rebuilding the drive.");
        }
        String[] err = new String[1];
        Object made = FollowerBridge.create(factory, hardwareMap, err);
        if (made == null) {
            return Json.obj("factory", factory, "ok", false, "className", null, "error", err[0]);
        }
        synchronized (this) {
            follower = made;
        }
        TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, made);
        return Json.obj("factory", factory, "ok", true, "className", made.getClass().getName(), "error", null);
    }

    /**
     * Stops the running drive test now: zeroes the drive motors directly (never only through a team follower) and
     * restores the test's motor and localizer settings. Never throws.
     */
    public void stopNow() {
        Proc p;
        synchronized (this) {
            p = active;
        }
        FollowerBridge.stopDirect(io);
        if (p != null) p.stopOutputs();
    }

    GamepadSource gamepad() {
        return gamepad;
    }

    private static String applies(Map<String, Object> t, String fallback) {
        String a = Json.str(t, "applies");
        if ("immediate".equals(a) || "nextInit".equals(a) || "rebuild".equals(a) || "deploy".equals(a)) return a;
        return fallback;
    }

    private static Map<String, Object> answer(Map<String, Object> target, Object before, Object after, Object readBack,
            String applies, String error) {
        return Json.obj("target", target, "before", before, "after", after, "readBack", readBack, "applies", applies,
                "error", error);
    }

    /** {@code valid: {min, max}} (numbers, or arrays per component) to {min[], max[]}; null = no bound. */
    @SuppressWarnings("unchecked")
    static double[][] valid(Object v) {
        double[][] out = new double[2][];
        if (!(v instanceof Map)) return out;
        Map<String, Object> m = (Map<String, Object>) v;
        out[0] = bounds(m.get("min"));
        out[1] = bounds(m.get("max"));
        return out;
    }

    private static double[] bounds(Object o) {
        if (o instanceof Number) return new double[]{((Number) o).doubleValue()};
        if (o instanceof List) {
            List<?> l = (List<?>) o;
            double[] d = new double[l.size()];
            for (int i = 0; i < d.length; i++) {
                Object e = l.get(i);
                d[i] = e instanceof Number ? ((Number) e).doubleValue() : Double.NaN;
            }
            return d;
        }
        return null;
    }

    // ------------------------------------------------------------------------------------------------ params

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Map<String, Object> m, String k) {
        Object o = m == null ? null : m.get(k);
        return o instanceof Map ? (Map<String, Object>) o : Collections.<String, Object>emptyMap();
    }

    static double num(Map<String, Object> m, String k, double def) {
        Object o = m == null ? null : m.get(k);
        if (!(o instanceof Number)) return def;
        double d = ((Number) o).doubleValue();
        return Double.isNaN(d) || Double.isInfinite(d) ? def : d;
    }

    static boolean bool(Map<String, Object> m, String k, boolean def) {
        Object o = m == null ? null : m.get(k);
        return o instanceof Boolean ? (Boolean) o : def;
    }

    static String str(Map<String, Object> m, String k, String def) {
        Object o = m == null ? null : m.get(k);
        return o instanceof String ? (String) o : def;
    }

    /** A list of finite numbers, or {@code def} when absent; throws with a message for a bad entry. */
    static double[] nums(Map<String, Object> m, String k, double[] def) {
        Object o = m == null ? null : m.get(k);
        if (!(o instanceof List)) return def;
        List<?> l = (List<?>) o;
        if (l.isEmpty()) return def;
        double[] d = new double[l.size()];
        for (int i = 0; i < d.length; i++) {
            Object e = l.get(i);
            double v = e instanceof Number ? ((Number) e).doubleValue() : Double.NaN;
            if (Double.isNaN(v) || Double.isInfinite(v)) {
                throw new IllegalArgumentException(k + " must be a list of numbers.");
            }
            d[i] = v;
        }
        return d;
    }

    /** Tank when {@code params.motors} has {@code left}/{@code right}; else mecanum when the IO has 4 motors. */
    static boolean isTank(Map<String, Object> params, int motorCount) {
        Map<String, Object> motors = obj(params, "motors");
        if (motors.containsKey("left") || motors.containsKey("right")) return true;
        if (motors.containsKey("fl") || motors.containsKey("fr")) return false;
        return motorCount != 4;
    }

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /** Angle wrapped to (-pi, pi]. */
    static double wrap(double a) {
        if (!finite(a)) return a;
        double r = a % (2 * Math.PI);
        if (r > Math.PI) r -= 2 * Math.PI;
        if (r <= -Math.PI) r += 2 * Math.PI;
        return r;
    }

    /** Whole inches or degrees for a message. */
    static String round(double v) {
        return finite(v) ? String.valueOf(Math.round(v)) : "?";
    }

    // ------------------------------------------------------------------------------------------------ base procedure

    /**
     * Shared per-loop machinery for every drive test: reads, guards, power cap, sample row, restore, and result. A
     * family class sets {@link #cmd} in {@link #tick()} and returns RUNNING, DONE, or FAULT.
     */
    abstract static class Proc implements TestProcedure, KineticTestRunner.GuardFeed {
        static final int FENCE_NONE = 0, FENCE_X = 1, FENCE_Y = 2, FENCE_RADIAL = 3;
        // solo rules (SOLO-TESTING-SPEC §5 Phase C)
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
        static final int MAX_COLUMNS = 32;
        static final int MAX_PODS = 4;
        static final int BATTERY_EVERY = 5;
        /** Motion detection for hand tests. */
        static final double STILL_TICKS = 4, MOVED_TICKS = 200, STILL_IN = 0.1, MOVED_IN = 2, STILL_RAD = 0.01,
                MOVED_RAD = 0.35;

        final DriveTests owner;
        final DriveIO io;
        final String kind;
        final int n;
        boolean tank;
        Map<String, Object> params = Collections.emptyMap();

        // readings, refreshed every step (no allocation per loop)
        final double[] pos, vel, cmd, out, zeros, pos0, lastPos;
        final double[] pose = new double[3], rv = new double[3], imu = new double[3], v3 = new double[3];
        final double[] podPos = new double[MAX_PODS], podVel = new double[MAX_PODS], pod0 = new double[MAX_PODS],
                lastPod = new double[MAX_PODS];
        boolean hasPose, hasVel, hasImu;
        int podCount;
        double vbatt = Double.NaN, vStart = Double.NaN;
        int loops;
        private final double[] prevPose = new double[3];
        private boolean havePrev;
        private double prevT;

        // start pose and heading tracking
        final double[] start = new double[3], lastMovePose = new double[3];
        double turned;
        private double lastH;
        private boolean haveH;

        // timing (seconds since start)
        long t0;
        double t, phaseT0;
        int phase, trial;

        // limits
        double powerCap, timeoutS, distanceIn, crossIn, headingLimitRad;
        boolean brakeDefault;
        private int brakeNow = -1;
        int fence = FENCE_NONE;
        final double[] fenceOrigin = new double[3];

        // motion tracking for hand tests
        boolean moved;
        double lastMoveT;

        // life cycle
        int state = RUNNING;
        boolean started, prepared, restored, stopped;
        String message;
        private Map<String, Object> result;

        // samples
        String[] columns = new String[0];
        private int[] sources = new int[0];
        double[] row = new double[0];
        boolean rowFresh;
        final double[] extra = new double[8];

        // solo run (params.run): see the class comment; everything below stays idle without it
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

        Proc(DriveTests owner, String kind) {
            this.owner = owner;
            this.io = owner.io;
            this.kind = kind;
            int c = io.motorCount();
            this.n = c < 0 ? 0 : c;
            pos = new double[n];
            vel = new double[n];
            cmd = new double[n];
            out = new double[n];
            zeros = new double[n];
            pos0 = new double[n];
            lastPos = new double[n];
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

        /** Names of this test's own columns (at most 8), written from {@link #extra}. */
        String[] extraColumns() {
            return null;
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
         * tests (pushes and hand spins) keep the motors at zero and need no hold (DRIVE-TUNING-SPEC §9). Public so that
         * {@code TestProcedure} can declare it.
         */
        public boolean powered() {
            return true;
        }

        synchronized boolean isActive() {
            return started && state == RUNNING;
        }

        // ---------------------------------------------------------------- solo rules (SOLO-TESTING-SPEC §5 Phase C)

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

        /** Displacement from {@code o} along o's forward axis (in). */
        double fwdFrom(double[] o) {
            double dx = pose[0] - o[0], dy = pose[1] - o[1];
            return dx * Math.cos(o[2]) + dy * Math.sin(o[2]);
        }

        /** Displacement from {@code o} along o's left axis (in). */
        double leftFrom(double[] o) {
            double dx = pose[0] - o[0], dy = pose[1] - o[1];
            return -dx * Math.sin(o[2]) + dy * Math.cos(o[2]);
        }

        /** Arms the geofence from the current pose. */
        void fenceFrom(int kindOfFence) {
            fence = kindOfFence;
            System.arraycopy(pose, 0, fenceOrigin, 0, 3);
        }

        /** Robot-frame speed along the test axis: x (0), y (1), or omega (2); NaN when unknown. */
        double speed(int axis) {
            return v3[axis];
        }

        /** Snapshot of the pose and readings as a result entry {dx, dy, dh, wheels[], pods[]} relative to {@code o}. */
        Map<String, Object> delta(double[] o, double h0, double[] wheels0, double[] pods0) {
            Map<String, Object> m = Json.obj("dx", hasPose ? fwdFrom(o) : Double.NaN,
                    "dy", hasPose ? leftFrom(o) : Double.NaN, "dh", turned - h0);
            double[] w = new double[n];
            for (int i = 0; i < n; i++) w[i] = pos[i] - wheels0[i];
            m.put("wheels", w);
            double[] pd = new double[podCount];
            for (int i = 0; i < podCount; i++) pd[i] = podPos[i] - pods0[i];
            m.put("pods", pd);
            return m;
        }

        double[] wheelSnapshot() {
            return pos.clone();
        }

        double[] podSnapshot() {
            return podPos.clone();
        }

        /** Seconds since the last motion (hand tests); {@link #moved} says whether the robot moved at all. */
        double stillFor() {
            return t - lastMoveT;
        }

        // ---------------------------------------------------------------- internals

        void sense() {
            io.wheelPositions(pos);
            io.wheelVelocities(vel);
            hasPose = io.pose(pose) && finite(pose[0]) && finite(pose[1]) && finite(pose[2]);
            hasVel = io.robotVelocity(rv) && finite(rv[0]) && finite(rv[1]) && finite(rv[2]);
            hasImu = io.imuRates(imu) && finite(imu[0]) && finite(imu[1]) && finite(imu[2]);
            int pc = io.pods(podPos, podVel);
            podCount = pc < 0 ? 0 : Math.min(pc, MAX_PODS);
            if (loops % BATTERY_EVERY == 0 || !finite(vbatt)) {
                double v = io.batteryVolts();
                if (finite(v)) {
                    vbatt = v;
                    if (!finite(vStart)) vStart = v;
                }
            }
            // robot-frame velocity: the localizer's, else the pose's finite difference
            if (hasVel) {
                System.arraycopy(rv, 0, v3, 0, 3);
            } else if (hasPose && havePrev) {
                if (t > prevT) {
                    double dt = t - prevT;
                    double dx = (pose[0] - prevPose[0]) / dt, dy = (pose[1] - prevPose[1]) / dt;
                    double c = Math.cos(pose[2]), s = Math.sin(pose[2]);
                    v3[0] = dx * c + dy * s;
                    v3[1] = -dx * s + dy * c;
                    v3[2] = wrap(pose[2] - prevPose[2]) / dt;
                } else if (!finite(v3[0])) {
                    v3[0] = v3[1] = v3[2] = 0; // no time has passed since the first pose: at rest
                }
            } else {
                v3[0] = v3[1] = v3[2] = Double.NaN;
            }
            if (!hasVel && hasImu) v3[2] = imu[2];
            if (hasPose) {
                System.arraycopy(pose, 0, prevPose, 0, 3);
                havePrev = true;
                prevT = t;
                if (!haveH) {
                    lastH = pose[2];
                    haveH = true;
                }
                turned += wrap(pose[2] - lastH);
                lastH = pose[2];
            }
        }

        private void trackMotion() {
            boolean change = false;
            for (int i = 0; i < n; i++) {
                if (finite(pos[i]) && finite(lastPos[i]) && Math.abs(pos[i] - lastPos[i]) > STILL_TICKS) change = true;
                if (finite(pos[i]) && finite(pos0[i]) && Math.abs(pos[i] - pos0[i]) > MOVED_TICKS) moved = true;
            }
            for (int i = 0; i < podCount; i++) {
                if (finite(podPos[i]) && finite(lastPod[i]) && Math.abs(podPos[i] - lastPod[i]) > STILL_TICKS) {
                    change = true;
                }
                if (finite(podPos[i]) && finite(pod0[i]) && Math.abs(podPos[i] - pod0[i]) > MOVED_TICKS) moved = true;
            }
            if (hasPose) {
                if (Math.hypot(pose[0] - lastMovePose[0], pose[1] - lastMovePose[1]) > STILL_IN
                        || Math.abs(wrap(pose[2] - lastMovePose[2])) > STILL_RAD) {
                    change = true;
                }
                if (Math.hypot(pose[0] - start[0], pose[1] - start[1]) > MOVED_IN || Math.abs(turned) > MOVED_RAD) {
                    moved = true;
                }
            }
            if (change) {
                lastMoveT = t;
                System.arraycopy(pos, 0, lastPos, 0, n);
                System.arraycopy(podPos, 0, lastPod, 0, MAX_PODS);
                System.arraycopy(pose, 0, lastMovePose, 0, 3);
            }
        }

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

        // ---------------------------------------------------------------- columns

        private static final int S_T = 1, S_PHASE = 2, S_EXTRA = 3, S_P = 4, S_VB = 5, S_POSE = 6, S_RV = 7, S_POS = 8,
                S_VEL = 9, S_IMU = 10, S_POD = 11, S_PODV = 12;

        private void buildColumns() {
            List<String> names = new ArrayList<String>();
            List<Integer> src = new ArrayList<Integer>();
            add(names, src, new String[]{"t", "phase"}, new int[]{S_T << 8, S_PHASE << 8});
            String[] ex = extraColumns();
            if (ex != null) {
                int k = Math.min(ex.length, extra.length);
                String[] e = new String[k];
                int[] s = new int[k];
                for (int i = 0; i < k; i++) {
                    e[i] = ex[i];
                    s[i] = (S_EXTRA << 8) | i;
                }
                add(names, src, e, s);
            }
            add(names, src, indexed("p", n), codes(S_P, n));
            add(names, src, new String[]{"vbatt"}, new int[]{S_VB << 8});
            add(names, src, new String[]{"x", "y", "h"}, codes(S_POSE, 3));
            add(names, src, new String[]{"vx", "vy", "w"}, codes(S_RV, 3));
            add(names, src, indexed("pos", n), codes(S_POS, n));
            add(names, src, indexed("vel", n), codes(S_VEL, n));
            add(names, src, new String[]{"gx", "gy", "gz"}, codes(S_IMU, 3));
            add(names, src, indexed("pod", podCount), codes(S_POD, podCount));
            add(names, src, indexed("podv", podCount), codes(S_PODV, podCount));
            columns = names.toArray(new String[0]);
            sources = new int[src.size()];
            for (int i = 0; i < sources.length; i++) sources[i] = src.get(i);
            row = new double[columns.length];
        }

        private static void add(List<String> names, List<Integer> src, String[] group, int[] codes) {
            if (group.length == 0 || names.size() + group.length > MAX_COLUMNS) return;
            for (int i = 0; i < group.length; i++) {
                names.add(group[i]);
                src.add(codes[i]);
            }
        }

        private static String[] indexed(String prefix, int count) {
            String[] s = new String[count];
            for (int i = 0; i < count; i++) s[i] = prefix + i;
            return s;
        }

        private static int[] codes(int group, int count) {
            int[] c = new int[count];
            for (int i = 0; i < count; i++) c[i] = (group << 8) | i;
            return c;
        }

        private void fillRow() {
            for (int c = 0; c < sources.length; c++) {
                int g = sources[c] >> 8, i = sources[c] & 0xff;
                double v;
                switch (g) {
                    case S_T: v = t; break;
                    case S_PHASE: v = phase; break;
                    case S_EXTRA: v = extra[i]; break;
                    case S_P: v = out[i]; break;
                    case S_VB: v = vbatt; break;
                    case S_POSE: v = hasPose ? pose[i] : Double.NaN; break;
                    case S_RV: v = v3[i]; break;
                    case S_POS: v = pos[i]; break;
                    case S_VEL: v = vel[i]; break;
                    case S_IMU: v = hasImu ? imu[i] : Double.NaN; break;
                    case S_POD: v = i < podCount ? podPos[i] : Double.NaN; break;
                    case S_PODV: v = i < podCount ? podVel[i] : Double.NaN; break;
                    default: v = Double.NaN;
                }
                row[c] = v;
            }
            rowFresh = true;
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
}
