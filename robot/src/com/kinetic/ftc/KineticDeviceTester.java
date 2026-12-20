// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.Kinetic;
import com.kinetic.core.HubReader;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.TesterSnapshot;
import com.kinetic.core.TesterWatch;
import com.kinetic.tuning.TuneLimits;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.NormalizedColorSensor;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Built-in OpMode that lets the Device Tester on Kinetic's Hardware page drive single motors and servos. Commands are
 * accepted only while this OpMode is in INIT or running; they are applied on this OpMode's thread. Dead-man: a motor or
 * continuous servo stops when no power/velocity command arrived for it in the last second (the dashboard re-sends while
 * a control is held). Everything stops when the OpMode stops.
 *
 * <p>Guard (DIAGNOSTICS-SPEC §3.4): one {@link PowerGuard} per run, read through {@link KineticHooks#hubs()} (none
 * before an event loop attaches: then nothing is read and nothing trips). The first nonzero command of a hold runs
 * {@link PowerGuard#preRun} (no battery refuses; below 12 V is a telemetry warning only). At a motor's first nonzero
 * command its current alert is saved and set to the limit. While any motor or continuous servo has a nonzero command,
 * every 5th loop (about 10 Hz) feeds the commanded motors' current and current-alert flag and their hubs' input
 * voltage, and about once a second the hub warnings. A brownout, an unresponsive hub, a hub reset, or no battery stops
 * everything; an over-current or a stall stops that motor and disables it. While a trip is latched, nonzero power and
 * velocity are refused with the trip message; {@code clearFault} clears it and re-enables the disabled motors. When the
 * OpMode stops, every disabled motor is enabled again and every saved current alert is restored. Publishes
 * {@code Tester/Fault} (the trip message; empty when none and after the OpMode stops), {@code Tester/<motor>/peakA},
 * {@code Tester/<motor>/meanA}, and {@code Tester/MinV} (the statistics of the current or last hold).
 *
 * <p>Checks and servo setup (MECHANISM-TOOLS-SPEC §4.8 (d), (e), (g)):
 * <ul>
 * <li>{@code signCheck} (value = power 0.15 to 0.25): runs one motor forward for {@link #SIGN_MS} and publishes
 * {@code Tester/<motor>/SignCheck}: {@code ok} (the encoder counted up), {@code reversed} (it counted down),
 * {@code no encoder change}, or {@code current with no motion} (no change while the hold's mean current, with the
 * current checks on, reached {@link #STALL_AMPS}). Empty while it runs and when it was interrupted.</li>
 * <li>{@code pairNudge} (name = two motor names joined by {@code \n}, which a configuration name cannot contain; value =
 * power 0.05 to 0.4, either sign): runs both for {@link #PAIR_MS} and stops early when their encoder moves differ by more
 * than the larger of {@link #PAIR_TICKS} and {@link #PAIR_FRACTION} of the larger move. Publishes
 * {@code Tester/Pair/Result} as {@code <status>: <sentence>}, status {@code ok}, {@code diverged}, {@code opposite} (the
 * encoders counted in opposite directions), or {@code no encoder change}. Empty while it runs and when interrupted.</li>
 * <li>{@code servoMin}, {@code servoMax} (0 to 1): a clamp for this run; later {@code position} commands outside it are
 * clamped.</li>
 * <li>{@code pwmLow}, {@code pwmHigh} ({@link #PWM_MIN_US} to {@link #PWM_MAX_US} µs; the SDK default is 600 to 2,400):
 * the servo's PWM range ({@code PwmControl.setPwmRange}); {@code pwmEnable} (1 on, 0 off: the servo goes limp, the safe
 * state). When the OpMode stops, the range is put back and PWM that was off before is turned off again (the tester never
 * turns PWM on as it stops).</li>
 * </ul>
 * A sign check and a pair nudge run only while nothing else moves, use the same guard as a hold, and stop with
 * {@code stop}, a trip, a power or velocity command to one of their motors, a nonzero one to any other device, the
 * dead-man, competition mode, and the OpMode. While a trip is latched, {@code signCheck},
 * {@code pairNudge}, {@code pwmLow}, {@code pwmHigh}, and {@code pwmEnable} 1 are refused with the trip message;
 * {@code servoMin}, {@code servoMax}, and {@code pwmEnable} 0 never are.
 *
 * <p>Robot Check (DIAGNOSTICS-SPEC §4.11): {@code watch} (value 1 to start or keep watching, 0 to stop) reads one
 * sensor of the active configuration: an IMU (yaw and yaw rate), a distance sensor, a touch sensor, a digital channel,
 * or a normalized color sensor. The app resends it every 500 ms; {@link TesterWatch} keeps at most 4 sensors, reads
 * each at most 10 times a second, and ends a watch 2 s after its last resend and when this OpMode stops. Sensors are
 * read on this OpMode's thread only (the handler finds the device without initializing it), through cached reflection
 * like {@link FtcHubs}, and published as {@code Tester/Sensor/<name>/<field>}; a method this SDK lacks is never
 * published and is logged once as "Not reported by this SDK". A watch reads only: it drives no motor or servo and runs
 * no {@link PowerGuard} action.
 *
 * <p>Settings snapshot (MECHANISM-TOOLS-SPEC T25, item 11 S47): {@code snapshot} (the value is ignored) reads one motor,
 * servo, or continuous servo on this OpMode's thread and publishes {@code Tester/Snapshot/<name>} once, a JSON string
 * built by {@link TesterSnapshot}: the run mode, direction, zero-power behavior, PIDF per run mode and the position
 * tolerance (DcMotorEx), and the PWM range (a servo with PwmControl). A setting this SDK does not report is left out.
 * A snapshot reads only: it drives nothing, runs while the OpMode is in INIT or running, and is never refused for a
 * latched trip or a running check.
 *
 * <p>Output cap (SOLO-TESTING-SPEC §5 Phase C, QB-G26): every command that powers a motor or continuous servo stays
 * within the team's output cap ({@code Kinetic.tuning.maxPower}, or the Kinetic default 0.6 when the team's code sets
 * none; {@link TuneLimits#teamMax()}), the same maximum the tuning tests use. {@code power}, the sign check, and the pair
 * nudge are clamped to it; {@code velocity} to the cap times the motor's rated top speed from its motor type in the
 * configuration (refused when the type gives none). A clamped command's reply says so, and the Driver Station shows the
 * cap.
 *
 * <p>Competition mode: no device command at all (R704). The core refuses every hwSet; this OpMode drops anything
 * queued, stops what was running, and ends every watch.
 */
@TeleOp(name = "Kinetic Device Tester", group = "Kinetic")
public class KineticDeviceTester extends LinearOpMode {
    static final long DEADMAN_MS = 1000;
    static final long LOOP_MS = 20;
    /** Guard readings every 5th loop (about 10 Hz); hub warnings every 50th (about once a second). */
    static final int SAMPLE_EVERY = 5, WARNINGS_EVERY = 50;
    /** Sign check: the power range, the run time, and the mean current that, with no motion, means a jam. */
    static final double SIGN_MIN_POWER = 0.15, SIGN_MAX_POWER = 0.25, STALL_AMPS = 1.0;
    static final long SIGN_MS = 300;
    /** Encoder ticks that count as motion (sign check and pair nudge). */
    static final int MIN_TICKS = 5;
    /** Pair nudge: the power range (either sign), the run time, and the divergence that stops it. */
    static final double PAIR_MIN_POWER = 0.05, PAIR_MAX_POWER = 0.4, PAIR_FRACTION = 0.05;
    static final long PAIR_MS = 300;
    static final int PAIR_TICKS = 20;
    /** The PWM range a servo accepts here, in µs (the SDK default is 600 to 2,400). */
    static final double PWM_MIN_US = 500, PWM_MAX_US = 2500;
    static final String SIGN_OK = "ok", SIGN_REVERSED = "reversed", NO_CHANGE = "no encoder change",
            SIGN_STALLED = "current with no motion";
    static final String PAIR_OK = "ok", PAIR_DIVERGED = "diverged", PAIR_OPPOSITE = "opposite";
    static final String PAIR_TOPIC = "Tester/Pair/Result";
    /** Every hwSet prop this OpMode takes, for the unknown-prop error (KineticCore lists the same in its own). */
    static final String PROPS = "power, position, velocity, stop, currentLimit, clearFault, signCheck, pairNudge,"
            + " servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot";
    /** The props that name a device. */
    static final Set<String> DEVICE_PROPS = new HashSet<String>(Arrays.asList("power", "position", "velocity",
            "signCheck", "pairNudge", "servoMin", "servoMax", "pwmLow", "pwmHigh", "pwmEnable", "watch"));

    private static final class Cmd {
        final String name, prop;
        final double value;

        Cmd(String name, String prop, double value) {
            this.name = name;
            this.prop = prop;
            this.value = value;
        }
    }

    private static final class Active {
        String what;
        long lastMs;
        boolean deadman;
    }

    /** A sign check (b null) or a pair nudge in progress; OpMode thread only. */
    private static final class Run {
        final String a, b;
        final DcMotor ma, mb;
        final int startA, startB;
        final long startMs;

        Run(String a, DcMotor ma, int startA, String b, DcMotor mb, int startB, long startMs) {
            this.a = a;
            this.ma = ma;
            this.startA = startA;
            this.b = b;
            this.mb = mb;
            this.startB = startB;
            this.startMs = startMs;
        }

        boolean has(String name) {
            return name != null && (name.equals(a) || name.equals(b));
        }
    }

    private final ConcurrentLinkedQueue<Cmd> queue = new ConcurrentLinkedQueue<Cmd>();
    private final Map<String, Active> active = new LinkedHashMap<String, Active>();
    private final Set<String> velocityMode = new HashSet<String>();
    private String lastMessage = "Waiting for commands";

    // the guard: one per run; the settings change live with currentLimit
    private final PowerGuard.Settings settings = new PowerGuard.Settings();
    private final PowerGuard guard = new PowerGuard(settings);
    /** Set by the handler when it queues clearFault, cleared when the OpMode thread applies it. */
    private volatile boolean clearPending;
    // OpMode thread only
    private FtcHubs hubs;
    private final Map<String, Double> savedAlert = new LinkedHashMap<String, Double>();
    private final Map<String, DcMotorEx> disabled = new LinkedHashMap<String, DcMotorEx>();
    private PowerGuard.Trip handledTrip;
    private String batteryNote;
    private String faultSent;
    private int holdLoops;
    private Run run;
    /** PWM range and on or off state before this run first changed them (see {@link #restore}). */
    private final Map<String, PwmControl.PwmRange> savedPwm = new LinkedHashMap<String, PwmControl.PwmRange>();
    private final Map<String, Boolean> savedPwmOn = new LinkedHashMap<String, Boolean>();

    // shared with the handler thread
    /** True while a motor or continuous servo has a nonzero command or a check runs (updated every loop). */
    private volatile boolean busy;
    /** Session clamp per servo, {min, max}; replaced, never changed in place. */
    private final Map<String, double[]> clamps = new ConcurrentHashMap<String, double[]>();
    /** The PWM range asked for per servo, {low, high} in µs; replaced, never changed in place. */
    private final Map<String, double[]> pwmAsked = new ConcurrentHashMap<String, double[]>();

    private HardwareDevice find(String name) {
        HardwareDevice d = hardwareMap.tryGet(DcMotor.class, name);
        if (d == null) d = hardwareMap.tryGet(CRServo.class, name);
        if (d == null) d = hardwareMap.tryGet(Servo.class, name);
        return d;
    }

    private DcMotorEx motorEx(String name) {
        try {
            return name == null ? null : hardwareMap.tryGet(DcMotorEx.class, name);
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * The fastest velocity (ticks/s) the output cap allows a motor: the cap times the motor's rated top speed from its
     * motor type in the configuration, or NaN when the type gives none. Never throws.
     */
    private double velocityCap(String name) {
        try {
            DcMotorEx m = motorEx(name);
            if (m == null || m.getMotorType() == null) return Double.NaN;
            double top = m.getMotorType().getAchieveableMaxTicksPerSecond();
            return top > 0 && !Double.isInfinite(top) ? top * TuneLimits.teamMax() : Double.NaN;
        } catch (Throwable t) {
            return Double.NaN;
        }
    }

    /** {@code v} within plus or minus {@code cap}. */
    private static double within(double v, double cap) {
        return v > cap ? cap : v < -cap ? -cap : v;
    }

    /** The refusal of a velocity the output cap cannot limit. */
    private static String noVelocityCap(String name) {
        return "'" + name + "' has no motor type with a top speed, so the output cap cannot limit its velocity: set"
                + " its motor type in the robot configuration";
    }

    private final HwSetHandler handler = new HwSetHandler() {
        @Override
        public String handle(String name, String prop, double value) {
            // the props without a device first: no hardware lookup, queued for the OpMode thread like the others
            if ("stop".equals(prop)) {
                queue.add(new Cmd(null, "stop", 0));
                return "Stopping all motors and continuous servos";
            }
            if ("clearFault".equals(prop)) {
                boolean tripped = guard.tripped() != null;
                clearPending = true;
                queue.add(new Cmd(null, "clearFault", 0));
                return tripped ? "Clearing the fault" : "No fault to clear";
            }
            if ("currentLimit".equals(prop)) {
                PowerGuard.checkCurrentLimit(value);
                queue.add(new Cmd(null, "currentLimit", value));
                return value == 0 ? "Current checks off for this session" : "Current limit " + amps(value) + " A";
            }
            if (TesterSnapshot.PROP.equals(prop)) return snapshotCommand(name); // reads only
            if (!DEVICE_PROPS.contains(prop)) {
                throw new IllegalArgumentException("Unknown property '" + prop + "' (use " + PROPS + ")");
            }
            if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
            if ("watch".equals(prop)) return watchCommand(name, value);
            if ("signCheck".equals(prop)) return signCheckCommand(name, value);
            if ("pairNudge".equals(prop)) return pairNudgeCommand(name, value);
            if ("servoMin".equals(prop) || "servoMax".equals(prop)) return clampCommand(name, prop, value);
            if ("pwmLow".equals(prop) || "pwmHigh".equals(prop)) return pwmRangeCommand(name, prop, value);
            if ("pwmEnable".equals(prop)) return pwmEnableCommand(name, value);
            HardwareDevice d = find(name);
            if (d == null) {
                throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                        + "' in the active configuration");
            }
            if ("power".equals(prop)) {
                if (!(d instanceof DcMotorSimple)) {
                    throw new IllegalArgumentException("'" + name + "' is a servo; set its position instead");
                }
            } else if ("position".equals(prop)) {
                if (!(d instanceof Servo)) {
                    throw new IllegalArgumentException("'" + name + "' is not a servo; set its power instead");
                }
            } else if (!(d instanceof DcMotorEx)) {
                throw new IllegalArgumentException("'" + name + "' does not support velocity control");
            }
            double vcap = "velocity".equals(prop) && value != 0 ? velocityCap(name) : Double.NaN;
            if ("velocity".equals(prop) && value != 0 && !(vcap > 0)) {
                throw new IllegalArgumentException(noVelocityCap(name));
            }
            if (value != 0 && !"position".equals(prop)) refuseWhileTripped();
            queue.add(new Cmd(name, prop, value));
            if ("position".equals(prop)) {
                double[] c = clamps.get(name);
                double p = clampPosition(name, value);
                if (c != null && p != Math.max(0, Math.min(1, value))) {
                    return name + " position = " + format(p) + " (clamped to the marked range " + format(c[0])
                            + " to " + format(c[1]) + ")";
                }
            }
            double sent = "power".equals(prop) ? TuneLimits.clampPower(value, 1.0)
                    : "velocity".equals(prop) && value != 0 ? within(value, vcap) : value;
            if (sent != ("power".equals(prop) ? Math.max(-1, Math.min(1, value)) : value)) {
                return name + " " + prop + " = " + format(sent) + ", limited by the output cap";
            }
            return name + " " + prop + " = " + format(value);
        }
    };

    // ------------------------------------------------------------------------------------------------ check commands
    // handler thread: validate, then queue for the OpMode thread

    /** While a trip is latched (and no Clear is on its way), a command that can move something is refused. */
    private void refuseWhileTripped() {
        PowerGuard.Trip t = guard.tripped();
        if (t != null && !clearPending) throw new IllegalStateException(t.message);
    }

    private void refuseWhileBusy(String what) {
        if (busy) {
            throw new IllegalStateException("Stop the other motors first: the " + what + " runs only while nothing"
                    + " else moves");
        }
    }

    /** The motor named, for a check that reads its encoder. */
    private DcMotor checkMotor(String name, String what) {
        HardwareDevice d = find(name);
        if (d == null) {
            throw new IllegalArgumentException("No motor named '" + name + "' in the active configuration");
        }
        if (!(d instanceof DcMotor)) {
            throw new IllegalArgumentException("'" + name + "' is not a motor; the " + what + " needs a motor and its"
                    + " encoder");
        }
        return (DcMotor) d;
    }

    private String signCheckCommand(String name, double value) {
        if (value < SIGN_MIN_POWER || value > SIGN_MAX_POWER) {
            throw new IllegalArgumentException("The sign check power must be " + SIGN_MIN_POWER + " to "
                    + SIGN_MAX_POWER + " (got " + format(value) + ")");
        }
        checkMotor(name, "sign check");
        refuseWhileTripped();
        refuseWhileBusy("sign check");
        queue.add(new Cmd(name, "signCheck", value));
        return "Sign check on " + name + " at power " + format(TuneLimits.clampPower(value, 1.0));
    }

    /** The two names of a pair nudge (joined by a line break); refused unless they are two different motors. */
    static String[] pairNames(String name) {
        int i = name == null ? -1 : name.indexOf('\n');
        if (i < 0 || name.indexOf('\n', i + 1) >= 0) {
            throw new IllegalArgumentException("The pair nudge needs two motor names joined by a line break");
        }
        String a = name.substring(0, i), b = name.substring(i + 1);
        if (a.isEmpty() || b.isEmpty()) {
            throw new IllegalArgumentException("The pair nudge needs two motor names joined by a line break");
        }
        if (a.equals(b)) throw new IllegalArgumentException("Pick two different motors for the pair nudge");
        return new String[] {a, b};
    }

    private String pairNudgeCommand(String name, double value) {
        double mag = Math.abs(value);
        if (mag < PAIR_MIN_POWER || mag > PAIR_MAX_POWER) {
            throw new IllegalArgumentException("The pair nudge power must be " + PAIR_MIN_POWER + " to "
                    + PAIR_MAX_POWER + ", forward or reverse (got " + format(value) + ")");
        }
        String[] ab = pairNames(name);
        checkMotor(ab[0], "pair nudge");
        checkMotor(ab[1], "pair nudge");
        refuseWhileTripped();
        refuseWhileBusy("pair nudge");
        queue.add(new Cmd(name, "pairNudge", value));
        return "Pair nudge on " + ab[0] + " and " + ab[1] + " at power " + format(TuneLimits.clampPower(value, 1.0));
    }

    private Servo positionalServo(String name, String what) {
        HardwareDevice d = find(name);
        if (d == null) throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
        if (!(d instanceof Servo)) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        return (Servo) d;
    }

    /** servoMin and servoMax take effect at once (no hardware call): later position commands are clamped. */
    private String clampCommand(String name, String prop, double value) {
        if (value < 0 || value > 1) {
            throw new IllegalArgumentException(prop + " must be 0 to 1 (got " + format(value) + ")");
        }
        positionalServo(name, "a range");
        double[] c = clamps.get(name);
        double lo = c == null ? 0 : c[0], hi = c == null ? 1 : c[1];
        if ("servoMin".equals(prop)) lo = value;
        else hi = value;
        if (lo >= hi) {
            throw new IllegalArgumentException("The servo minimum must be below its maximum (min " + format(lo)
                    + ", max " + format(hi) + ")");
        }
        clamps.put(name, new double[] {lo, hi});
        return name + " range " + format(lo) + " to " + format(hi);
    }

    /** A position inside 0 to 1 and the servo's session clamp. */
    private double clampPosition(String name, double value) {
        double p = Math.max(0, Math.min(1, value));
        double[] c = name == null ? null : clamps.get(name);
        return c == null ? p : Math.max(c[0], Math.min(c[1], p));
    }

    private PwmControl pwmServo(String name, String what) {
        HardwareDevice d = find(name);
        if (d == null) throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
        if (!(d instanceof Servo) && !(d instanceof CRServo)) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        if (!(d instanceof PwmControl)) {
            throw new IllegalArgumentException("'" + name + "' does not support " + what + " (a servo port on a REV"
                    + " hub does)");
        }
        return (PwmControl) d;
    }

    private String pwmRangeCommand(String name, String prop, double value) {
        if (value < PWM_MIN_US || value > PWM_MAX_US) {
            throw new IllegalArgumentException(prop + " must be " + us(PWM_MIN_US) + " to " + us(PWM_MAX_US)
                    + " µs (got " + us(value) + ")");
        }
        PwmControl p = pwmServo(name, "a PWM range");
        double[] r = pwmAsked.get(name);
        if (r == null) {
            PwmControl.PwmRange now = null;
            try {
                now = p.getPwmRange();
            } catch (Throwable ignored) {
            }
            PwmControl.PwmRange cur = now == null ? PwmControl.PwmRange.defaultRange : now;
            r = new double[] {cur.usPulseLower, cur.usPulseUpper};
        }
        double lo = "pwmLow".equals(prop) ? value : r[0], hi = "pwmHigh".equals(prop) ? value : r[1];
        if (lo >= hi) {
            throw new IllegalArgumentException("The PWM low must be below the PWM high (low " + us(lo) + " µs,"
                    + " high " + us(hi) + " µs)");
        }
        refuseWhileTripped();
        pwmAsked.put(name, new double[] {lo, hi});
        queue.add(new Cmd(name, prop, value));
        return name + " PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    private String pwmEnableCommand(String name, double value) {
        if (value != 0 && value != 1) {
            throw new IllegalArgumentException("pwmEnable needs 1 (on) or 0 (off) (got " + format(value) + ")");
        }
        pwmServo(name, "turning PWM on or off");
        if (value == 1) refuseWhileTripped(); // off is the safe state: never refused
        queue.add(new Cmd(name, "pwmEnable", value));
        return value == 1 ? name + " PWM on" : name + " PWM off (the servo goes limp)";
    }

    // ------------------------------------------------------------------------------------------------ settings snapshot

    /** snapshot on the handler thread: the device must be a motor, servo, or continuous servo; the OpMode thread reads it. */
    private String snapshotCommand(String name) {
        if (find(name) == null) {
            throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                    + "' in the active configuration");
        }
        queue.add(new Cmd(name, TesterSnapshot.PROP, 0));
        return TesterSnapshot.accepted(name);
    }

    /**
     * Reads one device's settings on this thread and publishes {@code Tester/Snapshot/<name>} once. Each read is on its
     * own: a getter this SDK or device lacks leaves that setting out. Moves nothing.
     */
    private void publishSnapshot(String name) {
        HardwareDevice d = find(name);
        if (d == null) return;
        TesterSnapshot s = new TesterSnapshot(name, FtcPlatform.typeOf(d), Math.round(KineticCore.now()));
        if (d instanceof DcMotor) {
            DcMotor m = (DcMotor) d;
            try {
                s.mode(m.getMode().name());
            } catch (Throwable ignored) {
            }
            try {
                s.zeroPower(m.getZeroPowerBehavior().name());
            } catch (Throwable ignored) {
            }
        }
        try {
            if (d instanceof DcMotorSimple) s.direction(((DcMotorSimple) d).getDirection().name());
            else if (d instanceof Servo) s.direction(((Servo) d).getDirection().name());
        } catch (Throwable ignored) {
        }
        if (d instanceof DcMotorEx) {
            DcMotorEx m = (DcMotorEx) d;
            for (String mode : TesterSnapshot.PIDF_MODES) {
                try {
                    PIDFCoefficients c = m.getPIDFCoefficients(DcMotor.RunMode.valueOf(mode));
                    if (c != null) s.pidf(mode, c.p, c.i, c.d, c.f);
                } catch (Throwable ignored) {
                }
            }
            try {
                s.positionTolerance(m.getTargetPositionTolerance());
            } catch (Throwable ignored) {
            }
        }
        if (d instanceof PwmControl) {
            try {
                PwmControl.PwmRange r = ((PwmControl) d).getPwmRange();
                if (r != null) s.pwm(r.usPulseLower, r.usPulseUpper);
            } catch (Throwable ignored) {
            }
        }
        Kinetic.put(TesterSnapshot.topic(name), s.json());
        lastMessage = TesterSnapshot.published(name);
    }

    // ------------------------------------------------------------------------------------------------ Robot Check watch

    /** The Robot Check's sensor watch: the limit, the 10 Hz gate, and the expiry (one implementation with the sim). */
    private final TesterWatch watch = new TesterWatch()
            .reader(TesterWatch.KIND_IMU, new TesterWatch.Reader() {
                @Override
                public int read(Object device, double[] out) throws Exception {
                    return readImu(device, out);
                }
            })
            .reader(TesterWatch.KIND_DISTANCE, new TesterWatch.Reader() {
                @Override
                public int read(Object device, double[] out) throws Exception {
                    return readNumber(FtcHubs.call(device, "getDistance", "MM"), out, TesterWatch.DISTANCE);
                }
            })
            .reader(TesterWatch.KIND_SWITCH, new TesterWatch.Reader() {
                @Override
                public int read(Object device, double[] out) throws Exception {
                    Object v = FtcHubs.call(device, device instanceof TouchSensor ? "isPressed" : "getState", null);
                    if (!(v instanceof Boolean)) return 1 << TesterWatch.STATE;
                    out[TesterWatch.STATE] = (Boolean) v ? 1 : 0;
                    return 0;
                }
            })
            .reader(TesterWatch.KIND_COLOR, new TesterWatch.Reader() {
                @Override
                public int read(Object device, double[] out) throws Exception {
                    Object c = FtcHubs.call(device, "getNormalizedColors", null);
                    return readField(c, "red", out, TesterWatch.RED) | readField(c, "green", out, TesterWatch.GREEN)
                            | readField(c, "blue", out, TesterWatch.BLUE) | readField(c, "alpha", out, TesterWatch.ALPHA);
                }
            })
            .resolver(new TesterWatch.Resolver() {
                @Override
                public Object resolve(String name, Object found) {
                    // on this OpMode's thread: the hardware map initializes an I2C device here, never on the server thread
                    return hardwareMap.tryGet(found.getClass(), name);
                }
            });

    /** Where the readings go: Tester/Sensor/<name>/<field>; a note is one Kinetic log line and the telemetry's Last. */
    private final TesterWatch.Sink sensorSink = new TesterWatch.Sink() {
        @Override
        public void number(String topic, double value, String units) {
            if (units.isEmpty()) Kinetic.put(topic, value);
            else Kinetic.put(topic, value, units);
        }

        @Override
        public void state(String topic, boolean value) {
            Kinetic.put(topic, value);
        }

        @Override
        public void note(String name, String text) {
            lastMessage = name + ": " + text;
            Kinetic.log("info", "tester", "Robot Check: " + name + ": " + text);
        }
    };

    /**
     * watch on the handler thread: value 0 ends it; value 1 keeps it (a resend) or finds the sensor in the active
     * configuration without initializing it (the OpMode thread does that before the first read) and starts it.
     */
    private String watchCommand(String name, double value) {
        if (value != 0 && value != 1) throw new IllegalArgumentException(TesterWatch.badValue(value));
        if (value == 0) return watch.unwatch(name);
        long now = watchClockMs();
        if (watch.refresh(name, now)) return "Watching " + name;
        HardwareDevice found = null;
        int kinds = 0;
        boolean named = false;
        for (HardwareDevice d : FtcPlatform.devicesOf(hardwareMap)) {
            Set<String> names;
            try {
                names = hardwareMap.getNamesOf(d);
            } catch (Throwable t) {
                continue;
            }
            if (names == null || !names.contains(name)) continue;
            named = true;
            int k = sensorKinds(d);
            if (k != 0) {
                found = d;
                kinds = k;
                break;
            }
        }
        if (found == null) {
            throw new IllegalArgumentException(named ? TesterWatch.notASensor(name) : TesterWatch.noSensor(name));
        }
        return watch.watch(name, kinds, found, now);
    }

    /**
     * The watch's clock, in ms: monotonic, so a Driver Station time sync that moves the wall clock neither stalls the
     * 10 Hz reads nor keeps a watch alive past its 2 s expiry.
     */
    private static long watchClockMs() {
        return System.nanoTime() / 1000000L;
    }

    /** The Robot Check kinds of a device ({@code TesterWatch.KIND_*} bits; 0 for none). */
    static int sensorKinds(Object d) {
        int k = 0;
        if (d instanceof IMU) k |= TesterWatch.KIND_IMU;
        if (d instanceof DistanceSensor) k |= TesterWatch.KIND_DISTANCE;
        if (d instanceof TouchSensor || d instanceof DigitalChannel) k |= TesterWatch.KIND_SWITCH;
        if (d instanceof NormalizedColorSensor) k |= TesterWatch.KIND_COLOR;
        return k;
    }

    /** IMU yaw (degrees) and yaw rate (degrees per second) through cached reflection; returns the missing fields. */
    static int readImu(Object imu, double[] out) throws Exception {
        int missing = 0;
        Object angles = FtcHubs.call(imu, "getRobotYawPitchRollAngles", null);
        missing |= readNumber(angles == null ? null : FtcHubs.call(angles, "getYaw", "DEGREES"), out, TesterWatch.YAW);
        Object rates = FtcHubs.call(imu, "getRobotAngularVelocity", "DEGREES");
        missing |= readField(rates, "zRotationRate", out, TesterWatch.ANGULAR_VELOCITY);
        return missing;
    }

    /** A number into out[field]; anything else (the method is missing) is that field's missing bit. */
    static int readNumber(Object v, double[] out, int field) {
        if (!(v instanceof Number)) return 1 << field;
        out[field] = ((Number) v).doubleValue();
        return 0;
    }

    private static final Object NO_FIELD = new Object();
    private static final Map<String, Object> FIELD_CACHE = new ConcurrentHashMap<String, Object>();

    /** A public number field ({@code zRotationRate}, {@code red}, ...) into out[field], looked up once per class. */
    static int readField(Object target, String name, double[] out, int field) throws Exception {
        if (target == null) return 1 << field;
        Class<?> c = target.getClass();
        String key = c.getName() + '#' + name;
        Object f = FIELD_CACHE.get(key);
        if (f == null) {
            try {
                f = c.getField(name);
            } catch (Throwable t) {
                f = NO_FIELD;
            }
            FIELD_CACHE.put(key, f);
        }
        if (f == NO_FIELD) return 1 << field;
        return readNumber(((Field) f).get(target), out, field);
    }

    private static String format(double v) {
        return String.format(Locale.US, "%.3f", v);
    }

    private static String us(double v) {
        return String.format(Locale.US, "%,.0f", v);
    }

    private static String amps(double v) {
        return String.format(Locale.US, "%.1f", v);
    }

    @Override
    public void runOpMode() {
        KineticCore core = KineticCore.get();
        core.setHwSetHandler(handler);
        try {
            publishFault();
            while (!isStopRequested()) {
                if (core.off()) {
                    competitionStop();
                } else {
                    Cmd c;
                    while ((c = queue.poll()) != null) apply(c);
                    watch.step(watchClockMs(), sensorSink); // reads only, on this thread
                }
                stepRun();
                enforceDeadman();
                if (anyPowered()) {
                    holdLoops++;
                    if (holdLoops % SAMPLE_EVERY == 0) sample(holdLoops % WARNINGS_EVERY == SAMPLE_EVERY);
                } else {
                    holdLoops = 0;
                }
                busy = run != null || anyPowered();
                publishFault();
                showTelemetry();
                sleep(LOOP_MS);
            }
        } finally {
            if (core.hwSetHandler() == handler) core.setHwSetHandler(null);
            watch.clear(); // every watch ends with the OpMode
            run = null; // interrupted: its result topic stays empty
            stopAll();
            restore();
            // the latch ends with this run (the next run has a new guard), and Clear is refused once the OpMode stops
            Kinetic.put("Tester/Fault", "");
        }
    }

    // ------------------------------------------------------------------------------------------------ commands

    private void apply(Cmd c) {
        try {
            long now = System.currentTimeMillis();
            if ("stop".equals(c.prop)) {
                run = null;
                stopAll();
                active.clear();
                busy = false;
                lastMessage = "Stopped everything";
                return;
            }
            if ("clearFault".equals(c.prop)) {
                clearFault();
                return;
            }
            if ("currentLimit".equals(c.prop)) {
                setLimit(c.value);
                return;
            }
            if ("signCheck".equals(c.prop) || "pairNudge".equals(c.prop)) {
                startRun(c);
                return;
            }
            if ("pwmLow".equals(c.prop) || "pwmHigh".equals(c.prop) || "pwmEnable".equals(c.prop)) {
                applyPwm(c);
                return;
            }
            if (TesterSnapshot.PROP.equals(c.prop)) {
                publishSnapshot(c.name); // reads only: a running check and the holds go on
                return;
            }
            if (run != null && ("power".equals(c.prop) || "velocity".equals(c.prop))
                    && (run.has(c.name) || c.value != 0)) {
                cancelRun(); // the user took one of its motors over, or started another device: a check runs alone
            }
            HardwareDevice d = find(c.name);
            if (d == null) return;
            double vcap = "velocity".equals(c.prop) && c.value != 0 ? velocityCap(c.name) : Double.NaN;
            if ("velocity".equals(c.prop) && c.value != 0 && !(vcap > 0)) {
                lastMessage = "Refused " + c.name + ": " + noVelocityCap(c.name);
                return;
            }
            boolean nonzero = c.value != 0 && ("power".equals(c.prop) || "velocity".equals(c.prop));
            if (nonzero) {
                // a trip may have latched after the handler accepted this command
                PowerGuard.Trip t = guard.tripped();
                if (t != null) {
                    lastMessage = "Refused " + c.name + ": " + t.message;
                    return;
                }
                if (!anyPowered() && startHold() != null) return;
                if (d instanceof DcMotorEx) armAlert(c.name, (DcMotorEx) d);
            }
            Active a = active.get(c.name);
            if (a == null) {
                a = new Active();
                active.put(c.name, a);
            }
            a.lastMs = now;
            if ("power".equals(c.prop)) {
                double p = TuneLimits.clampPower(c.value, 1.0); // the team's output cap (QB-G26)
                if (d instanceof DcMotor && velocityMode.remove(c.name)) {
                    ((DcMotor) d).setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
                }
                ((DcMotorSimple) d).setPower(p);
                a.what = "power " + format(p);
                a.deadman = p != 0;
            } else if ("position".equals(c.prop)) {
                double p = clampPosition(c.name, c.value);
                ((Servo) d).setPosition(p);
                a.what = "position " + format(p);
                a.deadman = false;
            } else if ("velocity".equals(c.prop)) {
                DcMotorEx m = (DcMotorEx) d;
                double v = c.value == 0 ? 0 : within(c.value, vcap); // the output cap times the rated top speed
                if (velocityMode.add(c.name)) m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
                m.setVelocity(v);
                a.what = "velocity " + String.format(Locale.US, "%.0f", v) + " ticks/s";
                a.deadman = v != 0;
            }
            lastMessage = c.name + ": " + a.what;
        } catch (Throwable t) {
            lastMessage = "Error on " + c.name + ": " + t.getMessage();
        }
    }

    // ------------------------------------------------------------------------------------------------ checks

    /** Starts a sign check or a pair nudge: alone, through the hold's guard, at power, from the encoders' readings. */
    private void startRun(Cmd c) {
        boolean pair = "pairNudge".equals(c.prop);
        String[] names = pair ? pairNames(c.name) : new String[] {c.name};
        String what = pair ? "pair nudge" : "sign check";
        if (run != null || anyPowered()) {
            lastMessage = "Refused the " + what + ": stop the other motors first";
            return;
        }
        PowerGuard.Trip t = guard.tripped();
        if (t != null) {
            lastMessage = "Refused the " + what + ": " + t.message;
            return;
        }
        DcMotor[] motors = new DcMotor[names.length];
        for (int i = 0; i < names.length; i++) {
            HardwareDevice d = find(names[i]);
            if (!(d instanceof DcMotor)) {
                lastMessage = "Refused the " + what + ": '" + names[i] + "' is not a motor";
                return;
            }
            motors[i] = (DcMotor) d;
        }
        // empty until this one finishes, so the app waits for a new value
        Kinetic.put(pair ? PAIR_TOPIC : signTopic(names[0]), "");
        if (startHold() != null) return;
        int[] start = new int[names.length];
        for (int i = 0; i < names.length; i++) {
            if (motors[i] instanceof DcMotorEx) armAlert(names[i], (DcMotorEx) motors[i]);
            if (velocityMode.remove(names[i])) motors[i].setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
            start[i] = motors[i].getCurrentPosition();
        }
        long now = System.currentTimeMillis();
        double p = TuneLimits.clampPower(c.value, 1.0); // the team's output cap (QB-G26)
        for (int i = 0; i < names.length; i++) {
            motors[i].setPower(p);
            Active a = active.get(names[i]);
            if (a == null) {
                a = new Active();
                active.put(names[i], a);
            }
            a.lastMs = now;
            a.deadman = true;
            a.what = what + " at power " + format(p);
        }
        run = pair ? new Run(names[0], motors[0], start[0], names[1], motors[1], start[1], now)
                : new Run(names[0], motors[0], start[0], null, null, 0, now);
        busy = true;
        lastMessage = pair ? "Pair nudge: " + names[0] + " and " + names[1] : "Sign check: " + names[0];
    }

    static String signTopic(String motor) {
        return "Tester/" + motor + "/SignCheck";
    }

    /** One loop of the running check: ends it on time, or a pair nudge early when the encoders diverge. */
    private void stepRun() {
        Run r = run;
        if (r == null) return;
        // stopped by something else (a trip, the dead-man, stop): nothing to report
        if (!running(r.a) || (r.b != null && !running(r.b))) {
            cancelRun();
            return;
        }
        long elapsed = System.currentTimeMillis() - r.startMs;
        try {
            if (r.b == null) {
                if (elapsed >= SIGN_MS) finishSign(r);
            } else {
                stepPair(r, elapsed);
            }
        } catch (Throwable t) {
            cancelRun();
            lastMessage = "Error during the check: " + t.getMessage();
        }
    }

    private boolean running(String name) {
        Active a = active.get(name);
        return a != null && a.deadman;
    }

    private void finishSign(Run r) {
        int delta = r.ma.getCurrentPosition() - r.startA;
        endRun(r);
        double mean = guard.meanAmps(r.a);
        String result = signResult(delta, settings.currentCheck, mean);
        Kinetic.put(signTopic(r.a), result);
        Active a = active.get(r.a);
        if (a != null) a.what = "sign check: " + result + " (" + delta + " ticks)";
        lastMessage = "Sign check " + r.a + ": " + result + " (" + delta + " ticks)";
    }

    /**
     * The sign check's text: {@code ok} when the encoder counted up at least {@link #MIN_TICKS}, {@code reversed} when it
     * counted down as far, otherwise {@code current with no motion} when the current checks are on and the mean current
     * reached {@link #STALL_AMPS}, or {@code no encoder change}. An unknown mean (NaN) is never a stall.
     */
    static String signResult(int delta, boolean currentCheck, double meanAmps) {
        if (delta >= MIN_TICKS) return SIGN_OK;
        if (delta <= -MIN_TICKS) return SIGN_REVERSED;
        if (currentCheck && !Double.isNaN(meanAmps) && meanAmps >= STALL_AMPS) return SIGN_STALLED;
        return NO_CHANGE;
    }

    private void stepPair(Run r, long elapsed) {
        int da = r.ma.getCurrentPosition() - r.startA, db = r.mb.getCurrentPosition() - r.startB;
        boolean diverged = pairDiverged(da, db);
        if (!diverged && elapsed < PAIR_MS) return;
        endRun(r);
        String result = pairResult(r.a, da, r.b, db, diverged, elapsed);
        Kinetic.put(PAIR_TOPIC, result);
        lastMessage = "Pair nudge " + result;
    }

    /** True when the two moves differ by more than the larger of {@link #PAIR_TICKS} and 5% of the larger move. */
    static boolean pairDiverged(int da, int db) {
        double move = Math.max(Math.abs((double) da), Math.abs((double) db));
        return Math.abs((double) da - db) > Math.max(PAIR_TICKS, PAIR_FRACTION * move);
    }

    /**
     * The pair nudge's {@code <status>: <sentence>} text. Opposite directions (both moved at least {@link #MIN_TICKS})
     * are {@code opposite} whether or not the moves diverged past the threshold: a small opposite move is never ok.
     */
    static String pairResult(String a, int da, String b, int db, boolean diverged, long ms) {
        String moves = a + " moved " + da + " and " + b + " " + db + " ticks";
        String after = String.format(Locale.US, "%.2f", ms / 1000.0);
        boolean opposite = Math.abs(da) >= MIN_TICKS && Math.abs(db) >= MIN_TICKS && (da > 0) != (db > 0);
        if (opposite) {
            return PAIR_OPPOSITE + ": " + moves + ", in opposite directions" + (diverged ? " (stopped after " + after
                    + " s)" : "") + "; reverse one of them in your code or check the encoder wiring";
        }
        if (diverged) return PAIR_DIVERGED + ": " + moves + "; stopped after " + after + " s";
        if (Math.abs(da) < MIN_TICKS && Math.abs(db) < MIN_TICKS) return NO_CHANGE + ": " + moves;
        return PAIR_OK + ": " + moves + " together";
    }

    /** Ends a run normally: its motors at 0, no longer held. */
    private void endRun(Run r) {
        run = null;
        stopRunMotor(r.a);
        if (r.b != null) stopRunMotor(r.b);
    }

    /** Interrupts the running check, if any (its result topic stays empty). */
    private void cancelRun() {
        Run r = run;
        if (r == null) return;
        endRun(r);
        for (String n : new String[] {r.a, r.b}) {
            Active a = n == null ? null : active.get(n);
            if (a != null) a.what = "stopped (check interrupted)";
        }
    }

    private void stopRunMotor(String name) {
        zero(name, find(name));
        Active a = active.get(name);
        if (a != null) a.deadman = false;
    }

    /** pwmLow, pwmHigh, and pwmEnable on the OpMode thread; the state before the first change is kept for stop. */
    private void applyPwm(Cmd c) {
        HardwareDevice d = find(c.name);
        if (!(d instanceof PwmControl)) return;
        PwmControl p = (PwmControl) d;
        if ("pwmEnable".equals(c.prop)) {
            if (c.value == 1) {
                PowerGuard.Trip t = guard.tripped();
                if (t != null) {
                    lastMessage = "Refused " + c.name + ": " + t.message;
                    return;
                }
            }
            if (!savedPwmOn.containsKey(c.name)) savedPwmOn.put(c.name, p.isPwmEnabled());
            if (c.value == 1) p.setPwmEnable();
            else p.setPwmDisable();
            lastMessage = c.name + ": PWM " + (c.value == 1 ? "on" : "off");
            return;
        }
        PowerGuard.Trip t = guard.tripped();
        if (t != null) {
            pwmAsked.remove(c.name); // not applied: the next pwmLow or pwmHigh starts from the servo's range
            lastMessage = "Refused " + c.name + ": " + t.message;
            return;
        }
        PwmControl.PwmRange cur = p.getPwmRange();
        if (cur == null) cur = PwmControl.PwmRange.defaultRange;
        if (!savedPwm.containsKey(c.name)) savedPwm.put(c.name, cur);
        double lo = "pwmLow".equals(c.prop) ? c.value : cur.usPulseLower;
        double hi = "pwmHigh".equals(c.prop) ? c.value : cur.usPulseUpper;
        if (lo >= hi) {
            pwmAsked.remove(c.name);
            lastMessage = "Refused " + c.name + ": the PWM low must be below the PWM high";
            return;
        }
        p.setPwmRange(new PwmControl.PwmRange(lo, hi, cur.usFrame));
        lastMessage = c.name + ": PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    /** True while any motor or continuous servo has a nonzero command (the dead-man is armed only then). */
    private boolean anyPowered() {
        for (Active a : active.values()) {
            if (a.deadman) return true;
        }
        return false;
    }

    private void enforceDeadman() {
        long now = System.currentTimeMillis();
        List<String> stopped = new ArrayList<String>();
        for (Map.Entry<String, Active> e : active.entrySet()) {
            Active a = e.getValue();
            if (a.deadman && now - a.lastMs > DEADMAN_MS) {
                zero(e.getKey(), find(e.getKey()));
                a.deadman = false;
                a.what = "stopped (no command for 1 s)";
                stopped.add(e.getKey());
            }
        }
        if (!stopped.isEmpty()) lastMessage = "Dead-man stop: " + stopped;
    }

    /** Power (and, in velocity mode, velocity) 0 on one device; never throws. */
    private void zero(String name, HardwareDevice d) {
        try {
            if (d instanceof DcMotorEx && velocityMode.contains(name)) ((DcMotorEx) d).setVelocity(0);
            if (d instanceof DcMotorSimple) ((DcMotorSimple) d).setPower(0);
        } catch (Throwable ignored) {
        }
    }

    private void stopAll() {
        try {
            for (DcMotor m : hardwareMap.getAll(DcMotor.class)) {
                try {
                    m.setPower(0);
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
        try {
            for (CRServo s : hardwareMap.getAll(CRServo.class)) {
                try {
                    s.setPower(0);
                } catch (Throwable ignored) {
                }
            }
        } catch (Throwable ignored) {
        }
    }

    /** Competition mode (R704): drops anything queued and stops whatever was running; no other device command. */
    private void competitionStop() {
        queue.clear();
        watch.clear();
        clearPending = false; // a clearFault was dropped: the latch stays, refused again until the next Clear
        run = null; // interrupted: its result topic stays empty
        if (active.isEmpty()) return;
        stopAll();
        active.clear();
        lastMessage = "Competition mode is on: the Device Tester sends no device commands (R704)";
    }

    // ------------------------------------------------------------------------------------------------ guard

    /**
     * The first nonzero command of a hold: new statistics, the pre-run check (no battery refuses; a low battery is a
     * warning), and the warning baseline. Returns the trip that refuses the command, or null.
     */
    private PowerGuard.Trip startHold() {
        hubs = KineticHooks.hubs();
        guard.start(System.nanoTime());
        holdLoops = 0;
        PowerGuard.Trip t = guard.preRun(hubs);
        batteryNote = PowerGuard.lowBatteryWarning(guard.preRunVolts());
        if (t != null) onTrip(t);
        return t;
    }

    /** At a motor's first nonzero command: saves its current alert and sets it to the limit (when the checks are on). */
    private void armAlert(String name, DcMotorEx m) {
        if (!settings.currentCheck || savedAlert.containsKey(name)) return;
        try {
            double before = m.getCurrentAlert(CurrentUnit.AMPS);
            m.setCurrentAlert(settings.motorAmps, CurrentUnit.AMPS);
            savedAlert.put(name, before);
        } catch (Throwable ignored) {
            // an SDK or motor without the alert: the current reading still guards it
        }
    }

    /** currentLimit on the OpMode thread: the guard's limit, and the alert of every motor already armed. */
    private void setLimit(double limit) {
        try {
            settings.currentLimit(limit);
        } catch (IllegalArgumentException e) {
            lastMessage = e.getMessage();
            return;
        }
        for (Iterator<Map.Entry<String, Double>> it = savedAlert.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<String, Double> e = it.next();
            DcMotorEx m = motorEx(e.getKey());
            if (m == null) continue;
            try {
                if (settings.currentCheck) {
                    m.setCurrentAlert(limit, CurrentUnit.AMPS);
                } else {
                    // checks off: the motor's own alert back now (armed again when the checks come back on)
                    m.setCurrentAlert(e.getValue(), CurrentUnit.AMPS);
                    it.remove();
                }
            } catch (Throwable ignored) {
            }
        }
        lastMessage = settings.currentCheck ? "Current limit " + amps(limit) + " A" : "Current checks off";
    }

    /** One guard pass: the commanded motors' current and alert flag, their hubs' input, and (when asked) warnings. */
    private void sample(boolean withWarnings) {
        long now = System.nanoTime();
        HubReader r = hubs;
        Set<String> hubNames = new LinkedHashSet<String>();
        for (Map.Entry<String, Active> e : active.entrySet()) {
            if (!e.getValue().deadman) continue;
            String name = e.getKey();
            HardwareDevice d = find(name);
            if (d == null) continue;
            if (d instanceof DcMotorEx) {
                if (r != null) guard.motor(name, r.motorAmps(name), now);
                if (savedAlert.containsKey(name)) {
                    try {
                        guard.alert(name, ((DcMotorEx) d).isOverCurrent(), now);
                    } catch (Throwable ignored) {
                        // unknown: neither a flag nor a reset of the count
                    }
                }
            }
            String hub = hubs == null ? null : hubs.hubOf(d);
            if (hub != null) hubNames.add(hub);
        }
        if (r != null) {
            if (hubNames.isEmpty()) hubNames.addAll(r.hubNames()); // the motor-to-hub map is unknown: every hub
            for (String hub : hubNames) guard.hub(hub, r.inputVolts(hub), r.notResponding(hub), now);
            if (withWarnings) guard.warnings(r.warnings());
        }
        publishStats();
        PowerGuard.Trip t = guard.tripped();
        if (t != null && t != handledTrip) onTrip(t);
    }

    /** Acts on a new trip: a motor trip stops and disables that motor; any other trip stops everything. */
    private void onTrip(PowerGuard.Trip t) {
        handledTrip = t;
        cancelRun(); // both motors of a pair stop, not only the one that tripped
        boolean motorTrip = PowerGuard.Trip.OVER_CURRENT.equals(t.kind) || PowerGuard.Trip.STALL.equals(t.kind);
        DcMotorEx m = motorTrip ? motorEx(t.what) : null;
        if (m != null) {
            zero(t.what, m);
            try {
                m.setMotorDisable();
                disabled.put(t.what, m);
            } catch (Throwable ignored) {
                // the power is 0 either way
            }
            Active a = active.get(t.what);
            if (a != null) {
                a.deadman = false;
                a.what = "stopped and disabled (" + t.kind + ")";
            }
        } else {
            stopAll();
            for (Active a : active.values()) {
                if (!a.deadman) continue;
                a.deadman = false;
                a.what = "stopped (" + t.kind + ")";
            }
        }
        lastMessage = t.message;
        publishFault();
    }

    /** clearFault on the OpMode thread: drops the latch and enables every disabled motor again. */
    private void clearFault() {
        boolean was = guard.tripped() != null;
        guard.clear();
        handledTrip = null;
        clearPending = false;
        List<String> enabled = enableDisabled();
        lastMessage = !was ? "No fault to clear" : enabled.isEmpty() ? "Fault cleared"
                : "Fault cleared; enabled again: " + enabled;
        publishFault();
    }

    private List<String> enableDisabled() {
        List<String> names = new ArrayList<String>();
        for (Map.Entry<String, DcMotorEx> e : disabled.entrySet()) {
            try {
                e.getValue().setMotorEnable();
                names.add(e.getKey());
            } catch (Throwable ignored) {
            }
        }
        disabled.clear();
        return names;
    }

    /**
     * OpMode stop: every disabled motor enabled again, every saved current alert restored, every changed PWM range put
     * back, and PWM that was off before this run turned off again (never turned on).
     */
    private void restore() {
        enableDisabled();
        for (Map.Entry<String, Double> e : savedAlert.entrySet()) {
            DcMotorEx m = motorEx(e.getKey());
            if (m == null) continue;
            try {
                m.setCurrentAlert(e.getValue(), CurrentUnit.AMPS);
            } catch (Throwable ignored) {
            }
        }
        savedAlert.clear();
        for (Map.Entry<String, PwmControl.PwmRange> e : savedPwm.entrySet()) {
            PwmControl p = pwmControl(e.getKey());
            if (p == null) continue;
            try {
                p.setPwmRange(e.getValue());
            } catch (Throwable ignored) {
            }
        }
        savedPwm.clear();
        for (Map.Entry<String, Boolean> e : savedPwmOn.entrySet()) {
            if (e.getValue()) continue;
            PwmControl p = pwmControl(e.getKey());
            if (p == null) continue;
            try {
                p.setPwmDisable();
            } catch (Throwable ignored) {
            }
        }
        savedPwmOn.clear();
        pwmAsked.clear();
        clamps.clear();
    }

    private PwmControl pwmControl(String name) {
        try {
            HardwareDevice d = find(name);
            return d instanceof PwmControl ? (PwmControl) d : null;
        } catch (Throwable t) {
            return null;
        }
    }

    private void publishFault() {
        PowerGuard.Trip t = guard.tripped();
        String f = t == null ? "" : t.message;
        if (f.equals(faultSent)) return;
        faultSent = f;
        Kinetic.put("Tester/Fault", f);
    }

    private void publishStats() {
        for (String name : active.keySet()) {
            double peak = guard.peakAmps(name), mean = guard.meanAmps(name);
            if (!Double.isNaN(peak)) Kinetic.put("Tester/" + name + "/peakA", peak, "A");
            if (!Double.isNaN(mean)) Kinetic.put("Tester/" + name + "/meanA", mean, "A");
        }
        double v = guard.minVolts();
        if (!Double.isNaN(v)) Kinetic.put("Tester/MinV", v, "V");
    }

    // ------------------------------------------------------------------------------------------------ telemetry

    private void showTelemetry() {
        telemetry.addLine("Kinetic Device Tester (" + (isStarted() ? "running" : "INIT") + ")");
        telemetry.addLine("Use the Device Tester on the Hardware page in Kinetic to drive one motor or servo at a"
                + " time.");
        telemetry.addLine("Motors and continuous servos stop when no command arrives for 1 second.");
        telemetry.addLine(TuneLimits.outputCapLine());
        PowerGuard.Trip t = guard.tripped();
        if (t != null) telemetry.addData("Fault", t.message);
        if (batteryNote != null) telemetry.addData("Battery", batteryNote);
        telemetry.addData("Current limit", settings.currentCheck ? amps(settings.motorAmps) + " A" : "off");
        telemetry.addData("Last", lastMessage);
        String watched = watch.watchedList();
        if (!watched.isEmpty()) telemetry.addData("Watching", watched);
        if (active.isEmpty()) {
            telemetry.addLine("No device is active.");
        } else {
            for (Map.Entry<String, Active> e : active.entrySet()) telemetry.addData(e.getKey(), e.getValue().what);
        }
        for (Map.Entry<String, double[]> e : clamps.entrySet()) {
            telemetry.addData(e.getKey() + " range", format(e.getValue()[0]) + " to " + format(e.getValue()[1]));
        }
        telemetry.update();
    }
}
