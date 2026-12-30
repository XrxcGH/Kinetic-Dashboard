// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.tuning.TuneLimits;

/**
 * Safety rules for an OpMode that moves the robot or a mechanism while one person runs it from the Driver Station: the
 * same rules Kinetic's own tests use. Build one guard per test, ask for A with
 * {@link #confirmed(Object, Object)}, {@link #arm()} it, then call {@link #mustStop(Object, Object, double, double)}
 * every loop and stop the motors the first time it returns true. A drive test that turns passes its turn rate too
 * ({@link #mustStop(Object, Object, double, double, double)}).
 *
 * <pre>
 *   KineticTestGuard guard = KineticTestGuard.drive(KineticTestGuard.Tier.STAND)
 *           .maxPower(0.5).timeLimit(8).exemptKeys(KineticTestGuard.DPAD);
 *
 *   while (opModeIsActive() &amp;&amp; !Kinetic.isCompetitionMode() &amp;&amp; !guard.confirmed(gamepad1, gamepad2)) {
 *       telemetry.addLine("Stand back, then press A");
 *       telemetry.update();
 *   }
 *   if (!guard.arm()) {                             // refused: competition mode, for example
 *       telemetry.addLine(guard.reason());
 *       telemetry.update();
 *       return;
 *   }
 *   while (opModeIsActive()) {
 *       double power = guard.clamp(0.4);
 *       double speed = Math.hypot(vx, vy);          // in/s, from your localizer
 *       if (guard.mustStop(gamepad1, gamepad2, power, speed)) break;
 *       drive.setPower(power);
 *   }
 *   drive.setPower(0);
 *   guard.disarm();                                 // ends the run if your loop ended it
 *   telemetry.addLine(guard.reason());              // why it stopped or was refused, or "Ended."
 * </pre>
 *
 * <p><b>What stops a run</b> ({@link #mustStop} returns true and stays true until the next {@link #arm()}):
 * <ul>
 *   <li>X, B, or BACK on either gamepad, always ({@link #exemptKeys} cannot exempt them), even from a Kinetic virtual
 *       gamepad;</li>
 *   <li>any other new button press on either gamepad, unless the key is in {@link #exemptKeys} (a button already
 *       held when the run was armed is not new);</li>
 *   <li>{@link Tier#HOLD}: A released on every gamepad a person holds;</li>
 *   <li>a gamepad object whose buttons cannot be read (for example a wrapper class: pass the OpMode's own
 *       {@code gamepad1} and {@code gamepad2}), and a gamepad that was connected when the run started and then
 *       disconnected;</li>
 *   <li>a lost Driver Station link: no heartbeat for {@link #LINK_LOST_S} s (the last packet would keep A held, and X
 *       could not arrive). It needs no call of its own, so it also stops a test whose motors a path follower drives, as
 *       long as the loop goes on and stops the motors when {@link #mustStop} is true;</li>
 *   <li>a power that is not a number, or one above {@link #maxPower()};</li>
 *   <li>the time limit;</li>
 *   <li>a stall: power of at least {@link #STALL_POWER} for {@link #STALL_S} s while the speed stays under 1 in/s
 *       (and the turn rate, when given, under {@link #STALL_TURN_DEG_PER_S} degrees per second) for a drive guard, or
 *       under 2% of the top encoder speed for a mechanism guard (an unknown or infinite speed counts as not moving);
 *       motion or lower power restarts the count only once it lasts {@link #STALL_RESET_S} s, so one jittery sample
 *       does not; with {@link #stallAfterMotion(boolean)}, the count is {@link #STALL_BEFORE_MOTION_S} s until the
 *       first loop that counted as moving, then {@link #STALL_S} s;</li>
 *   <li>competition mode turning on.</li>
 * </ul>
 *
 * <p><b>Refusals.</b> {@link #arm()} refuses (returns false) in competition mode, for a mechanism guard without a top
 * encoder speed, and after a stop until {@link #confirmed} sees A pressed again (a stop never restarts by itself). A
 * guard that is not armed never lets a run go on: {@link #mustStop} returns true, {@link #clamp} returns 0, and
 * {@link #reason()} says why. Calling {@link #arm()} while armed changes nothing.
 *
 * <p><b>Gamepads</b> are passed as {@code Object} so the class builds without the FTC SDK: pass the OpMode's
 * {@code gamepad1} and {@code gamepad2} (either may be null). Input that did not come from a person (a Kinetic virtual
 * gamepad or a synthetic gamepad) can stop a run but never confirms one or holds {@link Tier#HOLD}.
 *
 * <p><b>Cost.</b> {@link #confirmed} and {@link #mustStop} allocate nothing and never throw. Use one guard from one
 * thread (the OpMode thread).
 */
public final class KineticTestGuard {
    /** How the person attends the run; sets the default {@link #maxPower()}. */
    public enum Tier {
        /** Nothing moves (a reading): the cap is 0. */
        READ(0),
        /** The person moves the robot or mechanism by hand, motors unpowered: the cap is 0. */
        HAND(0),
        /** The robot moves itself while the person stands back: the cap is the team's output cap. */
        STAND(1),
        /** The person's hands may be on or near the robot: the cap is 0.5. */
        WALK(0.5),
        /** The run goes on only while A is held on a gamepad a person holds: the cap is the team's output cap. */
        HOLD(1);

        /** The default cap of this tier (before the team's output cap). */
        public final double defaultMaxPower;

        Tier(double defaultMaxPower) {
            this.defaultMaxPower = defaultMaxPower;
        }
    }

    /** Time source (nanoseconds); a simulator or a test passes its own. */
    public interface Clock {
        long nanoTime();
    }

    // keys: the GamepadSnapshot button bits
    public static final int A = GamepadSnapshot.BIT_A, B = GamepadSnapshot.BIT_B, X = GamepadSnapshot.BIT_X,
            Y = GamepadSnapshot.BIT_Y;
    public static final int DPAD_UP = GamepadSnapshot.BIT_DPAD_UP, DPAD_DOWN = GamepadSnapshot.BIT_DPAD_DOWN,
            DPAD_LEFT = GamepadSnapshot.BIT_DPAD_LEFT, DPAD_RIGHT = GamepadSnapshot.BIT_DPAD_RIGHT;
    /** All four D-pad keys. */
    public static final int DPAD = DPAD_UP | DPAD_DOWN | DPAD_LEFT | DPAD_RIGHT;
    public static final int LEFT_BUMPER = GamepadSnapshot.BIT_LEFT_BUMPER,
            RIGHT_BUMPER = GamepadSnapshot.BIT_RIGHT_BUMPER;
    public static final int BACK = GamepadSnapshot.BIT_BACK, START = GamepadSnapshot.BIT_START,
            GUIDE = GamepadSnapshot.BIT_GUIDE;
    public static final int LEFT_STICK_BUTTON = GamepadSnapshot.BIT_LEFT_STICK_BUTTON,
            RIGHT_STICK_BUTTON = GamepadSnapshot.BIT_RIGHT_STICK_BUTTON;
    public static final int TOUCHPAD = GamepadSnapshot.BIT_TOUCHPAD;
    /** Every key a guard reads (the buttons above; sticks and triggers are not keys). */
    public static final int ALL_KEYS = (GamepadSnapshot.BIT_TOUCHPAD << 1) - 1;
    /** X, B, and BACK: they always stop a run and can never be exempt. */
    public static final int STOP_KEYS = X | B | BACK;

    /** The stall rule: at least this much power ... */
    public static final double STALL_POWER = 0.3;
    /** ... for this long (s) ... */
    public static final double STALL_S = 0.75;
    /** ... while a drive moves slower than this (in/s) ... */
    public static final double STALL_DRIVE_IN_PER_S = 1.0;
    /** ... or a mechanism slower than this share of its top encoder speed. */
    public static final double STALL_MECHANISM_SHARE = 0.02;
    /**
     * A drive also counts as moving while it turns at least this fast (degrees per second), when the turn rate is
     * given. The app's frozen-pose rule takes 2 degrees as much motion as 0.5 in; at the robot's 1 in/s that is 4
     * degrees per second.
     */
    public static final double STALL_TURN_DEG_PER_S = 4.0;
    /**
     * A stall count restarts only after motion (or power under {@link #STALL_POWER}) lasts this long (s), so a speed
     * that jitters around the threshold, or one low power sample, does not keep putting the stop off.
     */
    public static final double STALL_RESET_S = 0.1;
    /**
     * With {@link #stallAfterMotion(boolean)}, the stall count before the first motion (s): a ramp on a robot or
     * mechanism that is jammed still stops, later than the usual {@link #STALL_S}.
     */
    public static final double STALL_BEFORE_MOTION_S = 3.0;
    /** The time limit without {@link #timeLimit(double)}, and the longest one allowed (s). */
    public static final double DEFAULT_TIME_LIMIT_S = 10, MAX_TIME_LIMIT_S = 600;

    /**
     * The Driver Station link counts as lost after this long without a heartbeat (s). The Driver Station sends one about
     * every 0.1 s; the SDK itself ends the OpMode only after 2 s. A run that is armed after that stops in its first loop.
     */
    public static final double LINK_LOST_S = 0.5;

    // reasons (constants: never built per loop)
    public static final String STOP_KEY = "Stopped: X, B, or BACK was pressed.";
    public static final String STOP_NEW_KEY = "Stopped: a gamepad button was pressed.";
    public static final String STOP_RELEASED = "Stopped: A was released.";
    public static final String STOP_BAD_POWER = "Stopped: the power was not a number.";
    public static final String STOP_OVER_CAP = "Stopped: the power was above the output cap.";
    public static final String STOP_TIME = "Stopped: the time limit was reached.";
    public static final String STOP_STALL_DRIVE = "Stopped: the wheels had power but the robot did not move.";
    public static final String STOP_STALL_MECHANISM = "Stopped: the motor had power but the mechanism did not move.";
    public static final String STOP_COMPETITION = "Stopped: competition mode is on.";
    public static final String STOP_UNREADABLE = "Stopped: the gamepad could not be read.";
    public static final String STOP_DISCONNECTED = "Stopped: a gamepad disconnected.";
    public static final String STOP_LINK = "Stopped: the Driver Station link was lost.";
    public static final String STOP_GUARD_FAILED = "Stopped: the guard failed.";
    /** The reason {@link #confirmed} gives while a gamepad it was passed cannot be read. */
    public static final String REFUSED_UNREADABLE = "Not started: the gamepad could not be read.";
    public static final String REFUSED_COMPETITION = "Not started: competition mode is on.";
    public static final String REFUSED_TOP_SPEED = "Not started: the mechanism guard needs its top encoder speed.";
    public static final String REFUSED_CONFIRM = "Not started: press A to start again.";
    /** Full drive power in {@link Tier#STAND}: a person has to press A before every run. */
    public static final String REFUSED_FULL_POWER = "Not started: full power needs A pressed first.";
    public static final String NOT_ARMED = "Not started yet.";
    /** The reason after {@link #disarm()} ended a run that no rule stopped. */
    public static final String ENDED = "Ended.";

    private static final long STALL_NANOS = (long) (STALL_S * 1e9);
    private static final long STALL_RESET_NANOS = (long) (STALL_RESET_S * 1e9);
    private static final long STALL_BEFORE_MOTION_NANOS = (long) (STALL_BEFORE_MOTION_S * 1e9);
    private static final double STALL_TURN_RAD_PER_S = Math.toRadians(STALL_TURN_DEG_PER_S);
    private static final Clock SYSTEM_CLOCK = new Clock() {
        @Override
        public long nanoTime() {
            return System.nanoTime();
        }
    };

    private final Tier tier;
    private final boolean mechanism;
    private final double topSpeed;
    private Clock clock = SYSTEM_CLOCK;
    private int exempt;
    private double ownMax = Double.NaN;
    private boolean exemptFromDefault;
    private boolean fullDrivePower;
    private double timeLimitS = DEFAULT_TIME_LIMIT_S;
    private boolean stallAfterMotion;

    // run state (one thread)
    private boolean armed;
    private String reason = NOT_ARMED;
    private long armNanos;
    private boolean everArmed;
    private boolean fresh;
    private int prev1, prev2;
    private boolean stalling;
    private long stallSince;
    /** True while the stall condition is off but not yet for {@link #STALL_RESET_S} (since {@code clearSince}). */
    private boolean clearing;
    private long clearSince;
    private boolean movedOnce;
    /** Bit 1: gamepad 1 was connected at the run's first check; bit 2: gamepad 2. */
    private int connected;
    /** Set by a stop; {@link #arm()} refuses until {@link #confirmed} sees A again. */
    private boolean needConfirm;
    private boolean confirmFresh = true;
    /** {@link #confirmed} saw A since the last {@link #arm()}, and whether it had when this run was armed. */
    private boolean personConfirmed, runConfirmed;
    /** The Driver Station link was seen since the last run ended: losing it now stops the run. */
    private boolean linkSeen;
    private int confirmPrev1, confirmPrev2;
    private boolean unreadableLogged;

    private KineticTestGuard(Tier tier, boolean mechanism, double topSpeed) {
        this.tier = tier == null ? Tier.WALK : tier;
        this.mechanism = mechanism;
        this.topSpeed = topSpeed;
    }

    /**
     * A guard for a drive test: the stall rule compares the speed to 1 in/s, so pass the robot's speed in inches per
     * second, and for a test that turns, the turn rate in radians per second as well
     * ({@link #mustStop(Object, Object, double, double, double)}). A null tier is {@link Tier#WALK}.
     */
    public static KineticTestGuard drive(Tier tier) {
        return new KineticTestGuard(tier, false, Double.NaN);
    }

    /**
     * A guard for a mechanism test: the stall rule compares the speed to 2% of {@code topEncoderSpeed}, so pass both in
     * the same units (encoder ticks per second, say). Without a top speed above 0, {@link #arm()} refuses. A null tier is
     * {@link Tier#WALK}.
     */
    public static KineticTestGuard mechanism(Tier tier, double topEncoderSpeed) {
        return new KineticTestGuard(tier, true, topEncoderSpeed);
    }

    // ------------------------------------------------------------------------------------------------ settings

    /**
     * Keys that do not stop the run when pressed (a mask of the key constants, for example {@code DPAD | Y}). X, B, and
     * BACK are never exempt: they are dropped from the mask, with one warning in the robot log.
     */
    public KineticTestGuard exemptKeys(int keys) {
        if ((keys & STOP_KEYS) != 0) {
            Kinetic.logOnce("KineticTestGuard.exemptKeys", "warn",
                    "KineticTestGuard.exemptKeys: X, B, and BACK always stop a run, so they were not exempted.");
        }
        exempt = keys & ALL_KEYS & ~STOP_KEYS;
        return this;
    }

    /**
     * A lower cap for this guard, 0 to 1: the sign is ignored (-0.5 is 0.5), above 1 is 1, and NaN is ignored. It never
     * raises the tier's cap (0 for {@link Tier#READ} and {@link Tier#HAND}, 0.5 for {@link Tier#WALK}) or the team's
     * output cap ({@code Kinetic.tuning.maxPower}).
     */
    public KineticTestGuard maxPower(double max) {
        if (!Double.isNaN(max)) ownMax = Math.min(1, Math.abs(max));
        return this;
    }

    /**
     * Skips Kinetic's default output cap (0.6) for this mechanism guard, for a check that spins a flywheel or roller in
     * place and needs full power, such as a top-speed measurement. A cap your code sets with
     * {@code Kinetic.tuning.maxPower} still applies, and so does this guard's {@link #maxPower(double)}. Off by
     * default; a drive guard ignores it (see {@link #allowFullDrivePower(boolean)}).
     */
    public KineticTestGuard exemptFromDefaultCap(boolean on) {
        exemptFromDefault = on;
        return this;
    }

    /**
     * Skips Kinetic's default output cap (0.6) for this drive guard, for a test that needs full power, such as following
     * a path at match speed. The robot then drives as fast as in a match: keep the whole route clear. It counts only for
     * {@link Tier#STAND} and {@link Tier#HOLD}, never while hands may be near the robot, and in {@link Tier#STAND}
     * {@link #arm()} refuses until {@link #confirmed} has seen A pressed, before every run. The guard cannot limit a path
     * follower, which drives the motors itself: it can only tell you to stop it. A cap your code sets with
     * {@code Kinetic.tuning.maxPower} still applies, and so do this guard's {@link #maxPower(double)} and every other
     * stop. Off by default; a mechanism guard ignores it. Example:
     * {@code KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).allowFullDrivePower(true)}
     */
    public KineticTestGuard allowFullDrivePower(boolean on) {
        fullDrivePower = on;
        return this;
    }

    /** The time limit in seconds (above 0; at most 600). Values of 0 or less and NaN are ignored. */
    public KineticTestGuard timeLimit(double seconds) {
        if (seconds > 0) timeLimitS = Math.min(seconds, MAX_TIME_LIMIT_S);
        return this;
    }

    /**
     * True: until the first loop that counts as moving, a stall needs {@link #STALL_BEFORE_MOTION_S} s instead of
     * {@link #STALL_S} s, for a test whose power rises slowly from 0 (a ramp, where a robot with a high static friction
     * sits still at 0.3 power and above for a while; a jammed one still stops). Off by default.
     */
    public KineticTestGuard stallAfterMotion(boolean on) {
        stallAfterMotion = on;
        return this;
    }

    /** The time source (a simulator's, or a test's); null restores {@code System.nanoTime}. */
    public KineticTestGuard clock(Clock c) {
        clock = c == null ? SYSTEM_CLOCK : c;
        return this;
    }

    public Tier tier() {
        return tier;
    }

    /** The keys that do not stop the run (never X, B, or BACK). */
    public int exemptKeys() {
        return exempt;
    }

    /** The cap in effect: the lowest of this guard's {@link #maxPower(double)}, its tier's cap, and the team's. */
    public double maxPower() {
        double base = Double.isNaN(ownMax) ? tier.defaultMaxPower : Math.min(ownMax, tier.defaultMaxPower);
        boolean noDefault = mechanism ? exemptFromDefault
                : fullDrivePower && (tier == Tier.HOLD || tier == Tier.STAND && (!armed || runConfirmed));
        return Math.min(base, TuneLimits.teamMax(noDefault));
    }

    /** The time limit in seconds. */
    public double timeLimit() {
        return timeLimitS;
    }

    // ------------------------------------------------------------------------------------------------ run

    /**
     * Starts a run: the time limit starts now. Returns false (and {@link #reason()} says why) in competition mode, for a
     * mechanism guard without a top encoder speed, after a stop until {@link #confirmed} has seen A pressed again, and
     * for full drive power in {@link Tier#STAND} until it has seen A before this run. While the guard is armed it changes
     * nothing and returns true (the time limit and the stall rule keep running).
     */
    public boolean arm() {
        try {
            boolean off = Kinetic.off();
            if (armed && !off) return true;
            if (armed) {
                trip(STOP_COMPETITION); // like mustStop: a run that competition mode ended needs A again
                return false;
            }
            if (off) {
                reason = REFUSED_COMPETITION;
                return false;
            }
            if (mechanism && !(topSpeed > 0 && !Double.isInfinite(topSpeed))) {
                reason = REFUSED_TOP_SPEED;
                return false;
            }
            if (needConfirm) {
                reason = REFUSED_CONFIRM;
                return false;
            }
            if (fullDrivePower && !mechanism && tier == Tier.STAND && !personConfirmed) {
                reason = REFUSED_FULL_POWER;
                return false;
            }
            runConfirmed = personConfirmed;
            personConfirmed = false;
            linkAlive(); // a link that is there now counts from here on; one that is lost stops the run in the first loop
            stalling = false;
            clearing = false;
            movedOnce = false;
            fresh = true;
            confirmFresh = true;
            armNanos = clock.nanoTime();
            everArmed = true;
            reason = null;
            armed = true;
            return true;
        } catch (Throwable t) {
            armed = false;
            reason = NOT_ARMED;
            Kinetic.failOnce("KineticTestGuard.arm", "", t);
            return false;
        }
    }

    /**
     * Ends the run (your loop finished): {@link #mustStop} returns true until the next arm, and {@link #reason()} is
     * {@link #ENDED} unless a rule had already stopped the run.
     */
    public void disarm() {
        armed = false;
        linkSeen = false;
        confirmFresh = true;
        if (reason == null) reason = ENDED;
    }

    /** True between {@link #arm()} and the first stop. */
    public boolean armed() {
        return armed;
    }

    /** Why the run stopped or was refused (one short sentence for the Driver Station), or null while it is armed. */
    public String reason() {
        return reason;
    }

    /** Seconds since {@link #arm()} (0 when it never armed). */
    public double elapsedS() {
        if (!everArmed) return 0;
        try {
            return (clock.nanoTime() - armNanos) / 1e9;
        } catch (Throwable t) {
            return 0;
        }
    }

    /** {@code power} limited to plus or minus {@link #maxPower()}; 0 when the guard is not armed or power is NaN. */
    public double clamp(double power) {
        if (!armed || Double.isNaN(power)) return 0;
        double c = maxPower();
        if (power > c) return c;
        if (power < -c) return -c;
        return power;
    }

    /**
     * True on a new press of A on a gamepad a person holds, while no stop key is held: the "press A to start" gate.
     * The first call after building, arming, or stopping the guard only reads the buttons (so an A already held does not
     * count), and it is always false in competition mode. After a stop, {@link #arm()} waits for this to return true.
     * Allocates nothing.
     */
    public boolean confirmed(Object g1, Object g2) {
        try {
            if (Kinetic.off()) {
                if (!armed) reason = REFUSED_COMPETITION;
                return false;
            }
            int b1 = GamepadFeedback.buttons(g1), b2 = GamepadFeedback.buttons(g2);
            if (((b1 | b2) & GamepadFeedback.UNREADABLE) != 0) {
                logUnreadable((b1 & GamepadFeedback.UNREADABLE) != 0 ? g1 : g2);
                if (!armed) reason = REFUSED_UNREADABLE;
            }
            int k1 = b1 & ALL_KEYS, k2 = b2 & ALL_KEYS;
            if (confirmFresh) {
                confirmFresh = false;
                confirmPrev1 = k1;
                confirmPrev2 = k2;
                return false;
            }
            boolean press = (person(b1) && (k1 & A) != 0 && (confirmPrev1 & A) == 0)
                    || (person(b2) && (k2 & A) != 0 && (confirmPrev2 & A) == 0);
            confirmPrev1 = k1;
            confirmPrev2 = k2;
            boolean ok = press && ((k1 | k2) & STOP_KEYS) == 0;
            if (ok) {
                needConfirm = false;
                personConfirmed = true;
                linkSeen = true; // the press came over the link
            }
            return ok;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * True when the run must stop now: call it every loop with the power you are about to send (the largest one for a
     * drive) and the measured speed (in/s for a drive guard; the encoder speed for a mechanism guard; NaN when unknown).
     * Once true it stays true, and {@link #reason()} says why, until the next {@link #arm()}. Allocates nothing.
     */
    public boolean mustStop(Object g1, Object g2, double power, double speed) {
        return mustStop(g1, g2, power, speed, Double.NaN);
    }

    /**
     * {@link #mustStop(Object, Object, double, double)} for a drive test that turns: the robot counts as moving when its
     * speed is at least 1 in/s or its turn rate ({@code turnRateRadPerS}, radians per second, either sign; NaN when
     * unknown) is at least {@link #STALL_TURN_DEG_PER_S} degrees per second, so a turn in place does not read as a
     * stall. A mechanism guard ignores the turn rate. Allocates nothing.
     */
    public boolean mustStop(Object g1, Object g2, double power, double speed, double turnRateRadPerS) {
        if (!armed) {
            if (reason == null) reason = NOT_ARMED;
            return true;
        }
        try {
            if (Kinetic.off()) return trip(STOP_COMPETITION);
            long now = clock.nanoTime();
            int b1 = GamepadFeedback.buttons(g1), b2 = GamepadFeedback.buttons(g2);
            if (((b1 | b2) & GamepadFeedback.UNREADABLE) != 0) {
                logUnreadable((b1 & GamepadFeedback.UNREADABLE) != 0 ? g1 : g2);
                return trip(STOP_UNREADABLE);
            }
            if (fresh) {
                connected = (g1 != null && (b1 & GamepadFeedback.DISCONNECTED) == 0 ? 1 : 0)
                        | (g2 != null && (b2 & GamepadFeedback.DISCONNECTED) == 0 ? 2 : 0);
            }
            String keys = keys(b1, b2);
            if (keys != null) return trip(keys);
            if (((connected & 1) != 0 && (b1 & GamepadFeedback.DISCONNECTED) != 0)
                    || ((connected & 2) != 0 && (b2 & GamepadFeedback.DISCONNECTED) != 0)) {
                return trip(STOP_DISCONNECTED);
            }
            if (!linkAlive()) return trip(STOP_LINK);
            if (Double.isNaN(power) || Double.isInfinite(power)) return trip(STOP_BAD_POWER);
            double p = Math.abs(power);
            if (p > maxPower() + 1e-9) return trip(STOP_OVER_CAP);
            if (now - armNanos >= (long) (timeLimitS * 1e9)) return trip(STOP_TIME);
            boolean move = moving(speed, turnRateRadPerS);
            if (move && !movedOnce) {
                movedOnce = true;
                if (stallAfterMotion) { // the longer count before the first motion does not carry over
                    stalling = false;
                    clearing = false;
                }
            }
            if (p >= STALL_POWER && !move) {
                clearing = false;
                long limit = stallAfterMotion && !movedOnce ? STALL_BEFORE_MOTION_NANOS : STALL_NANOS;
                if (!stalling) {
                    stalling = true;
                    stallSince = now;
                } else if (now - stallSince >= limit) {
                    return trip(mechanism ? STOP_STALL_MECHANISM : STOP_STALL_DRIVE);
                }
            } else if (stalling) {
                if (!clearing) {
                    clearing = true;
                    clearSince = now;
                } else if (now - clearSince >= STALL_RESET_NANOS) {
                    stalling = false;
                    clearing = false;
                }
            }
            return false;
        } catch (Throwable t) {
            Kinetic.failOnce("KineticTestGuard.mustStop", "", t);
            return trip(STOP_GUARD_FAILED);
        }
    }

    // ------------------------------------------------------------------------------------------------ internals

    /**
     * False when the Driver Station link is lost: no heartbeat for {@link #LINK_LOST_S} s, though the link was there before,
     * now or earlier, or A must be held. True when the platform cannot tell, and for a robot without a Driver Station.
     */
    private boolean linkAlive() {
        double age = GamepadFeedback.linkAgeS();
        if (age <= LINK_LOST_S) linkSeen = true;
        return !(age > LINK_LOST_S && (linkSeen || tier == Tier.HOLD || age < Double.POSITIVE_INFINITY));
    }

    private boolean trip(String why) {
        armed = false;
        linkSeen = false;
        confirmFresh = true;
        needConfirm = true;
        reason = why;
        return true;
    }

    /** One warning in the robot log naming the class the guard cannot read (built once per guard, never per loop). */
    private void logUnreadable(Object pad) {
        if (unreadableLogged) return;
        unreadableLogged = true;
        try {
            Kinetic.logOnce("KineticTestGuard.unreadable", "warn", "KineticTestGuard could not read the buttons of a "
                    + (pad == null ? "gamepad" : pad.getClass().getName())
                    + ", so it stopped the run: pass the OpMode's gamepad1 and gamepad2.");
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    /** The key rules; null when none trips. Updates the last-seen keys. */
    private String keys(int b1, int b2) {
        int k1 = b1 & ALL_KEYS, k2 = b2 & ALL_KEYS;
        if (((k1 | k2) & STOP_KEYS) != 0) return STOP_KEY;
        if (fresh) {
            fresh = false;
            prev1 = k1;
            prev2 = k2;
        }
        int pressed = (k1 & ~prev1) | (k2 & ~prev2);
        prev1 = k1;
        prev2 = k2;
        int free = exempt | (tier == Tier.HOLD ? A : 0);
        if ((pressed & ~free) != 0) return STOP_NEW_KEY;
        if (tier == Tier.HOLD && !((person(b1) && (k1 & A) != 0) || (person(b2) && (k2 & A) != 0))) {
            return STOP_RELEASED;
        }
        return null;
    }

    /** Moving: a finite speed at its threshold or above, or (drive only) a finite turn rate at its threshold. */
    private boolean moving(double speed, double turnRate) {
        double s = Math.abs(speed); // NaN stays NaN, and NaN < anything is false
        if (s < Double.POSITIVE_INFINITY
                && (mechanism ? s >= STALL_MECHANISM_SHARE * topSpeed : s >= STALL_DRIVE_IN_PER_S)) {
            return true;
        }
        if (mechanism) return false;
        double w = Math.abs(turnRate);
        return w < Double.POSITIVE_INFINITY && w >= STALL_TURN_RAD_PER_S;
    }

    private static boolean person(int bits) {
        return (bits & GamepadFeedback.NOT_A_PERSON) == 0;
    }
}
