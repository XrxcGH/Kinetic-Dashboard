// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticRoles;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The mechanism side of the tuning engine (MECHANISM-TOOLS-SPEC §3.6, §4.5, §8.2): builds one {@link TestProcedure} per
 * mechanism test kind over a {@link TuneIO}, and answers the mechanism {@code testApply} and {@code testRead} commands
 * (live gains for SETPOINT RUN). The runner ({@code KineticTestRunner.forMechanism}) owns the guards that are the same for
 * every test (STOP, heartbeat, hold-to-run, its own time cap, the {@code PowerGuard}, the battery block, and the
 * non-finite power guard on the {@link TuneIO}); the procedures here add the mechanism guards (power cap, soft limits and
 * the limit switch, stall, tracking, a time cap on every test, and a NaN check on every computed power) and never wait on
 * a condition that may never come. Fitting happens in the app; HOLD PROBE's kG and kS are computed here. Internal: not a
 * team API. Java 8, no lambdas.
 *
 * <p><b>Kinds</b>: SWEEP, JOG, NUDGE, HOLD_PROBE, RAMP, STEP, SETPOINT_RUN, and CHECKS (Phase 1), and the flywheel and
 * roller tests MAX_SPEED, EXERCISE, BURST, and COAST (Phase 2, §3.6 and §4.7). None is reserved now.
 *
 * <p><b>Params</b> ({@code testStart.params}): the mechanism's {@code kinetic} object as {@code kinetic.project.json}
 * stores it (§3.8), with test limits merged into {@code limits}:
 * <ul>
 *   <li>{@code type}: lift, arm, turret, flywheel, roller, or servo (servo: CHECKS only); {@code name}: the mechanism
 *       name (live gains and published topics use it).</li>
 *   <li>{@code motors}: {@code [{name, direction: "FORWARD"|"REVERSE", encoder?, follower?}]}, channel 0 first;
 *       {@code limitSwitch} (a digital device name) and {@code limitSwitchEnd} ({@code "min"} default, or
 *       {@code "max"}).</li>
 *   <li>{@code units}, {@code ticksPerUnit}; {@code calibration: {zeroTicks, topTicks, encoderSign, horizontalTicks}}
 *       (raw encoder ticks); {@code limits: {min, max}} (soft limits in units from Zero), {@code limits.powerCap}
 *       (default 0.4; NUDGE at most 0.35, JOG at most 0.2), {@code limits.timeoutS}, and the runner's
 *       {@code limits.currentCheck} and {@code limits.currentLimitA}.</li>
 *   <li>{@code gravity} (NONE, STATIC, COSINE; default by type), {@code gains: {kP, kI, kD, kS, kV, kA, kG}} (volts per
 *       unit; {@code kCos} is accepted for kG), {@code profile: {maxVelocity, maxAcceleration}}, {@code homing}
 *       (limitSwitch, stall, zeroHere), {@code servo} and {@code servoRange: {min, max}}, and {@code applies}
 *       ({@code "immediate"} default, or {@code "nextInit"}) for the apply answers.</li>
 *   <li>Phase 2: {@code bangBang} (the team's flywheel runs bang-bang control, for CHECKS), {@code onBlocks} (the
 *       student confirmed "on blocks or into a net", for MAX_SPEED and BURST), and BURST's {@code feeder} (a motor,
 *       bound as the last channel, or a servo) and {@code shotCounter}.</li>
 *   <li>Per kind: see each class (for example {@code direction}, {@code power}, {@code voltsPerS}, {@code volts},
 *       {@code setpoints}, {@code checks}).</li>
 * </ul>
 * {@link #channels} turns params into the device {@link Channels} the OpMode (or the simulator) binds a {@link TuneIO}
 * over: motors in the order given, the limit switch as digital channel 0.
 *
 * <p><b>Positions.</b> Inside a test, positions are "up ticks": {@code (raw − zeroTicks) × encoderSign}, so up (or
 * forward) is positive and Zero is 0; without a calibration, Zero is the reading at the start and the sign is +1 (or the
 * calibration's {@code encoderSign} when only that is given, for flywheels). A positive power moves the mechanism up
 * when the motor directions are right (the Check step confirms them).
 *
 * <p><b>Samples.</b> Every mechanism test streams the eight columns {@link #COLUMNS}: {@code tNanos} (since the start,
 * taken right after the reads), {@code power} (the largest power sent this loop, signed), {@code batteryVolts},
 * {@code appliedVolts} (power × battery), {@code position} and {@code velocity} (the encoder motor's raw ticks and
 * ticks/s), and {@code aux1} (the phase) and {@code aux2} (per kind: the second encoder, the limit switch, the commanded
 * volts, or the reference), so a test keeps 12,000 rows.
 *
 * <p><b>Restore.</b> {@code start} calls {@link TuneIO#prepareForTest} on every motor (RUN_WITHOUT_ENCODER, BRAKE, the
 * params' directions); the end of a test (done, fault, or {@code stopOutputs}) zeroes the motors and calls
 * {@link TuneIO#restore} exactly once.
 *
 * <p><b>Solo runs</b> (SOLO-TESTING-SPEC §5 Phase C, lane solo-c2b; only when the testStart params carry {@code run},
 * which the app sends to a robot with {@code hello.features.soloRun}). Without {@code run} nothing below applies.
 * <ul>
 *   <li>Each procedure reports its power and encoder speed to the runner's {@link KineticTestGuard}
 *       ({@link KineticTestRunner.GuardFeed}), which stops a stall: 0.3 power or more for 0.75 s while the encoder
 *       turns slower than 2% of the motor's top speed. The power reported is the power beyond the gravity hold, and only
 *       while the test's own stall rule is armed (commanded motion, not stopped by a soft limit or the limit switch), so
 *       holding a lift or arm still, and the searches for where motion starts (HOLD PROBE, the slow start of RAMP), never
 *       read as a stall.</li>
 *   <li>The top speed (encoder ticks/s at the encoder motor) is {@code limits.topTps} when the app sends it, else the
 *       typed motor's {@code physics.motorOther} free speed times its counts per turn, else the robot configuration's
 *       motor type ({@link #ratedSpeeds(RatedSpeeds)}, set by the tuning OpMode). A test that drives motors without
 *       one is refused ({@link #REFUSED_TOP_SPEED}).</li>
 *   <li>Max speed (the full-power test) waits for a person's A before it spins, and its prompt names the power; the
 *       wait does not count toward its time cap, and 30 s without A ends the test. Not on held runs.</li>
 *   <li>After a result, A keeps it ({@code review: "keep"}), X stops the run with {@code review: "again"}, and B or
 *       BACK with {@code review: "discard"}; with no answer in 20 s the result stands with no review. Only on runs
 *       started to stand back or walk up, never for SWEEP, JOG, or SETPOINT RUN (their people are at the laptop or
 *       using A for something else).</li>
 *   <li>X, B, or BACK on either gamepad stops the run (the runner's guard, and read here too). Only a person's gamepad
 *       confirms: input from a Kinetic virtual gamepad counts as a stop only.</li>
 *   <li>SWEEP reads no gamepad at all: in Calibrate, gamepad A marks Zero, Top, and Horizontal in the app.</li>
 * </ul>
 * None of this allocates per loop, and none of it acts in competition mode (a solo run stops).
 */
public final class MechanismTests {
    /** Test kinds this robot runs: Phase 1, then the Phase 2 flywheel and roller tests. */
    public static final List<String> KINDS = Collections.unmodifiableList(Arrays.asList(
            "SWEEP", "JOG", "NUDGE", "HOLD_PROBE", "RAMP", "STEP", "SETPOINT_RUN", "CHECKS",
            "MAX_SPEED", "EXERCISE", "BURST", "COAST"));
    /** Reserved names, refused with a message: none now (Phase 2 moved MAX_SPEED, EXERCISE, BURST, and COAST to KINDS). */
    public static final List<String> RESERVED = Collections.unmodifiableList(Arrays.<String>asList());
    /** The sample columns of every mechanism test (MECHANISM-TOOLS-SPEC §3.6). */
    static final String[] COLUMNS = {"tNanos", "power", "batteryVolts", "appliedVolts", "position", "velocity", "aux1",
        "aux2"};
    /** Check ids of CHECKS, in run order (MECHANISM-TOOLS-SPEC §4.5): Phase 1, then the Phase 2 ids at the end. */
    public static final List<String> CHECK_IDS = Collections.unmodifiableList(Arrays.asList(
            "runMode", "encoderAlive", "direction", "followerDirection", "followerAgreement", "softLimits", "stall",
            "homing", "servo", "zeroPowerFloat", "countedVsFed"));

    // ---------------------------------------------------------------- stall-homing contract (generated home() uses it)

    /** Homing drives toward the bottom (or the switch) at this many volts. */
    public static final double HOME_VOLTS = 1.5;
    /** Stall homing: stopped when |velocity| is at most this (ticks/s, one hub velocity step)... */
    public static final double HOME_STALL_TPS = 20;
    /** ...for this long (s). */
    public static final double HOME_STALL_S = 0.3;
    /**
     * Homing gives up after at least this long (s). A tall or slow mechanism gets longer (see {@link #homeTimeoutS}):
     * the travel at the speed it reached, times {@link #HOME_TRAVEL_MARGIN}, plus {@link #HOME_STALL_S}, never past
     * {@link #HOME_TIMEOUT_MAX_S}.
     */
    public static final double HOME_TIMEOUT_S = 3.0;
    /** The longest homing ever waits (s), however tall or slow the mechanism. */
    public static final double HOME_TIMEOUT_MAX_S = 10.0;
    /** How much longer than the full travel at the measured speed homing waits for a stop or the switch. */
    public static final double HOME_TRAVEL_MARGIN = 1.5;

    /**
     * How long homing waits (s) before it gives up: {@link #HOME_TIMEOUT_S}, or for a tall or slow mechanism the full
     * calibrated travel (ticks) at the fastest speed homing has reached so far (|ticks/s|), times
     * {@link #HOME_TRAVEL_MARGIN}, plus {@link #HOME_STALL_S}, capped at {@link #HOME_TIMEOUT_MAX_S}. Until it moves
     * faster than {@link #HOME_STALL_TPS} (or without a calibration) the wait is {@link #HOME_TIMEOUT_S}. The generated
     * {@code home()} uses the same rule.
     */
    public static double homeTimeoutS(double travelTicks, double peakTps) {
        double speed = Math.abs(peakTps);
        if (!(travelTicks > 0) || Double.isInfinite(travelTicks) || !(speed > HOME_STALL_TPS)
                || Double.isInfinite(speed)) {
            return HOME_TIMEOUT_S;
        }
        double s = HOME_STALL_S + HOME_TRAVEL_MARGIN * travelTicks / speed;
        return Math.min(HOME_TIMEOUT_MAX_S, Math.max(HOME_TIMEOUT_S, s));
    }

    // ---------------------------------------------------------------- guards and test constants (§3.6, §8.2)

    /** NUDGE never goes above this power. */
    public static final double NUDGE_POWER_CAP = 0.35;
    /** JOG never goes above this power. */
    public static final double JOG_POWER_CAP = 0.2;
    /** Stall: |power − hold feedforward| above this... */
    public static final double STALL_POWER = 0.15;
    /** ...while |velocity| is below this (ticks/s)... */
    public static final double STALL_TPS = HOME_STALL_TPS;
    /** ...for this long (s) stops the test. */
    public static final double STALL_S = 0.3;
    /** Tracking: an error past the limit that keeps growing this long (s) stops the test... */
    public static final double TRACK_GROW_S = 0.5;
    /** ...as does a measured velocity opposing the reference's for this long (s). */
    public static final double TRACK_OPPOSE_S = 0.3;
    /** NUDGE ramps power at this rate (per s). */
    public static final double NUDGE_RAMP_PER_S = 0.5;
    /** NUDGE: the encoder must move this many ticks (or {@link #NUDGE_TRAVEL_FRAC} of travel, when larger). */
    public static final double NUDGE_TICKS = 20;
    public static final double NUDGE_TRAVEL_FRAC = 0.01;
    /** NUDGE never moves more than this fraction of travel in one run. */
    public static final double NUDGE_MAX_TRAVEL_FRAC = 0.05;
    /** Paired encoders disagree when their moves differ by more than this fraction of the move. */
    public static final double PAIR_DIVERGE_FRAC = 0.05;
    /** Gravity types record this long (s) of drift at zero power before a nudge. */
    public static final double DRIFT_S = 0.5;
    /** JOG's provisional window until Zero and Top are marked (± ticks around its center). */
    public static final double JOG_WINDOW_TICKS = 300;
    /** RAMP's default rate (V/s; FTC range 1 to 2). */
    public static final double RAMP_VOLTS_PER_S = 1.5;
    /** HOLD PROBE's default rate (V/s). */
    public static final double PROBE_VOLTS_PER_S = 1.0;
    /** STEP: the predicted travel in {@link #STEP_PREDICT_S} stays under this fraction of the distance to the limit. */
    public static final double STEP_TRAVEL_FRAC = 0.4;
    public static final double STEP_PREDICT_S = 0.5;
    /** Time cap (s) of a STEP on a mechanism with hard stops (lift, arm, turret). */
    public static final double HARD_STOP_STEP_TIMEOUT_S = 4;
    /** Soft limits taken from the calibration (no {@code limits.min/max}) sit this fraction of travel inside the ends. */
    public static final double SOFT_INSET_FRAC = 0.03;
    /** Default time cap of SWEEP (s), the longest default; the runner's backstop when params give none. */
    public static final double LONGEST_DEFAULT_TIMEOUT_S = 120;
    /** Battery read every this many loops. */
    static final int BATTERY_EVERY = 5;
    /** At most this many motors per mechanism. */
    static final int MAX_MOTORS = 8;
    static final double DEFAULT_BATTERY = 12.0;
    /** A full FTC battery's volts (sizes the time a volts ramp needs to reach the power cap). */
    static final double FULL_BATTERY_V = 14.0;

    // ---------------------------------------------------------------- flywheel and roller tests (§3.6 Phase 2, §4.7)

    /** MAX SPEED runs at most this long at full power (s); default {@link #MAX_SPEED_DEFAULT_S}. */
    public static final double MAX_SPEED_MAX_S = 5;
    public static final double MAX_SPEED_DEFAULT_S = 3;
    /** Steady speed: the speed changed by less than this fraction over {@link #STEADY_WINDOW_S}... */
    public static final double STEADY_FRAC = 0.01;
    /** ...measured over this window (s), and never before {@link #STEADY_MIN_S} (s) of spin-up. */
    public static final double STEADY_WINDOW_S = 0.3;
    public static final double STEADY_MIN_S = 0.5;
    /** After MAX SPEED, EXERCISE, and BURST the wheel coasts in FLOAT at zero power for at most this long (s)... */
    public static final double SPIN_DOWN_S = 3;
    /** ...or until it is below this fraction of its top speed. */
    public static final double SPIN_DOWN_FRAC = 0.1;
    /** BURST: the at-speed band is the target ± this fraction (default); a dip starts below the band. */
    public static final double BURST_BAND_FRAC = 0.05;
    /** BURST: at most this many game pieces per run. */
    public static final int BURST_MAX_BALLS = 20;
    /** BURST: the time cap past the spin-up and the feeds (§8.2: the ball count plus 3 s). */
    public static final double BURST_TAIL_S = 3;
    /** BURST: the wheel holds the band this long (s, default) before the first feed and after the last dip. */
    public static final double BURST_SETTLE_S = 0.5;
    /** BURST: a feeder pulse lasts this long (s, default). */
    public static final double FEED_PULSE_S = 0.25;
    /** Current alert (A) the Stall check's second signal sets when {@code limits.currentLimitA} is absent. */
    public static final double DEFAULT_ALERT_AMPS = PowerGuard.DEFAULT_MOTOR_AMPS;
    /** The current alert must be flagged on this many reads in a row (read every {@link #BATTERY_EVERY} loops). */
    static final int ALERT_READS = 2;

    // ---------------------------------------------------------------- solo rules (SOLO-TESTING-SPEC §5 Phase C)

    /** {@code limits.topTps}: the motor's top encoder speed (ticks/s at the encoder motor) for the solo stall rule. */
    public static final String TOP_TPS = "topTps";
    /** A solo run of a test that drives motors is refused without a top speed (see the class comment). */
    public static final String REFUSED_TOP_SPEED = "Not started: the stall check needs the motor's top speed. Pick "
            + "the motor model in Kinetic, or set the motor type in the robot's configuration.";

    /**
     * The rated top encoder speed of a configured motor: ticks/s at its encoder, from the robot configuration's motor
     * type, or NaN when unknown. The mechanism tuning OpMode sets one over its hardware map; the simulator sets none.
     */
    public interface RatedSpeeds {
        double ratedTicksPerSecond(String motor);
    }

    private static volatile RatedSpeeds ratedSpeeds;

    /**
     * Sets the source of rated motor speeds the solo stall rule falls back on ({@link RatedSpeeds}); null clears it. The
     * mechanism tuning OpMode sets it while it runs.
     */
    public static void ratedSpeeds(RatedSpeeds r) {
        ratedSpeeds = r;
    }

    /**
     * The top encoder speed (ticks/s) of {@code c}'s encoder motor for the solo stall rule, or NaN when unknown: the
     * app's {@code limits.topTps}, else the typed motor's free speed times its counts per output turn
     * ({@code physics.motorOther}), else the configured motor type ({@link #ratedSpeeds(RatedSpeeds)}).
     */
    static double topTps(Config c) {
        double t = num(c.limits, TOP_TPS, Double.NaN);
        if (t > 0 && finite(t)) return t;
        Map<String, Object> other = DriveTests.obj(DriveTests.obj(c.params, "physics"), "motorOther");
        double rpm = num(other, "freeRpm", Double.NaN), counts = num(other, "encoderCountsPerRev", Double.NaN);
        if (rpm > 0 && counts > 0) {
            double v = rpm * counts / 60;
            if (finite(v)) return v;
        }
        RatedSpeeds r = ratedSpeeds;
        if (r != null && c.motors.length > 0) {
            try {
                double v = r.ratedTicksPerSecond(c.motors[c.encoder]);
                if (v > 0 && finite(v)) return v;
            } catch (Throwable ignored) {
                // an unknown rating: the run is refused
            }
        }
        return Double.NaN;
    }

    // ---------------------------------------------------------------- devices

    /**
     * Opens the devices a test's params name. Implemented by the tuning OpMode (over the SDK's hardware map) and by the
     * simulator. Java 8, no default methods.
     */
    public interface Devices {
        /**
         * A {@link TuneIO} over these channels (motors in order, the limit switch as digital channel 0), driving and
         * reading each motor with {@link Channels#reversed} applied from {@link TuneIO#prepareForTest}. Throws with a
         * readable message when a device is missing ("No motor named liftLeft in the configuration.").
         */
        TuneIO bind(Channels channels) throws Exception;

        /** Monotonic time in nanoseconds (the same clock as the bound {@link TuneIO#nanoTime}). */
        long nanoTime();

        /** Battery volts, or NaN when unknown. */
        double batteryVolts();
    }

    /** The devices one test drives and reads, by channel (from {@link #channels}). */
    public static final class Channels {
        private final String[] motors;
        private final boolean[] reversed;
        private final boolean[] follower;
        private final int encoder;
        private final String limitSwitch;
        private final int feeder;
        private final String feederServo;

        Channels(String[] motors, boolean[] reversed, boolean[] follower, int encoder, String limitSwitch) {
            this(motors, reversed, follower, encoder, limitSwitch, -1, null);
        }

        Channels(String[] motors, boolean[] reversed, boolean[] follower, int encoder, String limitSwitch, int feeder,
                String feederServo) {
            this.motors = motors;
            this.reversed = reversed;
            this.follower = follower;
            this.encoder = encoder;
            this.limitSwitch = limitSwitch;
            this.feeder = feeder;
            this.feederServo = feederServo;
        }

        /**
         * The channel of BURST's feeder motor (the last motor channel, after the mechanism's own), or -1. A
         * {@link Devices} binds it like any motor.
         */
        public int feederChannel() {
            return feeder;
        }

        /** The name of BURST's feeder servo ({@link TuneIO.Extras#feederServo}), or null. */
        public String feederServo() {
            return feederServo;
        }

        public int motorCount() {
            return motors.length;
        }

        /** The configured name of motor channel {@code ch}. */
        public String motor(int ch) {
            return motors[ch];
        }

        /** True when the team's code runs this motor REVERSE (the test drives it the same way). */
        public boolean reversed(int ch) {
            return reversed[ch];
        }

        /** True for a motor driven with the leader's power. */
        public boolean follower(int ch) {
            return follower[ch];
        }

        /** The channel whose encoder measures the mechanism. */
        public int encoderChannel() {
            return encoder;
        }

        /** The limit switch's name (digital channel 0), or null. */
        public String limitSwitch() {
            return limitSwitch;
        }

        public int digitalCount() {
            return limitSwitch == null ? 0 : 1;
        }
    }

    /** The {@link Channels} for {@code params}; throws with a readable message for bad params. */
    public static Channels channels(Map<String, Object> params) {
        return Config.parse(params).channels();
    }

    /** The {@link TuneIO.Extras} of {@code io} (also behind the runner's guard, which guards only power), or null. */
    static TuneIO.Extras extras(TuneIO io) {
        TuneIO x = io instanceof KineticTestRunner.GuardedTuneIO ? ((KineticTestRunner.GuardedTuneIO) io).io : io;
        return x instanceof TuneIO.Extras ? (TuneIO.Extras) x : null;
    }

    /** Adds the names of the motors {@code params} names to {@code out} (for the power guard's current check). */
    public static void motorNames(Map<String, Object> params, List<String> out) {
        Object o = params == null ? null : params.get("motors");
        if (!(o instanceof List)) return;
        for (Object e : (List<?>) o) {
            Object name = e instanceof Map ? ((Map<?, ?>) e).get("name") : e;
            if (name instanceof String && !((String) name).isEmpty() && !out.contains(name)) out.add((String) name);
        }
    }

    /** True for a kind this robot runs ({@link #KINDS}). */
    public static boolean isKind(String kind) {
        return kind != null && KINDS.contains(kind);
    }

    // ---------------------------------------------------------------- the dispatcher

    private final Devices devices;
    private Proc active;
    private TuneIO lastIo;
    private int lastChannels;
    private final Map<String, KineticGains> gains = new HashMap<String, KineticGains>();
    private String lastName = "Mechanism";
    private String lastApplies = "immediate";

    /** Tests over {@code devices}. */
    public MechanismTests(Devices devices) {
        if (devices == null) throw new IllegalArgumentException("MechanismTests needs the mechanism devices");
        this.devices = devices;
    }

    /** True while a procedure this object built is started and not finished or stopped. */
    public synchronized boolean busy() {
        return active != null && active.isActive();
    }

    /**
     * A new procedure for {@code kind}. Throws with a readable message for an unknown or reserved kind, in competition
     * mode, or while another mechanism test is still running (the same test twice at once is refused).
     */
    synchronized TestProcedure create(String kind) throws Exception {
        if (kind == null || kind.length() == 0) throw new IllegalArgumentException("No mechanism test was named.");
        if (Kinetic.isCompetitionMode()) {
            throw new IllegalStateException("Mechanism tests do not run in competition mode.");
        }
        if (busy()) {
            throw new IllegalStateException("A " + active.kind + " test is already running: stop it first.");
        }
        Proc p;
        if ("SWEEP".equals(kind)) p = new Sweep(this);
        else if ("JOG".equals(kind)) p = new Jog(this);
        else if ("NUDGE".equals(kind)) p = new Nudge(this);
        else if ("HOLD_PROBE".equals(kind)) p = new HoldProbe(this);
        else if ("RAMP".equals(kind)) p = new Ramp(this);
        else if ("STEP".equals(kind)) p = new Step(this);
        else if ("SETPOINT_RUN".equals(kind)) p = new SetpointRun(this);
        else if ("CHECKS".equals(kind)) p = new Checks(this);
        else if ("MAX_SPEED".equals(kind)) p = new MaxSpeed(this);
        else if ("EXERCISE".equals(kind)) p = new Exercise(this);
        else if ("BURST".equals(kind)) p = new Burst(this);
        else if ("COAST".equals(kind)) p = new Coast(this);
        else if (RESERVED.contains(kind)) {
            throw new IllegalArgumentException(kind + " is not built into this version of Kinetic yet: update Kinetic "
                    + "on the robot when a version with it is out.");
        } else {
            throw new IllegalArgumentException("\"" + kind + "\" is not a mechanism test.");
        }
        active = p;
        return p;
    }

    /**
     * {@code testApply}: sets one value live and reads it back. A gain ({@code kP}, {@code kI}, {@code kD}, {@code kS},
     * {@code kV}, {@code kA}, {@code kG}, or {@code kCos}) named by the target's {@code id} or by a {@code topic} path
     * {@code "<mechanism>/kP"} goes to the session gains SETPOINT RUN uses, at once, also while it runs. Any other target
     * goes through {@link TargetAccess} like a drive value and is refused while a test runs. Returns
     * {@code {target, before, after, readBack, applies, error}}. Never throws.
     */
    public Map<String, Object> apply(Map<String, Object> target, Object value) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        try {
            String gain = gainId(t);
            if (gain == null) {
                if (busy()) {
                    return answer(t, null, null, null, applies(t, null),
                            "Stop the running test before applying a value.");
                }
                double[][] valid = DriveTests.valid(t.get("valid"));
                TargetAccess.Result r = TargetAccess.apply(Json.str(t, "path"), Json.str(t, "kind"), value, valid[0],
                        valid[1]);
                return answer(t, r.before, r.after, r.readBack, applies(t, r.applies), r.error);
            }
            double v = value instanceof Number ? ((Number) value).doubleValue() : Double.NaN;
            if (!TuneLimits.finite(v)) return answer(t, null, null, null, applies(t, null), gain + " must be a number.");
            double[][] valid = DriveTests.valid(t.get("valid"));
            if (valid[0] != null && valid[0].length > 0 && v < valid[0][0]) {
                return answer(t, null, null, null, applies(t, null), gain + " must be at least " + valid[0][0] + ".");
            }
            if (valid[1] != null && valid[1].length > 0 && v > valid[1][0]) {
                return answer(t, null, null, null, applies(t, null), gain + " must be at most " + valid[1][0] + ".");
            }
            KineticGains g = sessionGains(mechanismOf(t));
            double before;
            double after;
            synchronized (g) {
                before = gainValue(g, gain);
                setGain(g, gain, v);
                after = gainValue(g, gain);
            }
            return answer(t, before, v, after, applies(t, null), null);
        } catch (Throwable e) {
            return answer(t, null, null, null, applies(t, null), "The value could not be applied: " + e);
        }
    }

    /** {@code testRead}: reads one value ({@code before = after = readBack}). Never throws. */
    public Map<String, Object> read(Map<String, Object> target) {
        Map<String, Object> t = target == null ? Collections.<String, Object>emptyMap() : target;
        try {
            String gain = gainId(t);
            if (gain == null) {
                TargetAccess.Result r = TargetAccess.read(Json.str(t, "path"), Json.str(t, "kind"));
                return answer(t, r.readBack, r.readBack, r.readBack, applies(t, r.applies), r.error);
            }
            KineticGains g = sessionGains(mechanismOf(t));
            double v;
            synchronized (g) {
                v = gainValue(g, gain);
            }
            return answer(t, v, v, v, applies(t, null), null);
        } catch (Throwable e) {
            return answer(t, null, null, null, applies(t, null), "The value could not be read: " + e);
        }
    }

    /** Zeroes every motor of the last test directly (the runner's stop path). Never throws. */
    public void stopDirect() {
        TuneIO io;
        int n;
        synchronized (this) {
            io = lastIo;
            n = lastChannels;
        }
        if (io == null) return;
        for (int i = 0; i < n; i++) {
            try {
                io.setPower(i, 0);
            } catch (Throwable ignored) {
                // a broken IO must not stop the others
            }
        }
    }

    /** The session gains of mechanism {@code name} (SETPOINT RUN's live gains); created on first use. */
    synchronized KineticGains sessionGains(String name) {
        String n = name == null || name.isEmpty() ? lastName : name;
        KineticGains g = gains.get(n);
        if (g == null) {
            g = new KineticGains();
            gains.put(n, g);
        }
        return g;
    }

    TuneIO bind(Config c) throws Exception {
        Channels ch = c.channels();
        TuneIO io = devices.bind(ch);
        if (io == null) throw new IllegalStateException("The mechanism's devices could not be opened.");
        synchronized (this) {
            lastIo = io;
            lastChannels = ch.motorCount();
            lastName = c.name;
            lastApplies = c.applies;
        }
        return io;
    }

    /** What the last finished BURST of each mechanism fed and counted, for the Counted versus fed check. */
    static final class BurstRecord {
        final int fed, dips;
        final double counterDelta;
        final String counter;

        BurstRecord(int fed, int dips, double counterDelta, String counter) {
            this.fed = fed;
            this.dips = dips;
            this.counterDelta = counterDelta;
            this.counter = counter;
        }
    }

    private final Map<String, BurstRecord> bursts = new HashMap<String, BurstRecord>();

    synchronized void recordBurst(String name, BurstRecord r) {
        bursts.put(name, r);
    }

    synchronized BurstRecord lastBurst(String name) {
        return bursts.get(name);
    }

    static final String[] GAIN_IDS = {"kP", "kI", "kD", "kS", "kV", "kA", "kG", "kCos"};

    /** The gain a target names (kCos as kG), or null when it is not a session gain. */
    static String gainId(Map<String, Object> t) {
        String kind = Json.str(t, "kind");
        if (kind != null && !"topic".equals(kind) && !"gain".equals(kind)) return null;
        String id = Json.str(t, "id");
        String path = Json.str(t, "path");
        String last = path == null ? null : path.substring(path.lastIndexOf('/') + 1);
        for (String g : GAIN_IDS) {
            if (g.equals(last) || (path == null && g.equals(id))) return "kCos".equals(g) ? "kG" : g;
        }
        return null;
    }

    private String mechanismOf(Map<String, Object> t) {
        String path = Json.str(t, "path");
        int slash = path == null ? -1 : path.lastIndexOf('/');
        if (slash > 0) return path.substring(0, slash);
        synchronized (this) {
            return lastName;
        }
    }

    static double gainValue(KineticGains g, String id) {
        if ("kP".equals(id)) return g.kP();
        if ("kI".equals(id)) return g.kI();
        if ("kD".equals(id)) return g.kD();
        if ("kS".equals(id)) return g.kS();
        if ("kV".equals(id)) return g.kV();
        if ("kA".equals(id)) return g.kA();
        return g.kG();
    }

    static void setGain(KineticGains g, String id, double v) {
        g.set("kP".equals(id) ? v : g.kP(), "kI".equals(id) ? v : g.kI(), "kD".equals(id) ? v : g.kD(),
                "kS".equals(id) ? v : g.kS(), "kV".equals(id) ? v : g.kV(), "kA".equals(id) ? v : g.kA(),
                "kG".equals(id) ? v : g.kG());
    }

    private String applies(Map<String, Object> t, String fallback) {
        String a = Json.str(t, "applies");
        if ("immediate".equals(a) || "nextInit".equals(a) || "rebuild".equals(a) || "deploy".equals(a)) return a;
        if (fallback != null) return fallback;
        synchronized (this) {
            return lastApplies;
        }
    }

    private static Map<String, Object> answer(Map<String, Object> target, Object before, Object after, Object readBack,
            String applies, String error) {
        return Json.obj("target", target, "before", before, "after", after, "readBack", readBack, "applies", applies,
                "error", error);
    }

    // ================================================================================================ params

    /** One test's parsed params (see the class comment). Positions in up ticks unless named raw. */
    static final class Config {
        Map<String, Object> params = Collections.emptyMap();
        String type;
        String name = "Mechanism";
        KineticMechanismControl.Type controlType;
        KineticGains.Gravity gravity = KineticGains.Gravity.NONE;
        String[] motors = new String[0];
        boolean[] reversed = new boolean[0];
        boolean[] follower = new boolean[0];
        int encoder;
        String limitSwitch;
        boolean switchAtMax;
        String units = "ticks";
        double tpu = Double.NaN;
        boolean calibrated;
        double zero = Double.NaN, top = Double.NaN, sign = 1, horizontal = Double.NaN, travel = Double.NaN;
        boolean hasSoft, softFromCalibration;
        double softMin = Double.NaN, softMax = Double.NaN;
        Map<String, Object> limits = Collections.emptyMap();
        double timeoutS = Double.NaN;
        final KineticGains gains = new KineticGains();
        boolean hasGains;
        double maxVelocity = Double.NaN, maxAcceleration = Double.NaN;
        String homing;
        String servo;
        double servoMin = Double.NaN, servoMax = Double.NaN;
        String applies = "immediate";
        /** BURST's feeder ({@code params.feeder}): a motor (the last channel) or a servo, else (none, or kind hand) by hand. */
        String feederMotor, feederServo;
        boolean feederReversed;
        /** {@code params.bangBang} (or {@code gains.bangBang}): the team's flywheel runs bang-bang control. */
        boolean bangBang;
        /** {@code params.onBlocks}: the student confirmed "on blocks or into a net" (MAX SPEED, BURST). */
        boolean onBlocks;
        /** True when {@code limits.powerCap} was given (the mentor setting raises it). */
        boolean capGiven;
        /** Set by BURST before binding: only BURST opens the feeder. */
        boolean useFeeder;

        /**
         * The devices to bind: the mechanism's motors, then (BURST only, {@link #useFeeder}) the feeder motor as the
         * last channel and the feeder servo.
         */
        Channels channels() {
            if (!useFeeder || feederMotor == null) {
                return new Channels(motors.clone(), reversed.clone(), follower.clone(), encoder, limitSwitch, -1,
                        useFeeder ? feederServo : null);
            }
            int k = motors.length;
            String[] m = Arrays.copyOf(motors, k + 1);
            boolean[] r = Arrays.copyOf(reversed, k + 1);
            boolean[] f = Arrays.copyOf(follower, k + 1);
            m[k] = feederMotor;
            r[k] = feederReversed;
            return new Channels(m, r, f, encoder, limitSwitch, k, feederServo);
        }

        boolean spins() {
            return "flywheel".equals(type) || "roller".equals(type);
        }

        boolean positional() {
            return "lift".equals(type) || "arm".equals(type) || "turret".equals(type);
        }

        boolean hasMotors() {
            return motors.length > 0;
        }

        /** Mechanism units per radian (deg, rev), or NaN when the units are not an angle. */
        double unitsPerRadian() {
            if ("deg".equals(units)) return 180 / Math.PI;
            if ("rev".equals(units)) return 1 / (2 * Math.PI);
            return Double.NaN;
        }

        /** Ticks per radian of an arm, or NaN. */
        double ticksPerRadian() {
            return tpu * unitsPerRadian();
        }

        /** Horizontal in up ticks, or NaN. */
        double horizontalUp() {
            return calibrated && finite(horizontal) ? (horizontal - zero) * sign : Double.NaN;
        }

        /** Gravity volts at {@code pos} (up ticks) from the params' kG, or 0 when unknown. */
        double gravityVolts(double pos) {
            return gravityVolts(pos, gains.kG());
        }

        /** Gravity volts at {@code pos} (up ticks) for this {@code kg}. */
        double gravityVolts(double pos, double kg) {
            if (gravity == KineticGains.Gravity.NONE) return 0;
            if (gravity == KineticGains.Gravity.STATIC) return kg;
            double h = horizontalUp(), tpr = ticksPerRadian();
            if (!finite(h) || !finite(tpr) || tpr == 0 || !finite(pos)) return kg;
            return kg * Math.cos((pos - h) / tpr);
        }

        static Config parse(Map<String, Object> p) {
            Config c = new Config();
            c.params = p == null ? Collections.<String, Object>emptyMap() : p;
            String type = str(c.params, "type", null);
            type = type == null ? null : type.trim().toLowerCase(Locale.ROOT);
            if (type == null || !Arrays.asList("lift", "arm", "turret", "flywheel", "roller", "servo").contains(type)) {
                throw new IllegalArgumentException("params.type must name the mechanism type: lift, arm, turret, "
                        + "flywheel, roller, or servo.");
            }
            c.type = type;
            if (!"servo".equals(type)) c.controlType = KineticMechanismControl.Type.valueOf(type.toUpperCase(Locale.ROOT));
            String name = str(c.params, "name", null);
            if (name != null && !name.trim().isEmpty()) c.name = name.trim();

            // motors
            Object mo = c.params.get("motors");
            List<String> names = new ArrayList<String>();
            List<Boolean> rev = new ArrayList<Boolean>(), fol = new ArrayList<Boolean>();
            int enc = -1;
            if (mo instanceof List) {
                for (Object e : (List<?>) mo) {
                    Map<String, Object> m = e instanceof Map ? DriveTests.obj(Json.obj("m", e), "m")
                            : Json.obj("name", e instanceof String ? e : null);
                    String n = str(m, "name", null);
                    if (n == null || n.trim().isEmpty()) {
                        throw new IllegalArgumentException("Every motor in params.motors needs a name.");
                    }
                    n = n.trim();
                    if (names.contains(n)) throw new IllegalArgumentException("The motor " + n + " is listed twice.");
                    String dir = str(m, "direction", "FORWARD");
                    if (!"FORWARD".equals(dir) && !"REVERSE".equals(dir)) {
                        throw new IllegalArgumentException("The direction of " + n + " must be FORWARD or REVERSE.");
                    }
                    if (bool(m, "encoder", false) && enc < 0) enc = names.size();
                    names.add(n);
                    rev.add("REVERSE".equals(dir));
                    fol.add(bool(m, "follower", false));
                }
            } else if (mo != null) {
                throw new IllegalArgumentException("params.motors must be a list of motors.");
            }
            if (names.size() > MAX_MOTORS) {
                throw new IllegalArgumentException("A mechanism test drives at most " + MAX_MOTORS + " motors.");
            }
            if (!"servo".equals(type) && names.isEmpty()) {
                throw new IllegalArgumentException("A " + type + " test needs at least one motor in params.motors.");
            }
            c.motors = names.toArray(new String[0]);
            c.reversed = new boolean[names.size()];
            c.follower = new boolean[names.size()];
            int leader = -1;
            for (int i = 0; i < names.size(); i++) {
                c.reversed[i] = rev.get(i);
                c.follower[i] = fol.get(i);
                if (!c.follower[i] && leader < 0) leader = i;
            }
            c.encoder = enc >= 0 ? enc : Math.max(leader, 0);

            // gravity
            String grav = str(c.params, "gravity", str(DriveTests.obj(c.params, "gains"), "gravity", null));
            if (grav == null) {
                c.gravity = "lift".equals(type) ? KineticGains.Gravity.STATIC
                        : "arm".equals(type) ? KineticGains.Gravity.COSINE : KineticGains.Gravity.NONE;
            } else {
                try {
                    c.gravity = KineticGains.Gravity.valueOf(grav.trim().toUpperCase(Locale.ROOT));
                } catch (IllegalArgumentException e) {
                    throw new IllegalArgumentException("params.gravity must be NONE, STATIC, or COSINE.");
                }
            }

            // limit switch
            String sw = str(c.params, "limitSwitch", null);
            c.limitSwitch = sw == null || sw.trim().isEmpty() ? null : sw.trim();
            c.switchAtMax = "max".equals(str(c.params, "limitSwitchEnd", "min"));

            // units and calibration
            String u = str(c.params, "units", "ticks");
            c.units = u == null || u.trim().isEmpty() ? "ticks" : u.trim();
            double tpu = num(c.params, "ticksPerUnit", Double.NaN);
            c.tpu = "ticks".equals(c.units) ? 1 : tpu > 0 ? tpu : Double.NaN;
            Map<String, Object> cal = DriveTests.obj(c.params, "calibration");
            double z = num(cal, "zeroTicks", Double.NaN), t = num(cal, "topTicks", Double.NaN);
            double es = num(cal, "encoderSign", Double.NaN);
            if (finite(z) && finite(t)) {
                c.calibrated = true;
                c.zero = z;
                c.top = t;
                c.sign = finite(es) && es != 0 ? Math.signum(es) : t >= z ? 1 : -1;
                c.travel = (t - z) * c.sign;
                if (!(c.travel > 0)) {
                    throw new IllegalArgumentException("The calibration's Top must be past Zero in the direction of "
                            + "encoderSign: mark Zero and Top again.");
                }
                c.horizontal = num(cal, "horizontalTicks", Double.NaN);
            } else if (finite(es) && es != 0) {
                c.sign = Math.signum(es);
            }

            // limits
            c.limits = DriveTests.obj(c.params, "limits");
            TuneLimits.powerCap(c.limits, TuneLimits.DEFAULT_POWER_CAP); // throws for a bad cap
            c.timeoutS = num(c.limits, "timeoutS", Double.NaN);
            double lo = num(c.limits, "min", Double.NaN), hi = num(c.limits, "max", Double.NaN);
            if (c.positional() && (finite(lo) || finite(hi))) {
                if (!finite(lo) || !finite(hi)) {
                    throw new IllegalArgumentException("Soft limits need both limits.min and limits.max.");
                }
                if (!c.calibrated) {
                    throw new IllegalArgumentException("Calibrate first: soft limits are measured from Zero.");
                }
                if (!finite(c.tpu)) {
                    throw new IllegalArgumentException("Soft limits need ticksPerUnit to turn " + c.units
                            + " into encoder ticks.");
                }
                if (!(lo < hi)) throw new IllegalArgumentException("limits.min must be below limits.max.");
                c.hasSoft = true;
                c.softMin = lo * c.tpu;
                c.softMax = hi * c.tpu;
            } else if (c.positional() && c.calibrated) {
                c.hasSoft = true;
                c.softFromCalibration = true;
                c.softMin = SOFT_INSET_FRAC * c.travel;
                c.softMax = (1 - SOFT_INSET_FRAC) * c.travel;
            }

            // gains and profile
            Map<String, Object> g = DriveTests.obj(c.params, "gains");
            double kg = num(g, "kG", num(g, "kCos", 0));
            c.gains.set(num(g, "kP", 0), num(g, "kI", 0), num(g, "kD", 0), num(g, "kS", 0), num(g, "kV", 0),
                    num(g, "kA", 0), kg);
            c.gains.gravity(c.gravity);
            for (String k : GAIN_IDS) {
                if (num(g, k, 0) != 0) c.hasGains = true;
            }
            double hu = c.horizontalUp(), upr = c.unitsPerRadian();
            if (c.gravity == KineticGains.Gravity.COSINE && finite(hu) && finite(upr) && finite(c.tpu)) {
                c.gains.cosineZero(hu / c.tpu, upr);
            }
            Map<String, Object> prof = DriveTests.obj(c.params, "profile");
            c.maxVelocity = num(prof, "maxVelocity", Double.NaN);
            c.maxAcceleration = num(prof, "maxAcceleration", Double.NaN);

            // homing, servo, applies
            String h = str(c.params, "homing", null);
            c.homing = "limitSwitch".equals(h) || "stall".equals(h) || "zeroHere".equals(h) ? h : null;
            c.servo = str(c.params, "servo", null);
            Map<String, Object> sr = DriveTests.obj(c.params, "servoRange");
            c.servoMin = num(sr, "min", Double.NaN);
            c.servoMax = num(sr, "max", Double.NaN);
            String a = str(c.params, "applies", "immediate");
            if (!"immediate".equals(a) && !"nextInit".equals(a)) {
                throw new IllegalArgumentException("params.applies must be immediate or nextInit for a mechanism.");
            }
            c.applies = a;

            // Phase 2: feeder, bang-bang, on blocks, and the mentor's power cap
            c.capGiven = c.limits.get("powerCap") instanceof Number;
            c.bangBang = bool(c.params, "bangBang", bool(g, "bangBang", false));
            c.onBlocks = bool(c.params, "onBlocks", false);
            Map<String, Object> fd = DriveTests.obj(c.params, "feeder");
            String fk = fd.isEmpty() ? "hand" : str(fd, "kind", "motor");
            if (!"hand".equals(fk)) {
                String fn = str(fd, "name", null);
                fn = fn == null ? null : fn.trim();
                if (fn == null || fn.isEmpty()) throw new IllegalArgumentException("params.feeder needs the device's name.");
                if ("motor".equals(fk)) {
                    if (names.contains(fn)) {
                        throw new IllegalArgumentException("The feeder " + fn + " is also one of the mechanism's motors.");
                    }
                    String fdir = str(fd, "direction", "FORWARD");
                    if (!"FORWARD".equals(fdir) && !"REVERSE".equals(fdir)) {
                        throw new IllegalArgumentException("The feeder's direction must be FORWARD or REVERSE.");
                    }
                    c.feederMotor = fn;
                    c.feederReversed = "REVERSE".equals(fdir);
                } else if ("servo".equals(fk)) {
                    c.feederServo = fn;
                } else {
                    throw new IllegalArgumentException("params.feeder.kind must be motor, servo, or hand.");
                }
            }
            return c;
        }
    }

    // ================================================================================================ helpers

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    static double num(Map<String, Object> m, String k, double def) {
        return DriveTests.num(m, k, def);
    }

    static boolean bool(Map<String, Object> m, String k, boolean def) {
        return DriveTests.bool(m, k, def);
    }

    static String str(Map<String, Object> m, String k, String def) {
        return DriveTests.str(m, k, def);
    }

    static double clamp(double v, double lo, double hi) {
        return v < lo ? lo : v > hi ? hi : v;
    }

    static String fmt(double v, int decimals) {
        if (!finite(v)) return "?";
        return String.format(Locale.US, "%." + decimals + "f", v);
    }

    /** A number for a result: null when it is NaN or infinite. */
    static Double d(double v) {
        return finite(v) ? Double.valueOf(v) : null;
    }

    // ================================================================================================ base procedure

    /**
     * Shared per-loop machinery for every mechanism test: reads, guards, power cap, sample row, restore, and result. A
     * kind sets {@link #cmd} (per motor channel, power) in {@link #tick()} and returns RUNNING, DONE, or FAULT.
     */
    abstract static class Proc implements TestProcedure, KineticTestRunner.GuardFeed {
        final MechanismTests owner;
        final String kind;
        Map<String, Object> params = Collections.emptyMap();
        Config cfg;
        TuneIO io;
        int n;
        /** BURST's feeder motor channel (after the mechanism's motors), or -1. */
        int feedCh = -1;
        /** The IO's Phase 2 readings and settings, or null when it has none. */
        TuneIO.Extras ext;
        /** The Stall rule's second signal (§4.5, §8.2): the hub's current alert, set when {@code limits.currentCheck}. */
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

        // solo run (params.run): see the class comment; everything below stays idle without it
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

        Proc(MechanismTests owner, String kind) {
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
         * {@link MaxSpeed}, which spins a flywheel or roller in place (user decision 2026-12-14).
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

        /** True when a powered lift, arm, or turret needs soft limits before this test (§8.2). */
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

        /** A stall (§8.2) during commanded motion; default: the test stops with {@code msg}. */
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
                cfg = Config.parse(params);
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

        // ---------------------------------------------------------------- solo rules (SOLO-TESTING-SPEC §5 Phase C)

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

        /** True when a person newly pressed {@code key} (a {@link KineticTestGuard} key bit) on either gamepad this step. */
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
         * With {@code limits.currentCheck} on, sets each motor's hub current alert to {@code limits.currentLimitA}
         * (default {@link #DEFAULT_ALERT_AMPS}); {@link TuneIO#restore} puts the team's alerts back. Only Kinetic
         * Mechanism Tuning runs these tests, so the alert is set only there (DIAGNOSTICS-SPEC G2).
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
         * The stall rule (§8.2): a message when it trips, else null. With the current check on, the hub's current alert
         * is a second signal: flagged on {@link #ALERT_READS} reads in a row (read every {@link #BATTERY_EVERY} loops)
         * during commanded motion stops the test too.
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

    // ================================================================================================ shared moves

    /**
     * The nudge sequence (§3.6 NUDGE, §4.5): each motor alone (the others FLOAT), then all together; each run ramps
     * power from 0 at {@link #NUDGE_RAMP_PER_S} until the encoder moves past the threshold, at most the cap
     * ({@link #NUDGE_POWER_CAP}) and {@link #NUDGE_MAX_TRAVEL_FRAC} of travel. Gravity types first record
     * {@link #DRIFT_S} of drift at zero power and only nudge upward. The paired run stops when the encoders diverge past
     * {@link #PAIR_DIVERGE_FRAC} of the move. Each run's move (direction, encoder changes) is read when its ramp ends,
     * before the motors settle at zero power, so a lift or arm that back-drives while settling still reads the way the
     * power moved it.
     */
    static final class Nudger {
        static final int DRIFT = 0, RAMP = 1, SETTLE = 2, DONE_ = 3;
        static final double SETTLE_S = 0.4, AT_CAP_S = 0.5, DIVERGE_MIN_TICKS = 3;

        final Proc p;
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

        Nudger(Proc p, String sequence, double direction) {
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

    /**
     * Moves toward a target (up ticks) at about {@code speed} ticks/s by adjusting volts (no gains needed): HOLD PROBE's
     * moves between positions and the soft-limit check. Volts are capped at the power cap.
     *
     * <p>An arm's gravity volts change with the angle (kG times the cosine), faster than the speed loop follows: rising
     * toward vertical the volts that held it at the start push harder and harder, so a slow move speeds up (a simulated
     * 0.8 kg arm reached about eight times the soft-limit check's slow speed and coasted 15 ticks past the upper limit
     * once the guard cut the power; with the feedforward it arrives near the slow speed and stops within 2 ticks). With
     * {@link #followGravity} the volts also follow the cosine change each loop, so the speed loop only corrects for
     * friction. {@link #to} turns it off (HOLD PROBE's moves keep the plain speed loop).
     */
    static final class Creeper {
        final Proc p;
        double target, tol, speed, volts;
        /** kG at horizontal for the cosine feedforward, or NaN for none; the cosine at the last loop. */
        double gravityKg = Double.NaN, lastCos = Double.NaN;

        Creeper(Proc p) {
            this.p = p;
        }

        void to(double target, double tol, double speed) {
            this.target = target;
            this.tol = tol;
            this.speed = Math.max(speed, 1);
            gravityKg = Double.NaN;
            lastCos = Double.NaN;
        }

        /**
         * After {@link #to}: an arm (cosine gravity with a Horizontal mark) also changes its volts by
         * {@code kg} times the change in the cosine each loop. Anything else, or a {@code kg} that is not finite, keeps
         * the plain speed loop.
         */
        void followGravity(double kg) {
            gravityKg = p.cfg.gravity == KineticGains.Gravity.COSINE && finite(kg) && finite(cosAt(p.pos)) ? kg
                    : Double.NaN;
            lastCos = Double.NaN;
        }

        /** The cosine of the arm angle at {@code pos} (up ticks), or NaN without a Horizontal mark. */
        double cosAt(double pos) {
            double h = p.cfg.horizontalUp(), tpr = p.cfg.ticksPerRadian();
            if (!finite(h) || !finite(tpr) || tpr == 0 || !finite(pos)) return Double.NaN;
            return Math.cos((pos - h) / tpr);
        }

        /** One loop: sets every motor; true when within tolerance (volts then hold where they are). */
        boolean tick() {
            if (finite(gravityKg)) {
                double c = cosAt(p.pos);
                if (finite(c) && finite(lastCos)) volts += gravityKg * (c - lastCos);
                lastCos = c;
            }
            double err = target - p.pos;
            if (Math.abs(err) <= tol) {
                p.all(p.pw(volts));
                return true;
            }
            double vDes = Math.signum(err) * Math.min(speed, Math.max(speed * 0.25, Math.abs(err) * 2));
            double k = 3.0 / speed; // about 3 V/s of change when the speed is off by the full speed
            volts += clamp(k * (vDes - p.vel), -4, 4) * p.dt;
            double cv = p.capVolts();
            volts = clamp(volts, -cv, cv);
            p.all(p.pw(volts));
            return false;
        }
    }

    /**
     * Homing with the stall-homing contract (§3 L3 contract, the generated {@code home()}): toward the bottom at
     * {@link #HOME_VOLTS} until |velocity| ≤ {@link #HOME_STALL_TPS} for {@link #HOME_STALL_S} (stall), or until the
     * limit switch reads pressed (limitSwitch; a top switch adds kG for a lift); gives up after
     * {@link #homeTimeoutS} (at least {@link #HOME_TIMEOUT_S}; longer for a tall or slow mechanism, from the calibrated
     * travel and the fastest speed it reached, at most {@link #HOME_TIMEOUT_MAX_S}). Soft limits and the stall guard are
     * off while it runs.
     */
    static final class Homer {
        final Proc p;
        final boolean bySwitch;
        double startT, stillSince, peakTps;
        boolean done, ok, timedOut;
        double stopPos = Double.NaN;
        String message;

        Homer(Proc p, boolean bySwitch) {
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

        /** The wait before giving up now: {@link #homeTimeoutS} for the calibrated travel and the fastest speed yet. */
        double timeoutS() {
            return homeTimeoutS(p.cfg.travel, peakTps);
        }

        void finishGuards() {
            p.guardSoft = true;
            p.guardStall = true;
        }
    }

    // ================================================================================================ SWEEP

    /**
     * SWEEP: every motor FLOATs at zero power while the student moves the mechanism by hand between its stops; position
     * streams, and the app marks Zero, Top, and Horizontal from the samples. Unpowered (no hold-to-run). Ends when the
     * app stops it (a normal end) or after {@code limits.timeoutS} (default 120 s). aux2 = the limit switch (1 pressed,
     * 0 not, NaN none). Result: start, end, min, and max raw ticks, and where the switch first read pressed.
     */
    static final class Sweep extends Proc {
        double min = Double.NaN, max = Double.NaN, switchAt = Double.NaN;

        Sweep(MechanismTests o) {
            super(o, "SWEEP");
        }

        @Override
        public boolean powered() {
            return false;
        }

        @Override
        boolean soloRules() {
            return false; // no gate, no review, no gamepad read: in Calibrate, gamepad A marks in the app
        }

        @Override
        boolean floatAtStart() {
            return true;
        }

        @Override
        boolean needsSoftLimits() {
            return false;
        }

        @Override
        double defaultTimeoutS() {
            return LONGEST_DEFAULT_TIMEOUT_S;
        }

        @Override
        boolean stopIsDone() {
            return true;
        }

        @Override
        int onTimeout() {
            message = "The sweep time ran out.";
            return DONE;
        }

        @Override
        void begin() {
            min = max = raw;
        }

        @Override
        int tick() {
            phase = 1;
            if (raw < min) min = raw;
            if (raw > max) max = raw;
            aux2 = cfg.limitSwitch == null ? Double.NaN : sw ? 1 : 0;
            if (sw && !finite(switchAt)) switchAt = raw;
            return RUNNING;
        }

        @Override
        String phaseName() {
            return "move it by hand from stop to stop";
        }

        @Override
        void addProgress(Map<String, Object> m) {
            m.put("minTicks", min);
            m.put("maxTicks", max);
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("minTicks", d(min));
            r.put("maxTicks", d(max));
            r.put("rangeTicks", d(max - min));
            if (cfg.limitSwitch != null) r.put("switchPressedAtTicks", d(switchAt));
        }
    }

    // ================================================================================================ JOG

    /**
     * JOG ("can't move it by hand"): while the Run control is held, drives every motor at {@code power} (default and at
     * most 0.2) in {@code direction} (+1 up, -1 down), with the stall guard, inside a window: the calibrated soft limits,
     * or before calibration ± {@code windowTicks} (default 300) around {@code windowCenterTicks} (raw; default the
     * reading at the start). Ends at the window's edge; before the encoder sign is known, at whichever edge the reading
     * moves past. Result: the move and the encoder sign it showed.
     */
    static final class Jog extends Proc {
        double dir = 1, jogPower = JOG_POWER_CAP, window = JOG_WINDOW_TICKS;
        boolean atEdge, signKnown;

        Jog(MechanismTests o) {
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
         * True when the jog reached the window's edge. With the sign unknown: a jog that starts inside ends at either
         * edge; one that starts outside (after a jog that ended at an edge) ends when it moves {@link #NUDGE_TICKS}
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

    // ================================================================================================ NUDGE

    /**
     * NUDGE: the encoder-and-direction test (§3.6). Each motor alone, then all together ({@code sequence}: "alone",
     * "together", or "both", the default); gravity types record 0.5 s of drift and nudge upward only, others nudge in
     * {@code direction} (+1 default). The paired run stopping on divergence ends the test with a fault. aux2 = the
     * second encoder's raw ticks. Result: per run the motors, breakaway power, and moves; drift; encoder alive; and the
     * direction.
     */
    static final class Nudge extends Proc {
        Nudger nudger;

        Nudge(MechanismTests o) {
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
            nudger = new Nudger(this, str(params, "sequence", "both"), num(params, "direction", 1));
            nudger.begin();
        }

        @Override
        int tick() {
            int r = nudger.tick();
            phase = nudger.sub == Nudger.DRIFT ? 0 : nudger.run + 1;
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
            if (nudger.sub == Nudger.DRIFT) return "recording drift";
            if (nudger.done()) return "done";
            return nudger.together() ? "nudging together" : "nudging " + cfg.motors[nudger.runs[nudger.run][0]]
                    + " alone";
        }

        @Override
        void addResult(Map<String, Object> r) {
            if (nudger != null) nudger.addResult(r);
        }
    }

    // ================================================================================================ HOLD PROBE

    /**
     * HOLD PROBE (§3.6): at mid-travel (lift) or near horizontal (arm), raises open-loop volts until upward motion, then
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
    static final class HoldProbe extends Proc {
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
        Creeper creeper;

        HoldProbe(MechanismTests o) {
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
            creeper = new Creeper(this);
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

    // ================================================================================================ RAMP

    /**
     * RAMP (quasistatic, §3.6): volts ramp at {@code voltsPerS} (default 1.5; 0.25 to 4) forward to the power cap or until
     * the soft limit is near, coast 0.5 s, then the same in reverse ({@code reverse}, default true). aux1 = the phase
     * (1 forward, 2 coast, 3 reverse, 4 coast), aux2 = the commanded volts. The default time cap fits the ramps at
     * this rate (at least 10 s). Rows feed the app's fit.
     */
    static final class Ramp extends Proc {
        static final int FWD = 1, COAST1 = 2, REV = 3, COAST2 = 4;
        static final double COAST_S = 0.5;
        double rate = RAMP_VOLTS_PER_S, volts, startVoltsF = Double.NaN, startVoltsR = Double.NaN;
        double peakF, peakR, maxVoltsF, maxVoltsR;
        boolean reverse = true, movedOnce;
        String endF, endR;

        Ramp(MechanismTests o) {
            super(o, "RAMP");
        }

        @Override
        void parse() {
            rate = num(params, "voltsPerS", RAMP_VOLTS_PER_S);
            if (!(rate >= 0.25) || rate > 4) throw new IllegalArgumentException("voltsPerS must be 0.25 to 4.");
            reverse = bool(params, "reverse", true);
        }

        /**
         * Long enough for each ramp to reach the power cap on a full battery (14 V) plus its coast, and never under
         * the 10 s default: at 1 V/s and the 0.4 cap, a forward and reverse ramp needs about 12 s.
         */
        @Override
        double defaultTimeoutS() {
            double one = cap * FULL_BATTERY_V / rate + COAST_S;
            return Math.min(LONGEST_DEFAULT_TIMEOUT_S, Math.max(TuneLimits.DEFAULT_TIME_CAP_S,
                    (reverse ? 2 : 1) * one + 1));
        }

        @Override
        void begin() {
            enter(FWD);
        }

        /** True when the soft limit in direction {@code dir} is close at this speed. */
        private boolean nearLimit(int dir) {
            if (!cfg.positional()) return false;
            double margin = Math.abs(vel) * 0.3 + ofTravel(0.02, 20, 5);
            return dir > 0 ? finite(hi) && pos + margin >= hi : finite(lo) && pos - margin <= lo;
        }

        @Override
        int tick() {
            if (phase == FWD || phase == REV) {
                int dir = phase == FWD ? 1 : -1;
                volts += rate * dt;
                String end = null;
                if (volts >= capVolts()) end = "power cap";
                else if (nearLimit(dir)) end = "soft limit";
                if (Math.abs(vel) > STALL_TPS) {
                    movedOnce = true;
                    if (dir > 0 && !finite(startVoltsF)) startVoltsF = volts;
                    if (dir < 0 && !finite(startVoltsR)) startVoltsR = volts;
                }
                if (dir > 0) {
                    peakF = Math.max(peakF, vel);
                    maxVoltsF = volts;
                } else {
                    peakR = Math.max(peakR, -vel);
                    maxVoltsR = volts;
                }
                if (end != null) {
                    if (dir > 0) endF = end;
                    else endR = end;
                    enter(dir > 0 ? COAST1 : COAST2);
                    volts = 0;
                    movedOnce = false;
                    return RUNNING;
                }
                all(pw(dir * volts));
                aux2 = dir * volts;
                motion = movedOnce; // a quasistatic ramp below breakaway is not a stall
                holdVolts = cfg.gravityVolts(pos);
                return RUNNING;
            }
            aux2 = 0;
            if (inPhase() >= COAST_S) {
                if (phase == COAST1 && reverse) {
                    enter(REV);
                    return RUNNING;
                }
                return DONE;
            }
            return RUNNING;
        }

        @Override
        String phaseName() {
            return phase == FWD ? "ramping forward" : phase == REV ? "ramping in reverse" : "coasting";
        }

        @Override
        void addProgress(Map<String, Object> m) {
            m.put("volts", phase == REV ? -volts : volts);
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("voltsPerS", rate);
            r.put("forward", Json.obj("breakawayVolts", d(startVoltsF), "maxVolts", maxVoltsF, "peakTps", peakF,
                    "ended", endF));
            if (reverse) {
                r.put("reverse", Json.obj("breakawayVolts", d(startVoltsR), "maxVolts", maxVoltsR, "peakTps", peakR,
                        "ended", endR));
            }
        }
    }

    // ================================================================================================ STEP

    /**
     * STEP (dynamic, §3.6): constant {@code volts} (default 2 V for a lift, arm, or turret, 4 V for a flywheel or roller;
     * at most 4 V and 6 V) in {@code direction} for {@code durationS} (default 1 s, 2 s spinning), then 0.5 s of coast.
     * On a lift, arm, or turret the volts are lowered so the predicted 0.5 s travel (from the params' kS, kV, and kG)
     * stays under 40% of the distance to the soft limit, and the step ends early near the limit. Time cap 4 s on
     * mechanisms with hard stops (the step and its coast must fit inside it). aux2 = the commanded volts.
     */
    static final class Step extends Proc {
        static final int STEP = 1, COAST = 2;
        static final double COAST_S = 0.5;
        double volts, dir = 1, durationS, requested, peak;
        boolean reduced, endedAtLimit;

        Step(MechanismTests o) {
            super(o, "STEP");
        }

        @Override
        double defaultTimeoutS() {
            if (cfg.positional()) return HARD_STOP_STEP_TIMEOUT_S;
            return Math.max(TuneLimits.DEFAULT_TIME_CAP_S, durationS + COAST_S + 1);
        }

        @Override
        void parse() {
            double maxV = cfg.spins() ? 6 : 4;
            requested = num(params, "volts", cfg.spins() ? 4 : 2);
            if (!(requested > 0) || requested > maxV) {
                throw new IllegalArgumentException("volts must be above 0 and at most " + fmt(maxV, 0) + " V for a "
                        + cfg.type + ".");
            }
            dir = num(params, "direction", 1) < 0 ? -1 : 1;
            durationS = num(params, "durationS", cfg.spins() ? 2 : 1);
            if (!(durationS >= 0.1) || durationS > 10) throw new IllegalArgumentException("durationS must be 0.1 to 10.");
        }

        @Override
        void begin() {
            if (durationS + COAST_S >= timeoutS) {
                throw new IllegalArgumentException("durationS (" + fmt(durationS, 1) + " s) and the " + fmt(COAST_S, 1)
                        + " s coast must fit inside the " + fmt(timeoutS, 0) + " s time cap: shorten the step.");
            }
            volts = requested;
            if (cfg.positional()) {
                double dist = dir > 0 ? hi - pos : pos - lo;
                if (!(dist > ofTravel(0.02, 20, 5))) {
                    throw new IllegalStateException("The " + cfg.type + " is already at its " + (dir > 0 ? "upper"
                            : "lower") + " soft limit: move it away first.");
                }
                double kv = cfg.gains.kV(), ks = cfg.gains.kS();
                if (kv > 0 && finite(cfg.tpu)) {
                    double kvTicks = kv / cfg.tpu; // V per tick/s
                    double grav = dir * cfg.gravityVolts(pos);
                    double allowed = STEP_TRAVEL_FRAC * dist / STEP_PREDICT_S; // ticks/s
                    double maxVolts = ks + grav + kvTicks * allowed;
                    if (volts > maxVolts) {
                        volts = Math.max(maxVolts, 0.1);
                        reduced = true;
                        message = "The step was lowered to " + fmt(volts, 2) + " V so the predicted travel in "
                                + fmt(STEP_PREDICT_S, 1) + " s stays under 40% of the distance to the soft limit.";
                    }
                }
            }
            volts = Math.min(volts, capVolts());
            enter(STEP);
        }

        @Override
        int tick() {
            if (phase == STEP) {
                peak = Math.max(peak, dir * vel);
                double margin = Math.abs(vel) * 0.15 + ofTravel(0.01, 10, 5);
                boolean near = cfg.positional() && (dir > 0 ? pos + margin >= hi : pos - margin <= lo);
                if (near) endedAtLimit = true;
                if (near || inPhase() >= durationS) {
                    enter(COAST);
                    aux2 = 0;
                    return RUNNING;
                }
                all(pw(dir * volts));
                aux2 = dir * volts;
                motion = true;
                holdVolts = cfg.gravityVolts(pos);
                return RUNNING;
            }
            aux2 = 0;
            return inPhase() >= COAST_S ? DONE : RUNNING;
        }

        @Override
        String phaseName() {
            return phase == STEP ? "stepping at " + fmt(volts, 1) + " V" : "coasting";
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("volts", volts);
            r.put("requestedVolts", requested);
            r.put("direction", dir);
            r.put("reduced", reduced);
            r.put("endedAtLimit", endedAtLimit);
            r.put("peakTps", peak);
        }
    }

    // ================================================================================================ SETPOINT RUN

    /**
     * SETPOINT RUN (§3.6): closed loop through a {@link KineticMechanismControl} with the live session gains (the
     * params' {@code gains} at the start, then every {@code testApply}), robot-timed: each of {@code setpoints} (units;
     * units/s for a flywheel or roller; or one {@code setpoint}) until at target, then {@code holdS} (default 1 s).
     * {@code tolerance} (units; default 1% of travel, or 5% of the speed). Tracking guard (§8.2): stops when
     * |reference − measured| passes max(3 × the starting error, max(10% of the move, 3 × tolerance)) and keeps growing
     * for 0.5 s, or the measured velocity opposes the reference's for 0.3 s. aux1 = the setpoint index, aux2 = the
     * reference (raw ticks, or raw ticks/s). Result per setpoint: time to target, overshoot, and final error.
     */
    static final class SetpointRun extends Proc {
        static final double MOVE_TIMEOUT_S = 5;
        double[] setpoints;
        double holdS = 1, tolerance;
        int idx = -1;
        KineticMechanismControl control;
        KineticGains gains;
        double moveStart, e0, overSince = Double.NaN, overErr, opposeSince = Double.NaN, lastRef = Double.NaN;
        double reachedAt = Double.NaN, overshoot, segmentT0;
        final List<Object> stats = new ArrayList<Object>();

        SetpointRun(MechanismTests o) {
            super(o, "SETPOINT_RUN");
        }

        @Override
        boolean reviewed() {
            return false; // a live-tuning run: the person edits the gains at the laptop between passes
        }

        @Override
        double defaultTimeoutS() {
            double per = (setpoints == null ? 1 : setpoints.length) * (holdS + 3);
            return Math.min(60, Math.max(TuneLimits.DEFAULT_TIME_CAP_S, per));
        }

        @Override
        void parse() {
            setpoints = DriveTests.nums(params, "setpoints", null);
            if (setpoints == null) {
                double s = num(params, "setpoint", Double.NaN);
                if (!finite(s)) throw new IllegalArgumentException("SETPOINT_RUN needs setpoint or setpoints.");
                setpoints = new double[] {s};
            }
            if (setpoints.length > 20) throw new IllegalArgumentException("At most 20 setpoints per run.");
            holdS = num(params, "holdS", 1);
            if (!(holdS >= 0.2) || holdS > 10) throw new IllegalArgumentException("holdS must be 0.2 to 10.");
            if (!finite(cfg.tpu)) {
                throw new IllegalArgumentException("SETPOINT_RUN needs ticksPerUnit to turn " + cfg.units
                        + " into encoder ticks.");
            }
            double tr = finite(cfg.travel) ? cfg.travel / cfg.tpu : Double.NaN;
            double defTol = cfg.spins() ? Double.NaN : finite(tr) ? 0.01 * tr : 1;
            tolerance = num(params, "tolerance", defTol);
            if (finite(tolerance) && !(tolerance > 0)) throw new IllegalArgumentException("tolerance must be above 0.");
            if (cfg.positional() && cfg.hasSoft) {
                for (double s : setpoints) {
                    if (s * cfg.tpu < cfg.softMin - 1e-9 || s * cfg.tpu > cfg.softMax + 1e-9) {
                        throw new IllegalArgumentException("The setpoint " + s + " " + cfg.units + " is outside the "
                                + "soft limits.");
                    }
                }
            }
        }

        @Override
        void begin() {
            gains = owner.sessionGains(cfg.name);
            synchronized (gains) {
                if (cfg.hasGains) {
                    Config c = cfg;
                    gains.set(c.gains.kP(), c.gains.kI(), c.gains.kD(), c.gains.kS(), c.gains.kV(), c.gains.kA(),
                            c.gains.kG());
                }
                gains.gravity(cfg.gravity);
                double hu = cfg.horizontalUp(), upr = cfg.unitsPerRadian();
                if (finite(hu) && finite(upr)) gains.cosineZero(hu / cfg.tpu, upr);
            }
            control = new KineticMechanismControl(cfg.name, cfg.controlType).units(cfg.units).ticksPerUnit(cfg.tpu)
                    .maxPower(cap).useGains(gains);
            if (finite(tolerance)) control.tolerance(tolerance);
            if (cfg.positional() && cfg.hasSoft) control.softLimits(lo / cfg.tpu, hi / cfg.tpu);
            if (cfg.positional() && cfg.maxVelocity > 0 && cfg.maxAcceleration > 0) {
                control.profile(cfg.maxVelocity, cfg.maxAcceleration);
            }
            next();
        }

        private void next() {
            idx++;
            if (idx >= setpoints.length) return;
            double sp = setpoints[idx];
            if (cfg.spins()) {
                control.velocity(sp);
                if (!finite(tolerance)) control.tolerance(Math.max(0.05 * Math.abs(sp), 1));
            } else {
                control.goTo(sp);
            }
            moveStart = cfg.spins() ? vel / cfg.tpu : pos / cfg.tpu;
            e0 = Double.NaN;
            overSince = Double.NaN;
            opposeSince = Double.NaN;
            lastRef = Double.NaN;
            reachedAt = Double.NaN;
            overshoot = 0;
            segmentT0 = t;
            enter(1 + idx);
        }

        private double tol() {
            return finite(tolerance) ? tolerance : Math.max(0.05 * Math.abs(setpoints[idx]), 1);
        }

        @Override
        int tick() {
            if (idx >= setpoints.length) return DONE;
            control.limitForward(sw && cfg.switchAtMax).limitReverse(sw && !cfg.switchAtMax);
            double p;
            synchronized (gains) {
                p = control.update(pos, vel, batt(), dt);
            }
            all(p);
            double sp = setpoints[idx];
            double ref = control.setpoint();
            double measured = cfg.spins() ? control.velocity() : control.position();
            aux2 = finite(ref) ? (cfg.spins() ? ref * cfg.tpu * sign : zero + ref * cfg.tpu * sign) : Double.NaN;
            double err = finite(ref) ? ref - measured : 0;
            if (!finite(e0)) e0 = Math.abs(err);
            double move = Math.abs(sp - moveStart);
            double tl = tol();
            boolean moving = Math.abs(sp - ref) > tl || Math.abs(err) > Math.max(3 * tl, 0.1 * move);
            motion = moving && cfg.positional();
            synchronized (gains) {
                holdVolts = cfg.gravityVolts(pos, gains.kG());
            }

            // tracking guard
            if (cfg.positional()) {
                double limit = Math.max(3 * e0, Math.max(0.1 * move, 3 * tl));
                if (Math.abs(err) > limit) {
                    if (!finite(overSince)) {
                        overSince = t;
                        overErr = Math.abs(err);
                    } else if (t - overSince >= TRACK_GROW_S && Math.abs(err) > overErr) {
                        return fail("The " + cfg.type + " is not following its setpoint: " + fmt(Math.abs(err), 2)
                                + " " + cfg.units + " behind and growing. Check the gains and the motor directions, and"
                                + " look for binding.");
                    }
                } else {
                    overSince = Double.NaN;
                }
            }
            double vRef = cfg.spins() ? sp : finite(lastRef) && dt > 0 ? (ref - lastRef) / dt : 0;
            lastRef = ref;
            double v = control.velocity();
            double noise = STALL_TPS / cfg.tpu;
            if (Math.abs(vRef) > noise && Math.abs(v) > noise && vRef * v < 0) {
                if (!finite(opposeSince)) opposeSince = t;
                if (t - opposeSince >= TRACK_OPPOSE_S) {
                    return fail("The " + cfg.type + " moves the opposite way from its setpoint: check the motor"
                            + " directions and the encoder sign (run CHECKS).");
                }
            } else {
                opposeSince = Double.NaN;
            }

            // step stats
            // past the setpoint in the direction of the move (a spin-down to a lower speed overshoots below it)
            double over = sp >= moveStart ? measured - sp : sp - measured;
            if (over > overshoot) overshoot = over;
            boolean at = control.atTarget() || (Math.abs(sp - measured) <= tl && Math.abs(sp - ref) <= tl);
            if (at && !finite(reachedAt)) reachedAt = t;
            if ((finite(reachedAt) && t - reachedAt >= holdS) || t - segmentT0 >= MOVE_TIMEOUT_S + holdS) {
                stats.add(Json.obj("setpoint", sp, "start", moveStart, "timeToTargetS", d(finite(reachedAt)
                        ? reachedAt - segmentT0 : Double.NaN), "overshoot", overshoot, "finalError", sp - measured,
                        "reached", finite(reachedAt)));
                next();
                if (idx >= setpoints.length) return DONE;
            }
            return RUNNING;
        }

        @Override
        String phaseName() {
            return idx < setpoints.length ? "going to " + fmt(setpoints[idx], 2) + " " + cfg.units
                    + (cfg.spins() ? "/s" : "") : "done";
        }

        @Override
        void addProgress(Map<String, Object> m) {
            if (control == null) return;
            m.put("setpoint", control.setpoint());
            m.put("measured", cfg.spins() ? control.velocity() : control.position());
            m.put("error", control.error());
            m.put("appliedVolts", control.appliedVolts());
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("units", cfg.units);
            r.put("steps", stats);
            if (gains != null) {
                synchronized (gains) {
                    r.put("gains", Json.obj("kP", gains.kP(), "kI", gains.kI(), "kD", gains.kD(), "kS", gains.kS(),
                            "kV", gains.kV(), "kA", gains.kA(), "kG", gains.kG()));
                }
            }
        }
    }

    // ================================================================================================ flywheel tests

    /**
     * Shared machinery of the flywheel and roller tests (§3.6 Phase 2, §4.7): FLOAT from the start (a spinning wheel
     * coasts instead of braking, and COAST and bang-bang need FLOAT, §3.6), the steady-speed detector, the closed loop
     * with the live session gains (EXERCISE, BURST), and the spin-down at zero power after the test. Speeds inside are
     * up ticks/s ({@link #vel}); params give them in units per second.
     */
    abstract static class SpinProc extends Proc {
        /** The steady detector keeps a speed every {@link #STEADY_WINDOW_S} / 3 s. */
        static final int STEADY_SLOTS = 4;
        private final double[] ring = new double[STEADY_SLOTS];
        private int ringN, ringAt;
        private double ringT = Double.NaN;
        double dir = 1, peak;
        KineticMechanismControl control;
        KineticGains gains;
        private double spinDownFrom;

        SpinProc(MechanismTests o, String kind) {
            super(o, kind);
        }

        /**
         * The test's name as the app's card shows it, for messages (the kind stays the protocol id): Burst, Max speed,
         * Exercise, or Spin-down.
         */
        String shown() {
            if ("BURST".equals(kind)) return "Burst";
            if ("MAX_SPEED".equals(kind)) return "Max speed";
            if ("EXERCISE".equals(kind)) return "Exercise";
            if ("COAST".equals(kind)) return "Spin-down";
            return kind;
        }

        /** True for a flywheel-only test (EXERCISE, BURST); false for flywheels and rollers. */
        boolean flywheelOnly() {
            return false;
        }

        @Override
        void checkType() {
            boolean ok = flywheelOnly() ? "flywheel".equals(cfg.type) : cfg.spins();
            if (!ok) {
                throw new IllegalArgumentException(shown() + " runs on a flywheel" + (flywheelOnly() ? "" : " or a roller")
                        + "; this mechanism is a " + cfg.type + ".");
            }
        }

        @Override
        boolean needsSoftLimits() {
            return false;
        }

        @Override
        boolean floatAtStart() {
            return true;
        }

        /** MAX SPEED and BURST (§8.2): the mentor's power setting and "on blocks or into a net" confirmed. */
        void requireMentorAndBlocks() {
            if (!cfg.capGiven) {
                throw new IllegalArgumentException(shown() + " needs the mentor power setting (limits.powerCap): a mentor "
                        + "raises the power cap for this test.");
            }
            if (!cfg.onBlocks) {
                throw new IllegalArgumentException(shown() + " spins the " + cfg.type + " fast: put the robot on blocks or "
                        + "aim the " + cfg.type + " into a net, then confirm it (params.onBlocks).");
            }
        }

        /** {@code params.direction}: -1 spins backward, anything else forward. */
        void parseDirection() {
            dir = num(params, "direction", 1) < 0 ? -1 : 1;
        }

        /** EXERCISE and BURST hold speeds with the session gains: they need ticksPerUnit and kV or kP. */
        void requireGains() {
            if (!finite(cfg.tpu)) {
                throw new IllegalArgumentException(shown() + " needs ticksPerUnit to turn " + cfg.units
                        + " into encoder ticks.");
            }
            gains = owner.sessionGains(cfg.name);
            synchronized (gains) {
                if (cfg.hasGains) {
                    Config c = cfg;
                    gains.set(c.gains.kP(), c.gains.kI(), c.gains.kD(), c.gains.kS(), c.gains.kV(), c.gains.kA(),
                            c.gains.kG());
                }
                gains.gravity(KineticGains.Gravity.NONE);
                if (!(gains.kV() > 0) && !(gains.kP() > 0)) {
                    throw new IllegalArgumentException(shown() + " holds a speed with your gains, and kV and kP are both "
                            + "0: find kV first (Measure automatically, or its quick steps), then apply it.");
                }
            }
        }

        /** The closed loop over the session gains (after {@link #requireGains}). */
        void buildControl() {
            control = new KineticMechanismControl(cfg.name, cfg.controlType).units(cfg.units).ticksPerUnit(cfg.tpu)
                    .maxPower(cap).useGains(gains);
        }

        /** One closed-loop step toward {@code unitsPerS}; returns the power. */
        double hold(double unitsPerS) {
            control.velocity(unitsPerS);
            synchronized (gains) {
                return control.update(pos, vel, batt(), dt);
            }
        }

        /** The reference in raw ticks/s for aux2. */
        double rawRef(double unitsPerS) {
            return unitsPerS * cfg.tpu * sign;
        }

        void resetSteady() {
            ringN = 0;
            ringAt = 0;
            ringT = Double.NaN;
        }

        /**
         * True once the speed is steady: after {@link #STEADY_MIN_S} in this phase, it changed by less than
         * {@link #STEADY_FRAC} over {@link #STEADY_WINDOW_S} and is above the stall speed. Call once per loop.
         */
        boolean steady() {
            double every = STEADY_WINDOW_S / (STEADY_SLOTS - 1);
            if (!finite(ringT) || t - ringT >= every - 1e-9) {
                ring[ringAt] = dir * vel;
                ringAt = (ringAt + 1) % STEADY_SLOTS;
                if (ringN < STEADY_SLOTS) ringN++;
                ringT = t;
            }
            if (ringN < STEADY_SLOTS || inPhase() < STEADY_MIN_S) return false;
            double newest = ring[(ringAt + STEADY_SLOTS - 1) % STEADY_SLOTS], oldest = ring[ringAt];
            return newest > STALL_TPS && Math.abs(newest - oldest) <= STEADY_FRAC * newest;
        }

        /** Starts the spin-down: zero power (from this loop on) in FLOAT. */
        void beginSpinDown(int ph) {
            Arrays.fill(cmd, 0);
            enter(ph);
            spinDownFrom = Math.max(peak, Math.abs(vel));
            floatAll(true);
        }

        /** The spin-down: DONE below {@link #SPIN_DOWN_FRAC} of the top speed, or after {@link #SPIN_DOWN_S}. */
        int spinDownTick() {
            aux2 = 0;
            if (Math.abs(vel) <= Math.max(STALL_TPS, SPIN_DOWN_FRAC * spinDownFrom) || inPhase() >= SPIN_DOWN_S) {
                return DONE;
            }
            return RUNNING;
        }

        /** {@code tps} (up ticks/s) in units per second, or NaN without ticksPerUnit. */
        double units(double tps) {
            return finite(cfg.tpu) ? tps / cfg.tpu : Double.NaN;
        }

        void putGains(Map<String, Object> r) {
            if (gains == null) return;
            synchronized (gains) {
                r.put("gains", Json.obj("kP", gains.kP(), "kI", gains.kI(), "kD", gains.kD(), "kS", gains.kS(),
                        "kV", gains.kV(), "kA", gains.kA()));
            }
        }

        /** The zero-power behavior motor 0 reads now (after the restore at the end: the team's), or null. */
        String zeroPowerNow() {
            try {
                return ext == null || n == 0 ? null : ext.zeroPowerBehavior(0);
            } catch (Throwable e) {
                return null;
            }
        }
    }

    // ================================================================================================ MAX SPEED

    /**
     * MAX SPEED (§3.6, flywheel and roller, on blocks or into a net): {@code power} (default the power cap, which the
     * mentor setting raises; {@code limits.powerCap} is required, as is {@code onBlocks}) in RUN_WITHOUT_ENCODER and FLOAT
     * until the speed is steady or {@code durationS} (default 3 s, at most 5 s) passes, then a spin-down at zero power.
     * Records the peak and steady speeds (ticks/s) and the battery volts, for the advisory hub-PIDF helper and the kV
     * check (§4.7.5). {@code direction} -1 spins backward. aux2 = the commanded volts.
     */
    static final class MaxSpeed extends SpinProc {
        static final int SPIN = 1, SPIN_DOWN = 2;
        double spinPower, durationS, steadyTps = Double.NaN, steadyAt = Double.NaN, volts = Double.NaN;
        boolean reachedSteady;

        MaxSpeed(MechanismTests o) {
            super(o, "MAX_SPEED");
        }

        @Override
        boolean exemptFromDefaultCap() {
            return true;
        }

        @Override
        boolean gatedTrials() {
            return true; // the full-power test
        }

        @Override
        void parse() {
            requireMentorAndBlocks();
            parseDirection();
            durationS = num(params, "durationS", MAX_SPEED_DEFAULT_S);
            if (!(durationS >= 0.5) || durationS > MAX_SPEED_MAX_S) {
                throw new IllegalArgumentException("durationS must be 0.5 to " + fmt(MAX_SPEED_MAX_S, 0) + ".");
            }
            spinPower = num(params, "power", cap);
            if (!(spinPower > 0) || spinPower > cap + 1e-9) {
                boolean teamCap = TuneLimits.teamMaxSet() && cap >= TuneLimits.teamMax() - 1e-9;
                throw new IllegalArgumentException("power must be above 0 and at most the power cap (" + fmt(cap, 2)
                        + (teamCap ? ", this robot's output cap from Kinetic.tuning.maxPower" : "") + ").");
            }
        }

        @Override
        double defaultTimeoutS() {
            return durationS + SPIN_DOWN_S + 1;
        }

        @Override
        void begin() {
            enter(SPIN);
            resetSteady();
            gateTrial(shown(), spinPower);
        }

        @Override
        int tick() {
            if (phase == SPIN) {
                peak = Math.max(peak, dir * vel);
                all(dir * spinPower);
                aux2 = dir * spinPower * batt();
                motion = true;
                if (steady()) {
                    reachedSteady = true;
                    steadyTps = dir * vel;
                    steadyAt = inPhase();
                    volts = vbatt;
                    beginSpinDown(SPIN_DOWN);
                } else if (inPhase() >= durationS) {
                    volts = vbatt;
                    beginSpinDown(SPIN_DOWN);
                }
                return RUNNING;
            }
            return spinDownTick();
        }

        @Override
        int onTimeout() {
            return phase == SPIN_DOWN ? DONE : super.onTimeout();
        }

        @Override
        String phaseName() {
            return phase == SPIN ? "spinning at power " + fmt(spinPower, 2) : "coasting down";
        }

        @Override
        void addProgress(Map<String, Object> m) {
            m.put("peakTps", peak);
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("power", spinPower);
            r.put("direction", dir);
            r.put("peakTps", peak);
            r.put("steadyTps", d(steadyTps));
            r.put("reachedSteady", reachedSteady);
            r.put("timeToSteadyS", d(steadyAt));
            r.put("batteryVolts", d(volts));
            r.put("peakUnitsPerS", d(units(peak)));
            r.put("units", cfg.units);
        }
    }

    // ================================================================================================ COAST

    /**
     * COAST (§3.6, flywheel and roller): spins up at {@code volts} (default 6 V, at most 12 V and the power cap) until
     * the speed is steady or {@code spinUpS} (default 3 s) passes, then cuts the power in FLOAT and records the spin-down
     * until the wheel stops or {@code coastS} (default 6 s) passes: rows for the coast-down fit (§4.4.4). FLOAT is set
     * from the start; the restore at the end puts back the zero-power behavior the team's code left (the result's
     * {@code zeroPowerAfter}). {@code direction} -1 spins backward. aux2 = the commanded volts.
     */
    static final class Coast extends SpinProc {
        static final int SPIN_UP = 1, COAST = 2;
        double requested, volts, spinUpS, coastS, cutTps = Double.NaN, stopAt = Double.NaN, endTps = Double.NaN;
        boolean reachedSteady, stoppedSpinning;

        Coast(MechanismTests o) {
            super(o, "COAST");
        }

        @Override
        void parse() {
            parseDirection();
            requested = num(params, "volts", 6);
            if (!(requested > 0) || requested > 12) {
                throw new IllegalArgumentException("volts must be above 0 and at most 12.");
            }
            spinUpS = num(params, "spinUpS", 3);
            if (!(spinUpS >= 0.5) || spinUpS > 6) throw new IllegalArgumentException("spinUpS must be 0.5 to 6.");
            coastS = num(params, "coastS", 6);
            if (!(coastS >= 1) || coastS > 15) throw new IllegalArgumentException("coastS must be 1 to 15.");
        }

        @Override
        double defaultTimeoutS() {
            return spinUpS + coastS + 1;
        }

        @Override
        void begin() {
            volts = Math.min(requested, capVolts());
            enter(SPIN_UP);
            resetSteady();
        }

        @Override
        int tick() {
            if (phase == SPIN_UP) {
                peak = Math.max(peak, dir * vel);
                all(pw(dir * volts));
                aux2 = dir * volts;
                motion = true;
                boolean st = steady();
                if (st) reachedSteady = true;
                if (st || inPhase() >= spinUpS) {
                    cutTps = dir * vel;
                    if (!(cutTps > 5 * STALL_TPS)) {
                        return fail("The " + cfg.type + " did not spin up at " + fmt(volts, 1) + " V: check the motor "
                                + "and its direction, or raise limits.powerCap.");
                    }
                    Arrays.fill(cmd, 0);
                    enter(COAST);
                    floatAll(true);
                    aux2 = 0;
                }
                return RUNNING;
            }
            aux2 = 0;
            if (Math.abs(vel) <= STALL_TPS) {
                stoppedSpinning = true;
                stopAt = inPhase();
                endTps = dir * vel;
                return DONE;
            }
            if (inPhase() >= coastS) {
                endTps = dir * vel;
                return DONE;
            }
            return RUNNING;
        }

        @Override
        int onTimeout() {
            return phase == COAST ? DONE : super.onTimeout();
        }

        @Override
        String phaseName() {
            return phase == SPIN_UP ? "spinning up at " + fmt(volts, 1) + " V" : "coasting in FLOAT";
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("volts", volts);
            r.put("requestedVolts", requested);
            r.put("direction", dir);
            r.put("reachedSteady", reachedSteady);
            r.put("cutTps", d(cutTps));
            r.put("stopped", stoppedSpinning);
            r.put("stopTimeS", d(stopAt));
            r.put("endTps", d(endTps));
            r.put("zeroPowerAfter", zeroPowerNow());
        }
    }

    // ================================================================================================ EXERCISE

    /**
     * EXERCISE (§3.6, §4.7.2, flywheel): the scripted pattern, robot-timed, with the live session gains: the target
     * ramps from 0 to the top speed over {@code rampS} (default 2 s), the wheel coasts at zero power for {@code coastS}
     * (default 1.5 s), the target ramps down from where the coast left it to 0, then steps among the three
     * {@code speeds} (units/s; or 60%, 80%, and 100% of {@code setpoint}) in the order low, mid, high, low, high, mid,
     * low, each held {@code holdS} (default 1.5 s), then a spin-down. Every step has stats (time to target within 5%,
     * overshoot, and final error). aux1 = the phase (4 + the step index during the steps), aux2 = the reference (raw
     * ticks/s).
     */
    static final class Exercise extends SpinProc {
        static final int RAMP_UP = 1, COAST = 2, RAMP_DOWN = 3, STEP0 = 4, SPIN_DOWN = 20;
        /** The steps, as indexes into the sorted speeds: every move between two of the three speeds. */
        static final int[] ORDER = {0, 1, 2, 0, 2, 1, 0};
        double[] speeds;
        double rampS, coastS, holdS, downFrom, downS, moveStart, reachedAt = Double.NaN, overshoot;
        int step = -1;
        final List<Object> stats = new ArrayList<Object>();

        Exercise(MechanismTests o) {
            super(o, "EXERCISE");
        }

        @Override
        boolean flywheelOnly() {
            return true;
        }

        @Override
        void parse() {
            speeds = DriveTests.nums(params, "speeds", null);
            if (speeds == null) {
                double sp = num(params, "setpoint", Double.NaN);
                if (!(sp > 0) || !finite(sp)) {
                    throw new IllegalArgumentException("Exercise needs speeds (three speeds in " + cfg.units
                            + " per second) or setpoint.");
                }
                speeds = new double[] {0.6 * sp, 0.8 * sp, sp};
            }
            if (speeds.length != 3) throw new IllegalArgumentException("Exercise needs exactly three speeds.");
            for (double s : speeds) {
                if (!(s > 0) || !finite(s)) throw new IllegalArgumentException("Every Exercise speed must be above 0.");
            }
            speeds = speeds.clone();
            Arrays.sort(speeds);
            rampS = num(params, "rampS", 2);
            if (!(rampS >= 0.5) || rampS > 10) throw new IllegalArgumentException("rampS must be 0.5 to 10.");
            coastS = num(params, "coastS", 1.5);
            if (!(coastS >= 0.5) || coastS > 5) throw new IllegalArgumentException("coastS must be 0.5 to 5.");
            holdS = num(params, "holdS", 1.5);
            if (!(holdS >= 0.5) || holdS > 5) throw new IllegalArgumentException("holdS must be 0.5 to 5.");
            requireGains();
        }

        @Override
        double defaultTimeoutS() {
            return Math.min(LONGEST_DEFAULT_TIMEOUT_S, 2 * rampS + coastS + ORDER.length * holdS + SPIN_DOWN_S + 2);
        }

        @Override
        void begin() {
            buildControl();
            enter(RAMP_UP);
        }

        private double top() {
            return speeds[2];
        }

        private void nextStep() {
            step++;
            if (step >= ORDER.length) {
                Arrays.fill(cmd, 0);
                beginSpinDown(SPIN_DOWN);
                return;
            }
            moveStart = units(vel);
            reachedAt = Double.NaN;
            overshoot = 0;
            enter(STEP0 + step);
        }

        @Override
        int tick() {
            if (phase == RAMP_UP) {
                double ref = top() * Math.min(1, inPhase() / rampS);
                all(hold(ref));
                aux2 = rawRef(ref);
                motion = inPhase() > 0.5;
                peak = Math.max(peak, vel);
                if (inPhase() >= rampS) enter(COAST);
                return RUNNING;
            }
            if (phase == COAST) {
                aux2 = 0;
                if (inPhase() >= coastS) {
                    downFrom = Math.max(0, units(vel));
                    downS = Math.max(0.3, rampS * Math.min(1, downFrom / top()));
                    enter(RAMP_DOWN);
                }
                return RUNNING;
            }
            if (phase == RAMP_DOWN) {
                double ref = downFrom * Math.max(0, 1 - inPhase() / downS);
                all(hold(ref));
                aux2 = rawRef(ref);
                if (inPhase() >= downS) nextStep();
                return RUNNING;
            }
            if (phase == SPIN_DOWN) return spinDownTick();
            double sp = speeds[ORDER[step]];
            all(hold(sp));
            aux2 = rawRef(sp);
            motion = true;
            peak = Math.max(peak, vel);
            double measured = units(vel);
            double over = sp >= moveStart ? measured - sp : sp - measured;
            if (over > overshoot) overshoot = over;
            double tol = Math.max(0.05 * sp, units(STALL_TPS));
            if (Math.abs(measured - sp) <= tol && !finite(reachedAt)) reachedAt = inPhase();
            if (inPhase() >= holdS) {
                stats.add(Json.obj("setpoint", sp, "start", moveStart, "timeToTargetS", d(reachedAt), "overshoot",
                        overshoot, "finalError", sp - measured, "reached", finite(reachedAt)));
                nextStep();
            }
            return RUNNING;
        }

        @Override
        int onTimeout() {
            return phase == SPIN_DOWN ? DONE : super.onTimeout();
        }

        @Override
        String phaseName() {
            if (phase == RAMP_UP) return "ramping up";
            if (phase == COAST) return "coasting";
            if (phase == RAMP_DOWN) return "ramping down";
            if (phase == SPIN_DOWN) return "coasting down";
            return "holding " + fmt(speeds[ORDER[Math.max(0, step)]], 0) + " " + cfg.units + "/s";
        }

        @Override
        void addProgress(Map<String, Object> m) {
            if (control == null) return;
            m.put("setpoint", control.setpoint());
            m.put("measured", control.velocity());
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("units", cfg.units);
            r.put("speeds", Arrays.asList(speeds[0], speeds[1], speeds[2]));
            r.put("rampS", rampS);
            r.put("coastS", coastS);
            r.put("holdS", holdS);
            r.put("steps", stats);
            putGains(r);
        }
    }

    // ================================================================================================ BURST

    /**
     * BURST (§3.6, §4.7.1, flywheel, on blocks or into a net; {@code limits.powerCap} and {@code onBlocks} are
     * required): holds {@code setpoint} (units/s) with the live session gains; once the wheel has held the at-speed band
     * (the target ± {@code bandFrac}, default 5%) for {@code settleS} (default 0.5 s; within {@code spinUpS}, default 5
     * s), it feeds {@code balls} game pieces (default 3, at most 20) every {@code intervalS} (default 1 s) and counts the
     * dips on the encoder: a dip starts when the speed falls below the band and ends back inside it. The feeder is
     * {@code feeder: {kind: "motor", name, direction?, power?, pulseS?}} (a motor pulsed at {@code power}, default 1, for
     * {@code pulseS}, default 0.25 s), {@code feeder: {kind: "servo", name, feedPosition?, restPosition?, pulseS?}}, or
     * none or {@code {kind: "hand"}} (the student feeds by hand when the progress card says so). After the last feed it
     * waits about one interval and until the wheel is back in the band (at most the interval plus 2 s), then spins down.
     * Time cap: the spin-up
     * and settle, the feeds, plus 3 s (§8.2), plus the spin-down. Results per ball (entry speed, minimum speed, dip %,
     * time back in band, interval) and for the burst (time to the band, time to the first shot, mean and worst dip, shots
     * per second, first-shot overshoot, and a suggested at-speed band). aux2 marks each ball: +k on the loop feed k
     * starts, −k on the loop dip k starts (NaN otherwise). The team's shot counter (role launchCount, or
     * {@code shotCounter}) is read at the start and the end for the Counted versus fed check.
     */
    static final class Burst extends SpinProc {
        static final int SPIN_UP = 1, FEED = 2, RECOVER = 3, SPIN_DOWN = 4;
        static final double RECOVER_EXTRA_S = 2;
        static final int TABLE = 2 * BURST_MAX_BALLS;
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

        Burst(MechanismTests o) {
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
            if (!(sp > 0) || !finite(sp)) {
                throw new IllegalArgumentException("Burst needs setpoint, its Shot speed (in " + cfg.units
                        + " per second).");
            }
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
            spT = sp * cfg.tpu;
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
        private void dipTrack(boolean inBand) {
            if (!inDip) {
                if (inBand) lastInBand = vel;
                if (vel < spT * (1 - band)) {
                    inDip = true;
                    dipStart = t;
                    dipMin = vel;
                    if (dips < TABLE) {
                        dStart[dips] = t - feedT0;
                        dEntry[dips] = finite(lastInBand) ? lastInBand : vel;
                        dMin[dips] = vel;
                        dRec[dips] = Double.NaN;
                    }
                    dips++;
                    if (!finite(aux2)) aux2 = -dips;
                }
                return;
            }
            dipMin = Math.min(dipMin, vel);
            if (dips <= TABLE) dMin[dips - 1] = dipMin;
            if (inBand) {
                inDip = false;
                if (dips <= TABLE) dRec[dips - 1] = t - dipStart;
                lastInBand = vel;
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
            boolean inBand = Math.abs(vel - spT) <= band * spT;
            if (phase == SPIN_UP) {
                preFeedPeak = Math.max(preFeedPeak, vel);
                if (inBand) {
                    if (!finite(inBandSince)) inBandSince = t;
                    if (!finite(timeToBand)) timeToBand = t;
                    rippleAbove = Math.max(rippleAbove, vel - spT);
                    rippleBelow = Math.max(rippleBelow, spT - vel);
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
                dipTrack(inBand);
                if (fed >= balls && !pulsing()) enter(RECOVER);
                return RUNNING;
            }
            // RECOVER
            dipTrack(inBand);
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
            owner.recordBurst(cfg.name, new BurstRecord(fed, dips, counterDelta, counter));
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
            m.put("setpointTps", spT);
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("units", cfg.units);
            r.put("setpoint", sp);
            r.put("setpointTps", spT);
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
                table.add(Json.obj("ball", (double) (i + 1), "startS", dStart[i], "entryTps", dEntry[i], "minTps",
                        dMin[i], "dipPct", d(dip), "recoveryS", d(dRec[i]), "intervalS",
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
    }

    // ---------------------------------------------------------------- the team's shot counter (Counted versus fed)

    /**
     * The team's shot counter topic, found once per BURST (never per loop): {@code params.shotCounter} when given, else
     * the topic with role {@code launchCount} (one under the mechanism's name first), else {@code "<name>/Shots"}, else
     * {@code "Shooter/Shots"} (the simulator's). Null when there is none.
     */
    static String findShotCounter(Config c) {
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

    // ================================================================================================ CHECKS

    /**
     * CHECKS, the self-test suite (§4.5): Run mode, Encoder alive, Direction, Follower direction, Follower agreement
     * (one nudge sequence), Soft limits (a slow move toward each limit stops inside it), Stall (velocity rule, plus the
     * hub's current alert as a second signal when {@code limits.currentCheck} is on; no stall during the powered moves,
     * or a 1 s move for a flywheel or roller), Homing (the limit switch trips at the expected end, or stall homing with
     * the contract constants stops within 2% of Zero), Servo (the range finder's endpoints in params), and Phase 2's
     * Zero-power FLOAT (a bang-bang flywheel, {@code bangBang}: the team's code left every motor in FLOAT) and Counted
     * versus fed (a flywheel after a BURST this session: the team's shot counter matches the pieces fed; without a
     * counter that moved, Kinetic's dip count stands in and a match only warns). {@code checks} (a list of ids, default all) picks some. A failed motion check skips
     * the motion checks after it. A bang-bang flywheel is checked in FLOAT. The suite always ends DONE with a result per
     * check: {@code {id, result: "pass"|"warn"|"fail"|"skip", message}}. Time cap 40 s. aux2 = the second encoder's raw
     * ticks.
     */
    static final class Checks extends Proc {
        static final int RUN_MODE = 1, NUDGE = 2, SOFT_UP = 3, SOFT_DOWN = 4, STALL = 5, HOMING = 6, PAUSE = 7;
        static final double PAUSE_S = 0.3, SOFT_MOVE_S = 8, OVERSHOOT_WINDOW_S = 0.3;
        /** The soft-limit moves go at this fraction of travel per second, and slow to the second within the third. */
        static final double SOFT_FAST = 0.35, SOFT_SLOW = 0.1, SOFT_NEAR = 0.15;
        final Map<String, Map<String, Object>> checks = new HashMap<String, Map<String, Object>>();
        List<String> wanted;
        Nudger nudger;
        Creeper creeper;
        Homer homer;
        int[] plan;
        int planIdx = -1;
        boolean motionOk = true, stallSeen;
        String stallMessage;
        double holdEst, holdPos = Double.NaN, extreme, blockedAt = Double.NaN, overshootUp = Double.NaN,
                overshootDown = Double.NaN;
        boolean reachedUp, reachedDown, spunUp;
        int nextAfterPause;
        double peakAmps = Double.NaN;

        Checks(MechanismTests o) {
            super(o, "CHECKS");
        }

        @Override
        void checkType() {
            // every type: a servo runs only the Servo check
        }

        /** Bang-bang flywheels and rollers are checked in FLOAT (§3.6: braking fights bang-bang); others in BRAKE. */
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
            creeper = new Creeper(this);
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
                nudger = new Nudger(this, "both", 1);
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
                homer = new Homer(this, "limitSwitch".equals(cfg.homing));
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
                // stopped by the guard: power toward the limit is zero (§8.2), but a lift or arm that back-drives would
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
         * Zero-power FLOAT (bang-bang only, §4.5): the zero-power behavior the team's code left on every motor must be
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
         * Counted versus fed (flywheel, §4.5): after a BURST this session, the team's shot counter (role launchCount)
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
            BurstRecord b = owner.lastBurst(cfg.name);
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
}
