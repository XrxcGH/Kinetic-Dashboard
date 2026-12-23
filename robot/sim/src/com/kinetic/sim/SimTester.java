// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.PowerGuard;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.tuning.TuneLimits;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.sim.SimMath.clamp;
import static com.kinetic.sim.SimMath.format3;
import static com.kinetic.sim.SimMath.round3;

/**
 * The simulated Device Tester: the app's hwSet commands with the robot's limits, texts, and topics
 * ({@code KineticDeviceTester}), its power guard, sign check and pair nudge, and servo setup. The handler runs on the
 * server thread; everything that moves a device runs on the sim thread.
 */
final class SimTester {
    static final int P_POWER = 1, P_VELOCITY = 2;

    // The limits, texts, and topics of KineticDeviceTester (DEVICE_TESTER_CHECKS, SIGN_CHECK_RESULTS, and
    // TESTER_PAIR_RESULT_TOPIC in app/shared/protocol.ts).

    /** Sign check: the power range, the run time, and the mean current that, with no motion, means a jam. */
    static final double SIGN_MIN_POWER = 0.15, SIGN_MAX_POWER = 0.25, STALL_AMPS = 1.0;
    static final long SIGN_MS = 300;
    /** Encoder ticks that count as motion (sign check and pair nudge). */
    static final int MIN_TICKS = 5;
    /** Pair nudge: the power range (either sign), the run time, and the divergence that stops it. */
    static final double PAIR_MIN_POWER = 0.05, PAIR_MAX_POWER = 0.4, PAIR_FRACTION = 0.05;
    static final long PAIR_MS = 300;
    static final int PAIR_TICKS = 20;
    /** The PWM range a servo accepts, and the SDK default every simulated servo starts with, in µs. */
    static final double PWM_MIN_US = 500, PWM_MAX_US = 2500, PWM_DEFAULT_LOW_US = 600, PWM_DEFAULT_HIGH_US = 2400;
    static final String SIGN_OK = "ok", SIGN_REVERSED = "reversed", NO_CHANGE = "no encoder change",
            SIGN_STALLED = "current with no motion";
    static final String PAIR_OK = "ok", PAIR_DIVERGED = "diverged", PAIR_OPPOSITE = "opposite";
    static final String PAIR_TOPIC = "Tester/Pair/Result";
    /** The tester's last line after competition mode stopped what was running (the robot's text). */
    static final String COMPETITION_STOP = "Competition mode is on: the Device Tester sends no device commands (R704)";
    /** Every hwSet prop the Device Tester takes, for the unknown-prop error. */
    static final String PROPS = "power, position, velocity, stop, currentLimit, clearFault, signCheck, pairNudge,"
            + " servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot";
    /** The props that name a device. */
    static final Set<String> DEVICE_PROPS = new HashSet<String>(Arrays.asList("power", "position", "velocity",
            "signCheck", "pairNudge", "servoMin", "servoMax", "pwmLow", "pwmHigh", "pwmEnable", "watch"));

    private final KineticSim sim;
    /** The commands held now: name to {prop code, value, time}. The app re-sends them; the dead-man drops them. */
    final ConcurrentHashMap<String, double[]> held = new ConcurrentHashMap<String, double[]>();
    // one guard per tester run (new at INIT), fed on the sim thread; the current alert and motor disable are simulated
    volatile PowerGuard.Settings settings = new PowerGuard.Settings();
    volatile PowerGuard guard = new PowerGuard(settings);
    /** Set when clearFault is queued, cleared when the sim thread applies it (so the next hold is not refused). */
    volatile boolean clearPending;
    /** Motors a tester trip disabled: they stay at power 0 until Clear or the OpMode stops (sim thread). */
    final Set<String> disabled = new LinkedHashSet<String>();
    /** Motors whose current alert the tester set to the limit (sim thread); restored at OpMode stop. */
    final Set<String> alertArmed = new LinkedHashSet<String>();
    // sim thread only: the trip already handled, and the hold
    PowerGuard.Trip tripHandled;
    String batteryNote, faultSent;
    boolean wasPowered;
    int holdSteps;
    /** The sign check or pair nudge in progress, or null (started and ended on the sim thread). */
    volatile Run running;
    /** Session clamp per positional servo, {min, max}; replaced, never changed in place. Cleared at the OpMode stop. */
    final Map<String, double[]> clamps = new ConcurrentHashMap<String, double[]>();
    /**
     * The PWM range asked for per servo, {low, high} in µs (the handler's validation); replaced, never changed in
     * place.
     */
    final Map<String, double[]> pwmAsked = new ConcurrentHashMap<String, double[]>();
    /** Each servo's simulated PWM state, {low µs, high µs, 1 on or 0 off}: the hardware's, kept across OpModes. */
    final Map<String, double[]> servoPwm = new ConcurrentHashMap<String, double[]>();
    /**
     * The PWM state of each servo before this tester run first changed it (sim thread); put back at the OpMode stop.
     */
    final Map<String, double[]> savedPwm = new LinkedHashMap<String, double[]>();
    /** The tester's last result or refusal on the sim thread (the robot's "Last" telemetry line), or null. */
    volatile String last;
    final SimTesterSensors sensors;

    SimTester(KineticSim sim) {
        this.sim = sim;
        sensors = new SimTesterSensors(sim);
    }

    /** INIT: a fresh guard, and the app's device commands from here until {@link #end}. */
    void begin() {
        reset();
        sim.core.setHwSetHandler(new HwSetHandler() {
            @Override
            public String handle(String name, String prop, double value) {
                return command(name, prop, value);
            }
        });
    }

    /** The OpMode stopped: no more commands, every device setting put back, and every watch ended. */
    void end() {
        sim.core.setHwSetHandler(null);
        held.clear();
        restore();
        sensors.clear();
        // the latch ends with this run (the next INIT has a new guard), and Clear is refused once the OpMode stops
        faultSent = "";
        Kinetic.put("Tester/Fault", "");
    }

    /** The robot's telemetry lines (KineticDeviceTester.showTelemetry), in its order. */
    void telemetry(List<String[]> items, List<Object[]> caps, boolean init) {
        items.add(new String[]{null, "Kinetic Device Tester (" + (init ? "INIT" : "running") + ")"});
        items.add(new String[]{null, "Use the Device Tester on the Hardware page in Kinetic to drive one motor or"
                + " servo at a time."});
        items.add(new String[]{null, "Motors and continuous servos stop when no command arrives for 1 second."});
        items.add(new String[]{null, TuneLimits.outputCapLine()});
        PowerGuard.Trip trip = guard.tripped();
        if (trip != null) SimTelemetry.add(items, caps, "Fault", trip.message, null);
        if (batteryNote != null) SimTelemetry.add(items, caps, "Battery", batteryNote, null);
        PowerGuard.Settings ts = settings;
        SimTelemetry.add(items, caps, "Current limit",
                ts.currentCheck ? String.format(Locale.US, "%.1f A", ts.motorAmps) : "off", null);
        SimTelemetry.add(items, caps, "Last", last != null ? last : "Waiting for commands", null);
        int devices = 0;
        for (Map.Entry<String, double[]> e : held.entrySet()) {
            double[] c = e.getValue();
            SimTelemetry.add(items, caps, e.getKey(), c[0] == P_POWER ? "power " + format3(c[1])
                    : "velocity " + String.format(Locale.US, "%.0f", c[1]) + " ticks/s", null);
            devices++;
        }
        Run run = running;
        if (run != null) {
            String what = (run.b == null ? "sign check" : "pair nudge") + " at power " + format3(run.power);
            SimTelemetry.add(items, caps, run.a, what, null);
            if (run.b != null) SimTelemetry.add(items, caps, run.b, what, null);
            devices++;
        }
        if (devices == 0) items.add(new String[]{null, "No device is active."});
        for (Map.Entry<String, double[]> e : clamps.entrySet()) {
            SimTelemetry.add(items, caps, e.getKey() + " range",
                    format3(e.getValue()[0]) + " to " + format3(e.getValue()[1]), null);
        }
    }

    /** A sign check ({@code b} null) or a pair nudge in progress: its motors, power, and start (sim thread). */
    static final class Run {
        final String a, b;
        final long startA, startB;
        final double power, startSim;

        Run(String a, long startA, String b, long startB, double power, double startSim) {
            this.a = a;
            this.startA = startA;
            this.b = b;
            this.startB = startB;
            this.power = power;
            this.startSim = startSim;
        }

        boolean has(String name) {
            return name != null && (name.equals(a) || name.equals(b));
        }
    }

    /**
     * The sim Device Tester's hwSet handler (server thread): validates and queues, with the robot's texts
     * ({@code KineticDeviceTester}). {@code stop}, {@code clearFault}, and {@code currentLimit} need no device and are
     * applied on the sim thread; power and velocity go to {@link #held} (the dead-man re-send map); a position, a
     * check, and a PWM change are queued for the sim thread. While a trip is latched, nonzero power and velocity,
     * {@code signCheck}, {@code pairNudge}, {@code pwmLow}, {@code pwmHigh}, and {@code pwmEnable} 1 are refused with
     * the trip message ({@code position}, {@code servoMin}, {@code servoMax}, and {@code pwmEnable} 0 never are).
     */
    String command(String name, String prop, double value) {
        if ("stop".equals(prop)) {
            held.clear();
            sim.commands.add(new Runnable() {
                @Override
                public void run() {
                    if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                    running = null; // interrupted: its result topic stays empty
                    for (double[] m : sim.motors.values()) m[0] = 0;
                    for (double[] s : sim.crServos.values()) s[0] = 0;
                    last = "Stopped everything";
                }
            });
            return "Stopping all motors and continuous servos";
        }
        if ("clearFault".equals(prop)) {
            boolean tripped = guard.tripped() != null;
            clearPending = true;
            sim.commands.add(new Runnable() {
                @Override
                public void run() {
                    if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                    clearFault();
                }
            });
            return tripped ? "Clearing the fault" : "No fault to clear";
        }
        if ("currentLimit".equals(prop)) {
            PowerGuard.checkCurrentLimit(value);
            final double limit = value;
            sim.commands.add(new Runnable() {
                @Override
                public void run() {
                    if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                    setLimit(limit);
                }
            });
            return value == 0 ? "Current checks off for this session"
                    : String.format(Locale.US, "Current limit %.1f A", value);
        }
        if (SimTesterSnapshot.handles(prop)) return SimTesterSnapshot.command(sim, name);
        if (!DEVICE_PROPS.contains(prop)) {
            throw new IllegalArgumentException("Unknown property '" + prop + "' (use " + PROPS + ")");
        }
        if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
        if ("watch".equals(prop)) return sensors.watchCommand(name, value, sim.clockMs());
        if ("signCheck".equals(prop)) return signCheckCommand(name, value);
        if ("pairNudge".equals(prop)) return pairNudgeCommand(name, value);
        if ("servoMin".equals(prop) || "servoMax".equals(prop)) return clampCommand(name, prop, value);
        if ("pwmLow".equals(prop) || "pwmHigh".equals(prop)) return pwmRangeCommand(name, prop, value);
        if ("pwmEnable".equals(prop)) return pwmEnableCommand(name, value);
        boolean isMotor = sim.motors.containsKey(name), isCr = sim.crServos.containsKey(name),
                isServo = sim.servos.containsKey(name);
        if (!isMotor && !isCr && !isServo) {
            for (DeviceInfo d : sim.devices.list()) {
                if (d.name.equals(name)) {
                    throw new IllegalArgumentException("'" + name + "' (" + d.type + ") is not a motor, servo, or"
                            + " continuous servo; the Device Tester drives only those");
                }
            }
            throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                    + "' in the active configuration");
        }
        if ("power".equals(prop) && isServo) {
            throw new IllegalArgumentException("'" + name + "' is a servo; set its position instead");
        }
        if ("position".equals(prop) && !isServo) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; set its power instead");
        }
        if ("velocity".equals(prop) && !isMotor) {
            throw new IllegalArgumentException("'" + name + "' does not support velocity control");
        }
        if ("position".equals(prop)) return positionCommand(name, value);
        if (value != 0) refuseWhileTripped();
        if ("power".equals(prop)) {
            double v = capPower(value); // within the output cap, as the robot's tester
            held.put(name, new double[]{P_POWER, v, sim.t()});
            last = name + ": power " + format3(v);
            if (v != clamp(value, -1, 1)) return name + " power = " + format3(v) + ", limited by the output cap";
            return name + " power = " + format3(value);
        }
        held.put(name, new double[]{P_VELOCITY, value, sim.t()});
        last = name + ": velocity " + String.format(Locale.US, "%.0f", value) + " ticks/s";
        return name + " velocity = " + format3(value);
    }

    /** While a trip is latched (and no Clear is on its way), a command that can move something is refused. */
    void refuseWhileTripped() {
        PowerGuard.Trip t = guard.tripped();
        if (t != null && !clearPending) throw new IllegalStateException(t.message);
    }

    /**
     * True while a motor or continuous servo has a nonzero command (in the last second: the dead-man) or a check runs.
     * Any thread.
     */
    boolean busy() {
        if (running != null) return true;
        double now = sim.t();
        for (double[] c : held.values()) {
            if (c[1] != 0 && now - c[2] <= 1.0) return true;
        }
        return false;
    }

    private void refuseWhileBusy(String what) {
        if (busy()) {
            throw new IllegalStateException("Stop the other motors first: the " + what + " runs only while nothing"
                    + " else moves");
        }
    }

    /** The motor named, for a check that reads its encoder (refused with the robot's text otherwise). */
    private void checkMotor(String name, String what) {
        if (sim.motors.containsKey(name)) return;
        if (sim.crServos.containsKey(name) || sim.servos.containsKey(name)) {
            throw new IllegalArgumentException("'" + name + "' is not a motor; the " + what + " needs a motor and its"
                    + " encoder");
        }
        throw new IllegalArgumentException("No motor named '" + name + "' in the active configuration");
    }

    private String signCheckCommand(String name, double value) {
        if (value < SIGN_MIN_POWER || value > SIGN_MAX_POWER) {
            throw new IllegalArgumentException("The sign check power must be " + SIGN_MIN_POWER + " to "
                    + SIGN_MAX_POWER + " (got " + format3(value) + ")");
        }
        checkMotor(name, "sign check");
        refuseWhileTripped();
        refuseWhileBusy("sign check");
        queueRun("signCheck", name, value);
        return "Sign check on " + name + " at power " + format3(value);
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
        return new String[]{a, b};
    }

    private String pairNudgeCommand(String name, double value) {
        double mag = Math.abs(value);
        if (mag < PAIR_MIN_POWER || mag > PAIR_MAX_POWER) {
            throw new IllegalArgumentException("The pair nudge power must be " + PAIR_MIN_POWER + " to "
                    + PAIR_MAX_POWER + ", forward or reverse (got " + format3(value) + ")");
        }
        String[] ab = pairNames(name);
        checkMotor(ab[0], "pair nudge");
        checkMotor(ab[1], "pair nudge");
        refuseWhileTripped();
        refuseWhileBusy("pair nudge");
        queueRun("pairNudge", name, value);
        return "Pair nudge on " + ab[0] + " and " + ab[1] + " at power " + format3(value);
    }

    private void queueRun(final String prop, final String name, final double power) {
        sim.commands.add(new Runnable() {
            @Override
            public void run() {
                if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                startRun(prop, name, power);
            }
        });
    }

    /** The positional servo named (refused with the robot's text otherwise). */
    private void positionalServo(String name, String what) {
        if (sim.servos.containsKey(name)) return;
        if (sim.motors.containsKey(name) || sim.crServos.containsKey(name)) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
    }

    /** servoMin and servoMax take effect at once (no hardware call): later position commands are clamped. */
    private String clampCommand(String name, String prop, double value) {
        if (value < 0 || value > 1) {
            throw new IllegalArgumentException(prop + " must be 0 to 1 (got " + format3(value) + ")");
        }
        positionalServo(name, "a range");
        double[] c = clamps.get(name);
        double lo = c == null ? 0 : c[0], hi = c == null ? 1 : c[1];
        if ("servoMin".equals(prop)) lo = value;
        else hi = value;
        if (lo >= hi) {
            throw new IllegalArgumentException("The servo minimum must be below its maximum (min " + format3(lo)
                    + ", max " + format3(hi) + ")");
        }
        clamps.put(name, new double[]{lo, hi});
        return name + " range " + format3(lo) + " to " + format3(hi);
    }

    /** A position inside 0 to 1 and the servo's session clamp. */
    double clampPosition(String name, double value) {
        double p = clamp(value, 0, 1);
        double[] c = name == null ? null : clamps.get(name);
        return c == null ? p : clamp(p, c[0], c[1]);
    }

    /** A positional servo's position: clamped, queued for the sim thread (never refused while a trip is latched). */
    private String positionCommand(final String name, double value) {
        final double p = clampPosition(name, value);
        sim.commands.add(new Runnable() {
            @Override
            public void run() {
                if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                setServoPosition(name, p);
                last = name + ": position " + format3(p);
            }
        });
        double[] c = clamps.get(name);
        if (c != null && p != clamp(value, 0, 1)) {
            return name + " position = " + format3(p) + " (clamped to the marked range " + format3(c[0]) + " to "
                    + format3(c[1]) + ")";
        }
        return name + " position = " + format3(value);
    }

    /** Sets a positional servo (the mechanisms profile's wrist keeps it in the rig, which writes it back each step). */
    void setServoPosition(String name, double p) {
        double[] s = sim.servos.get(name);
        if (s != null) s[0] = p;
        MechanismRig r = sim.mechRig;
        if (r != null && MechanismRig.WRIST.equals(name)) r.wristPosition = p;
    }

    /** True for a servo whose class has PWM control (ServoImplEx, CRServoImplEx: every servo on a REV hub). */
    boolean pwmCapable(String name) {
        for (DeviceInfo d : sim.devices.profile()) {
            if (d.name.equals(name)) return d.className != null && d.className.endsWith("ImplEx");
        }
        return false;
    }

    /** The servo named, for a PWM change (refused with the robot's text otherwise). */
    private void pwmServo(String name, String what) {
        boolean servo = sim.servos.containsKey(name) || sim.crServos.containsKey(name);
        if (!servo && !sim.motors.containsKey(name)) {
            throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
        }
        if (!servo) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        if (!pwmCapable(name)) {
            throw new IllegalArgumentException("'" + name + "' does not support " + what + " (a servo port on a REV"
                    + " hub does)");
        }
    }

    /** A servo's simulated PWM state, {low, high, on}: the SDK default (600 to 2,400 µs, on) until changed. */
    double[] pwmOf(String name) {
        double[] p = servoPwm.get(name);
        return p != null ? p : new double[]{PWM_DEFAULT_LOW_US, PWM_DEFAULT_HIGH_US, 1};
    }

    private String pwmRangeCommand(String name, String prop, double value) {
        if (value < PWM_MIN_US || value > PWM_MAX_US) {
            throw new IllegalArgumentException(prop + " must be " + us(PWM_MIN_US) + " to " + us(PWM_MAX_US)
                    + " µs (got " + us(value) + ")");
        }
        pwmServo(name, "a PWM range");
        double[] r = pwmAsked.get(name);
        if (r == null) r = pwmOf(name);
        double lo = "pwmLow".equals(prop) ? value : r[0], hi = "pwmHigh".equals(prop) ? value : r[1];
        if (lo >= hi) {
            throw new IllegalArgumentException("The PWM low must be below the PWM high (low " + us(lo) + " µs,"
                    + " high " + us(hi) + " µs)");
        }
        refuseWhileTripped();
        pwmAsked.put(name, new double[]{lo, hi});
        queuePwm(name, prop, value);
        return name + " PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    private String pwmEnableCommand(String name, double value) {
        if (value != 0 && value != 1) {
            throw new IllegalArgumentException("pwmEnable needs 1 (on) or 0 (off) (got " + format3(value) + ")");
        }
        pwmServo(name, "turning PWM on or off");
        if (value == 1) refuseWhileTripped(); // off is the safe state: never refused
        queuePwm(name, "pwmEnable", value);
        return value == 1 ? name + " PWM on" : name + " PWM off (the servo goes limp)";
    }

    private void queuePwm(final String name, final String prop, final double value) {
        sim.commands.add(new Runnable() {
            @Override
            public void run() {
                if (sim.core.off()) return; // competition mode drops queued device commands (R704)
                applyPwm(name, prop, value);
            }
        });
    }

    /** pwmLow, pwmHigh, and pwmEnable on the sim thread; the state before the first change is kept for the stop. */
    void applyPwm(String name, String prop, double value) {
        PowerGuard.Trip t = guard.tripped();
        double[] cur = pwmOf(name);
        if ("pwmEnable".equals(prop)) {
            if (value == 1 && t != null) {
                last = "Refused " + name + ": " + t.message;
                return;
            }
            if (!savedPwm.containsKey(name)) savedPwm.put(name, cur.clone());
            servoPwm.put(name, new double[]{cur[0], cur[1], value == 1 ? 1 : 0});
            last = name + ": PWM " + (value == 1 ? "on" : "off");
            return;
        }
        if (t != null) {
            pwmAsked.remove(name); // not applied: the next pwmLow or pwmHigh starts from the servo's range
            last = "Refused " + name + ": " + t.message;
            return;
        }
        double lo = "pwmLow".equals(prop) ? value : cur[0], hi = "pwmHigh".equals(prop) ? value : cur[1];
        if (lo >= hi) {
            pwmAsked.remove(name);
            last = "Refused " + name + ": the PWM low must be below the PWM high";
            return;
        }
        if (!savedPwm.containsKey(name)) savedPwm.put(name, cur.clone());
        servoPwm.put(name, new double[]{lo, hi, cur[2]});
        last = name + ": PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    static String us(double v) {
        return String.format(Locale.US, "%,.0f", v);
    }

    static String signTopic(String motor) {
        return "Tester/" + motor + "/SignCheck";
    }

    /** A motor's encoder count (the simulated position, rounded as the hub reports it). */
    long ticksOf(String motor) {
        double[] m = sim.motors.get(motor);
        return m == null ? 0 : Math.round(m[1]);
    }

    /**
     * Starts a sign check or a pair nudge (sim thread): alone, through the hold's guard, at power, from the encoders'
     * counts. Its result topic is empty until it finishes (and stays empty when it is interrupted).
     */
    void startRun(String prop, String name, double power) {
        boolean pair = "pairNudge".equals(prop);
        String what = pair ? "pair nudge" : "sign check";
        String[] names;
        try {
            names = pair ? pairNames(name) : new String[]{name};
        } catch (IllegalArgumentException e) {
            last = "Refused the " + what + ": " + e.getMessage();
            return;
        }
        if (busy()) {
            last = "Refused the " + what + ": stop the other motors first";
            return;
        }
        PowerGuard.Trip t = guard.tripped();
        if (t != null) {
            last = "Refused the " + what + ": " + t.message;
            return;
        }
        for (String n : names) {
            if (!sim.motors.containsKey(n)) {
                last = "Refused the " + what + ": '" + n + "' is not a motor";
                return;
            }
        }
        // empty until this one finishes, so the app waits for a new value
        Kinetic.put(pair ? PAIR_TOPIC : signTopic(names[0]), "");
        if (startHold() != null) return;
        long[] start = new long[names.length];
        for (int i = 0; i < names.length; i++) {
            held.remove(names[i]); // a later power or velocity command for it interrupts the check
            if (settings.currentCheck) alertArmed.add(names[i]);
            start[i] = ticksOf(names[i]);
        }
        running = pair ? new Run(names[0], start[0], names[1], start[1], power, sim.simTime)
                : new Run(names[0], start[0], null, 0, power, sim.simTime);
        last = pair ? "Pair nudge: " + names[0] + " and " + names[1] : "Sign check: " + names[0];
    }

    /**
     * True when the running check must stop for a command: any power or velocity command to one of its motors, or a
     * nonzero one (in the last second) to any other device.
     */
    boolean interrupts(Run r, double now) {
        for (Map.Entry<String, double[]> e : held.entrySet()) {
            double[] c = e.getValue();
            if (r.has(e.getKey()) || (c[1] != 0 && now - c[2] <= 1.0)) return true;
        }
        return false;
    }

    /** Interrupts the running check, if any: its motors at 0, its result topic left empty. */
    void cancelRun() {
        Run r = running;
        if (r == null) return;
        running = null;
        wasPowered = false; // the next nonzero command starts a new hold, as on the robot
        for (String n : new String[]{r.a, r.b}) {
            double[] m = n == null ? null : sim.motors.get(n);
            if (m != null) m[0] = 0;
        }
        last = (r.b == null ? "Sign check " + r.a : "Pair nudge " + r.a + " and " + r.b) + " interrupted";
    }

    /**
     * One sim step of the running check: ends a sign check after {@link #SIGN_MS} and a pair nudge after
     * {@link #PAIR_MS} or as soon as the encoders diverge, and publishes its result. Returns true when it ended (its
     * motors then stay at 0 this step).
     */
    boolean stepRun(Run r) {
        long ms = Math.round((sim.simTime - r.startSim) * 1000);
        try {
            int da = (int) (ticksOf(r.a) - r.startA);
            if (r.b == null) {
                if (ms < SIGN_MS) return false;
                running = null;
                String result = signResult(da, settings.currentCheck, guard.meanAmps(r.a));
                Kinetic.put(signTopic(r.a), result);
                last = "Sign check " + r.a + ": " + result + " (" + da + " ticks)";
                return true;
            }
            int db = (int) (ticksOf(r.b) - r.startB);
            boolean diverged = pairDiverged(da, db);
            if (!diverged && ms < PAIR_MS) return false;
            running = null;
            String result = pairResult(r.a, da, r.b, db, diverged, ms);
            Kinetic.put(PAIR_TOPIC, result);
            last = "Pair nudge " + result;
            return true;
        } catch (RuntimeException e) {
            cancelRun();
            last = "Error during the check: " + e.getMessage();
            return true;
        }
    }

    /**
     * The sign check's text: {@code ok} when the encoder counted up at least {@link #MIN_TICKS}, {@code reversed} when
     * it counted down as far, otherwise {@code current with no motion} when the current checks are on and the mean
     * current reached {@link #STALL_AMPS}, or {@code no encoder change}. An unknown mean (NaN) is never a stall.
     */
    static String signResult(int delta, boolean currentCheck, double meanAmps) {
        if (delta >= MIN_TICKS) return SIGN_OK;
        if (delta <= -MIN_TICKS) return SIGN_REVERSED;
        if (currentCheck && !Double.isNaN(meanAmps) && meanAmps >= STALL_AMPS) return SIGN_STALLED;
        return NO_CHANGE;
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

    /**
     * One sim step of the Device Tester (sim thread): the dead-man, the commands, the running check, and the guard. The
     * first nonzero command of a hold (or a check's start) runs {@code preRun}; while anything is powered, every 5th
     * step (about 10 Hz) feeds the commanded motors' current and current-alert flag and their hubs' input, and about
     * once a second the warnings. The simulated alert flag is set while a motor reads above the limit (or by
     * {@code Sim/Fault/overCurrent}); a motor trip disables that motor (power 0 until Clear), any other trip stops
     * everything; either interrupts a check. A check also stops for a power or velocity command to one of its motors,
     * or a nonzero one to any other device. Competition mode stops every hold and check at once
     * ({@link #competitionStop}, as the robot does), not at the dead-man. A continuous servo whose PWM is off stays at
     * 0.
     *
     * <p>The mechanism faults ({@link SimFaults}, mechanisms profile) act in the plants that drive the profile's own
     * motors (lift, arm, launcher), so a sign check there reads them: a reversed motor or encoder gives
     * {@code reversed}, a dead encoder {@code no encoder change}.
     */
    void step(double now) {
        for (double[] m : sim.motors.values()) m[0] = 0;
        for (double[] s : sim.crServos.values()) s[0] = 0;
        PowerGuard g = guard;
        PowerGuard.Trip latched = g.tripped();
        // after a stop-all trip nothing powered runs; after a motor trip only that motor is out (the others run until the
        // dead-man, because their re-sends are refused while the trip is latched, as on a robot)
        boolean stopAllTrip = latched != null && !isMotorTrip(latched);
        if (sim.core.off()) {
            competitionStop();
            publishFault();
            return;
        }
        Run run = running;
        if (run != null && interrupts(run, now)) cancelRun();
        boolean powered = false;
        List<String> deadman = new ArrayList<String>();
        for (Map.Entry<String, double[]> e : held.entrySet()) {
            String name = e.getKey();
            double[] cmd = e.getValue();
            if (now - cmd[2] > 1.0) {
                held.remove(name);
                sim.core.log("info", "telemetry", name + " stopped (no command for 1 s)");
                if (cmd[1] != 0) deadman.add(name);
                continue;
            }
            boolean nonzero = cmd[1] != 0;
            if (nonzero && (stopAllTrip || disabled.contains(name))) {
                held.remove(name); // accepted just before the trip latched
                continue;
            }
            if (nonzero && !powered && !wasPowered && latched == null && startHold() != null) break;
            double[] m = sim.motors.get(name);
            if (m != null) m[0] = cmd[0] == P_POWER ? cmd[1] : clamp(cmd[1] / 2800, -1, 1);
            double[] s = sim.crServos.get(name);
            if (s != null) s[0] = cmd[1];
            if (nonzero) {
                powered = true;
                if (m != null && settings.currentCheck) alertArmed.add(name);
            }
        }
        if (!deadman.isEmpty()) last = "Dead-man stop: " + deadman; // the robot's text
        run = running;
        if (run != null && !stepRun(run)) {
            sim.motors.get(run.a)[0] = run.power;
            if (run.b != null) sim.motors.get(run.b)[0] = run.power;
            powered = true;
        }
        for (Map.Entry<String, double[]> e : sim.crServos.entrySet()) {
            if (pwmOf(e.getKey())[2] == 0) e.getValue()[0] = 0; // PWM off: the servo is limp
        }
        wasPowered = powered;
        if (powered) {
            holdSteps++;
            if (holdSteps % 5 == 0) sample(holdSteps % 50 == 5);
        } else {
            holdSteps = 0;
        }
        publishFault();
    }

    /**
     * Competition mode (R704), as the robot's {@code KineticDeviceTester.competitionStop}: at once, every hold and any
     * check stop (the motors and continuous servos are already at 0 this step), a queued Clear is dropped (the latch
     * stays), and when something was running the last line says why. Queued device commands are dropped where they run.
     */
    void competitionStop() {
        clearPending = false;
        boolean wasActive = running != null || wasPowered;
        for (double[] c : held.values()) if (c[1] != 0) wasActive = true;
        held.clear();
        running = null; // interrupted: its result topic stays empty
        wasPowered = false;
        holdSteps = 0;
        if (wasActive) last = COMPETITION_STOP;
    }

    /** A new tester run (INIT): a new guard and settings, nothing disabled or armed, {@code Tester/Fault} empty. */
    void reset() {
        settings = new PowerGuard.Settings();
        guard = new PowerGuard(settings);
        clearPending = false;
        restore();
        tripHandled = null;
        batteryNote = null;
        faultSent = null;
        last = null;
        publishFault();
    }

    /**
     * OpMode stop: a running check interrupted (its result topic stays empty), disabled motors enabled again, every
     * armed alert back to its own value (nothing to send here), every changed PWM range put back, PWM that was off
     * before this run turned off again (never turned on), and the session clamps dropped.
     */
    void restore() {
        running = null;
        disabled.clear();
        alertArmed.clear();
        wasPowered = false;
        holdSteps = 0;
        for (Map.Entry<String, double[]> e : savedPwm.entrySet()) {
            double[] before = e.getValue(), now = pwmOf(e.getKey());
            servoPwm.put(e.getKey(), new double[]{before[0], before[1], before[2] == 0 ? 0 : now[2]});
        }
        savedPwm.clear();
        pwmAsked.clear();
        clamps.clear();
    }

    /**
     * The first nonzero command of a hold: new statistics and the pre-run check. Returns the refusing trip, or null.
     */
    PowerGuard.Trip startHold() {
        PowerGuard g = guard;
        g.start(simNanos());
        holdSteps = 0;
        PowerGuard.Trip t = g.preRun(sim.simHubs);
        batteryNote = PowerGuard.lowBatteryWarning(g.preRunVolts());
        if (t != null) onTrip(t);
        return t;
    }

    /** The simulated hub current-alert flag (isOverCurrent) of an armed motor. */
    boolean alert(String motor) {
        PowerGuard.Settings ts = settings;
        return sim.simHubs.overCurrentOn(motor) || (ts.currentCheck && sim.simHubs.motorAmps(motor) > ts.motorAmps);
    }

    /** One guard pass (sim thread). */
    void sample(boolean withWarnings) {
        PowerGuard g = guard;
        long nanos = simNanos();
        Set<String> hubs = new LinkedHashSet<String>();
        List<String> names = new ArrayList<String>();
        for (Map.Entry<String, double[]> e : held.entrySet()) {
            if (e.getValue()[1] != 0) names.add(e.getKey());
        }
        Run run = running;
        if (run != null) {
            names.add(run.a);
            if (run.b != null) names.add(run.b);
        }
        for (String name : names) {
            if (sim.motors.containsKey(name)) {
                g.motor(name, sim.simHubs.motorAmps(name), nanos);
                if (alertArmed.contains(name)) g.alert(name, alert(name), nanos);
            }
            String hub = sim.devices.hubOf(name);
            if (hub != null) hubs.add(hub);
        }
        if (hubs.isEmpty()) hubs.addAll(sim.simHubs.hubNames());
        for (String hub : hubs) g.hub(hub, sim.simHubs.inputVolts(hub), sim.simHubs.notResponding(hub), nanos);
        if (withWarnings) g.warnings(sim.simHubs.warnings());
        for (String name : sim.motors.keySet()) {
            double peak = g.peakAmps(name), mean = g.meanAmps(name);
            if (!Double.isNaN(peak)) Kinetic.put("Tester/" + name + "/peakA", round3(peak), "A");
            if (!Double.isNaN(mean)) Kinetic.put("Tester/" + name + "/meanA", round3(mean), "A");
        }
        double v = g.minVolts();
        if (!Double.isNaN(v)) Kinetic.put("Tester/MinV", round3(v), "V");
        PowerGuard.Trip t = g.tripped();
        if (t != null && t != tripHandled) onTrip(t);
    }

    /** A new trip: a motor trip stops and disables that motor; any other trip stops everything; either ends a check. */
    void onTrip(PowerGuard.Trip t) {
        tripHandled = t;
        cancelRun(); // both motors of a pair stop, not only the one that tripped
        double[] m = isMotorTrip(t) ? sim.motors.get(t.what) : null;
        if (m != null) {
            held.remove(t.what);
            m[0] = 0;
            disabled.add(t.what);
        } else {
            held.clear();
            for (double[] mm : sim.motors.values()) mm[0] = 0;
            for (double[] cr : sim.crServos.values()) cr[0] = 0;
        }
        sim.core.log("warn", "telemetry", "Device Tester: " + t.message);
        publishFault();
    }

    /** Over-current and stall stop one motor; every other trip stops everything. */
    static boolean isMotorTrip(PowerGuard.Trip t) {
        return PowerGuard.Trip.OVER_CURRENT.equals(t.kind) || PowerGuard.Trip.STALL.equals(t.kind);
    }

    /** clearFault (sim thread): drops the latch and enables the disabled motors again. */
    void clearFault() {
        guard.clear();
        tripHandled = null;
        clearPending = false;
        disabled.clear();
        publishFault();
    }

    /** currentLimit (sim thread): the guard's limit; with the checks off no motor's alert stays armed. */
    void setLimit(double limit) {
        try {
            settings.currentLimit(limit);
        } catch (IllegalArgumentException e) {
            return; // validated by command already
        }
        if (!settings.currentCheck) alertArmed.clear();
    }

    void publishFault() {
        PowerGuard.Trip t = guard.tripped();
        String f = t == null ? "" : t.message;
        if (f.equals(faultSent)) return;
        faultSent = f;
        Kinetic.put("Tester/Fault", f);
    }

    /** The sim clock in nanoseconds (the guard's timers). */
    long simNanos() {
        return (long) (sim.simTime * 1e9);
    }

    /** A power within the output cap (TuneLimits.clampPower, as KineticDeviceTester). */
    static double capPower(double value) {
        return TuneLimits.clampPower(value, 1.0);
    }
}
