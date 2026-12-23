// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.Json;
import com.kinetic.core.PowerGuard;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * The mechanism side of the tuning engine: builds one {@link TestProcedure} per mechanism test kind over a
 * {@link TuneIO}, and answers the mechanism {@code testApply} and {@code testRead} commands (live gains for SETPOINT
 * RUN). The runner ({@code KineticTestRunner.forMechanism}) owns the guards that are the same for every test (STOP,
 * heartbeat, hold-to-run, its own time cap, the {@code PowerGuard}, the battery block, and the non-finite power guard
 * on the {@link TuneIO}); the procedures here add the mechanism guards (power cap, soft limits and the limit switch,
 * stall, tracking, a time cap on every test, and a NaN check on every computed power) and never wait on a condition
 * that may never come. Fitting happens in the app; HOLD PROBE's kG and kS are computed here. Internal: not a team API.
 * Java 8, no lambdas.
 *
 * <p>This class is the entry point: the limits and constants, the device channels, the live gains, and {@link #create}.
 * {@link MechanismConfig} parses the params, {@link MechanismProc} holds the guards and the life cycle every test
 * shares, {@link MechanismNudger}, {@link MechanismCreeper}, and {@link MechanismHomer} are the moves tests share, and
 * each test kind has its own class ({@link MechanismSweep}, {@link MechanismJog}, and so on).
 *
 * <p><b>Kinds</b>: SWEEP, JOG, NUDGE, HOLD_PROBE, RAMP, STEP, SETPOINT_RUN, and CHECKS, and the flywheel and
 * roller tests MAX_SPEED, EXERCISE, BURST, and COAST.
 *
 * <p><b>Params</b> ({@code testStart.params}): the mechanism's {@code kinetic} object as {@code kinetic.project.json}
 * stores it, with test limits merged into {@code limits}:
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
 *   <li>Flywheel and roller: {@code bangBang} (the team's flywheel runs bang-bang control, for CHECKS),
 *       {@code onBlocks} (the student confirmed "on blocks or into a net", for MAX_SPEED and BURST), and BURST's
 *       {@code feeder} (a motor, bound as the last channel, or a servo) and {@code shotCounter}.</li>
 *   <li>Per kind: see each class (for example {@code direction}, {@code power}, {@code voltsPerS}, {@code volts},
 *       {@code setpoints}, {@code checks}).</li>
 * </ul>
 * {@link #channels} turns params into the device {@link Channels} the OpMode (or the simulator) binds a {@link TuneIO}
 * over: motors in the order given, the limit switch as digital channel 0.
 *
 * <p><b>Positions.</b> Inside a test, positions are "up ticks": {@code (raw − zeroTicks) × encoderSign}, so up (or
 * forward) is positive and Zero is 0; without a calibration, Zero is the reading at the start and the sign is +1 (or
 * the calibration's {@code encoderSign} when only that is given, for flywheels). A positive power moves the mechanism
 * up when the motor directions are right (the Check step confirms them).
 *
 * <p><b>Samples.</b> Every mechanism test streams the eight columns {@link #COLUMNS}: {@code tNanos} (since the start,
 * taken right after the reads), {@code power} (the largest power sent this loop, signed), {@code batteryVolts},
 * {@code appliedVolts} (power × battery), {@code position} and {@code velocity} (the encoder motor's raw ticks and
 * ticks/s), and {@code aux1} (the phase) and {@code aux2} (per kind: the second encoder, the limit switch, the
 * commanded volts, or the reference), so a test keeps 12,000 rows.
 *
 * <p><b>Restore.</b> {@code start} calls {@link TuneIO#prepareForTest} on every motor (RUN_WITHOUT_ENCODER, BRAKE, the
 * params' directions); the end of a test (done, fault, or {@code stopOutputs}) zeroes the motors and calls
 * {@link TuneIO#restore} exactly once.
 *
 * <p><b>Solo runs</b> (only when the testStart params carry {@code run},
 * which the app sends to a robot with {@code hello.features.soloRun}). Without {@code run} nothing below applies.
 * <ul>
 *   <li>Each procedure reports its power and encoder speed to the runner's {@link KineticTestGuard}
 *       ({@link KineticTestRunner.GuardFeed}), which stops a stall: 0.3 power or more for 0.75 s while the encoder
 *       turns slower than 2% of the motor's top speed. The power reported is the power beyond the gravity hold, and
 *       only while the test's own stall rule is armed (commanded motion, not stopped by a soft limit or the limit
 *       switch), so holding a lift or arm still, and the searches for where motion starts (HOLD PROBE, the slow start
 *       of RAMP), never read as a stall.</li>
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
    /** Test kinds this robot runs: the general kinds, then the flywheel and roller tests. */
    public static final List<String> KINDS = Collections.unmodifiableList(Arrays.asList(
            "SWEEP", "JOG", "NUDGE", "HOLD_PROBE", "RAMP", "STEP", "SETPOINT_RUN", "CHECKS",
            "MAX_SPEED", "EXERCISE", "BURST", "COAST"));
    /** Reserved names, refused with a message: none now. */
    public static final List<String> RESERVED = Collections.unmodifiableList(Arrays.<String>asList());
    /** The sample columns of every mechanism test. */
    static final String[] COLUMNS = {"tNanos", "power", "batteryVolts", "appliedVolts", "position", "velocity", "aux1",
        "aux2"};
    /** Check ids of CHECKS, in run order; the flywheel and roller ids are at the end. */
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

    // ---------------------------------------------------------------- guards and test constants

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
    /**
     * Soft limits taken from the calibration (no {@code limits.min/max}) sit this fraction of travel inside the ends.
     */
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

    // ---------------------------------------------------------------- flywheel and roller tests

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
    /** BURST: the time cap past the spin-up and the feeds (the ball count plus 3 s). */
    public static final double BURST_TAIL_S = 3;
    /** BURST: the wheel holds the band this long (s, default) before the first feed and after the last dip. */
    public static final double BURST_SETTLE_S = 0.5;
    /** BURST: a feeder pulse lasts this long (s, default). */
    public static final double FEED_PULSE_S = 0.25;
    /** Current alert (A) the Stall check's second signal sets when {@code limits.currentLimitA} is absent. */
    public static final double DEFAULT_ALERT_AMPS = PowerGuard.DEFAULT_MOTOR_AMPS;
    /** The current alert must be flagged on this many reads in a row (read every {@link #BATTERY_EVERY} loops). */
    static final int ALERT_READS = 2;

    // ---------------------------------------------------------------- solo rules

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
     * Sets the source of rated motor speeds the solo stall rule falls back on ({@link RatedSpeeds}); null clears it.
     * The mechanism tuning OpMode sets it while it runs.
     */
    public static void ratedSpeeds(RatedSpeeds r) {
        ratedSpeeds = r;
    }

    /**
     * The top encoder speed (ticks/s) of {@code c}'s encoder motor for the solo stall rule, or NaN when unknown: the
     * app's {@code limits.topTps}, else the typed motor's free speed times its counts per output turn
     * ({@code physics.motorOther}), else the configured motor type ({@link #ratedSpeeds(RatedSpeeds)}).
     */
    static double topTps(MechanismConfig c) {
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
        return MechanismConfig.parse(params).channels();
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
    private MechanismProc active;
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
        MechanismProc p;
        if ("SWEEP".equals(kind)) p = new MechanismSweep(this);
        else if ("JOG".equals(kind)) p = new MechanismJog(this);
        else if ("NUDGE".equals(kind)) p = new MechanismNudge(this);
        else if ("HOLD_PROBE".equals(kind)) p = new MechanismHoldProbe(this);
        else if ("RAMP".equals(kind)) p = new MechanismRamp(this);
        else if ("STEP".equals(kind)) p = new MechanismStep(this);
        else if ("SETPOINT_RUN".equals(kind)) p = new MechanismSetpointRun(this);
        else if ("CHECKS".equals(kind)) p = new MechanismChecks(this);
        else if ("MAX_SPEED".equals(kind)) p = new MechanismMaxSpeed(this);
        else if ("EXERCISE".equals(kind)) p = new MechanismExercise(this);
        else if ("BURST".equals(kind)) p = new MechanismBurst(this);
        else if ("COAST".equals(kind)) p = new MechanismCoast(this);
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
     * {@code "<mechanism>/kP"} goes to the session gains SETPOINT RUN uses, at once, also while it runs. Any other
     * target goes through {@link TargetAccess} like a drive value and is refused while a test runs. Returns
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

    TuneIO bind(MechanismConfig c) throws Exception {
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
}
