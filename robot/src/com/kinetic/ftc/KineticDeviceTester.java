package com.kinetic.ftc;

import com.kinetic.Kinetic;
import com.kinetic.core.HubReader;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.Servo;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Built-in OpMode that lets the Kinetic Devices page drive single motors and servos. Commands are accepted only while
 * this OpMode is in INIT or running; they are applied on this OpMode's thread. Dead-man: a motor or continuous servo
 * stops when no power/velocity command arrived for it in the last second (the dashboard re-sends while a control is
 * held). Everything stops when the OpMode stops.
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
 * <p>Competition mode: no device command at all (R704). The core refuses every hwSet; this OpMode drops anything
 * queued and stops what was running.
 */
@TeleOp(name = "Kinetic Device Tester", group = "Kinetic")
public class KineticDeviceTester extends LinearOpMode {
    static final long DEADMAN_MS = 1000;
    static final long LOOP_MS = 20;
    /** Guard readings every 5th loop (about 10 Hz); hub warnings every 50th (about once a second). */
    static final int SAMPLE_EVERY = 5, WARNINGS_EVERY = 50;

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
            if (!"power".equals(prop) && !"position".equals(prop) && !"velocity".equals(prop)) {
                throw new IllegalArgumentException("Unknown property '" + prop
                        + "' (use power, position, velocity, stop, currentLimit, or clearFault)");
            }
            if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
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
            if (value != 0 && !"position".equals(prop)) {
                PowerGuard.Trip t = guard.tripped();
                if (t != null && !clearPending) throw new IllegalStateException(t.message);
            }
            queue.add(new Cmd(name, prop, value));
            return name + " " + prop + " = " + format(value);
        }
    };

    private static String format(double v) {
        return String.format(Locale.US, "%.3f", v);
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
                }
                enforceDeadman();
                if (anyPowered()) {
                    holdLoops++;
                    if (holdLoops % SAMPLE_EVERY == 0) sample(holdLoops % WARNINGS_EVERY == SAMPLE_EVERY);
                } else {
                    holdLoops = 0;
                }
                publishFault();
                showTelemetry();
                sleep(LOOP_MS);
            }
        } finally {
            if (core.hwSetHandler() == handler) core.setHwSetHandler(null);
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
                stopAll();
                active.clear();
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
            HardwareDevice d = find(c.name);
            if (d == null) return;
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
                double p = Math.max(-1, Math.min(1, c.value));
                if (d instanceof DcMotor && velocityMode.remove(c.name)) {
                    ((DcMotor) d).setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
                }
                ((DcMotorSimple) d).setPower(p);
                a.what = "power " + format(p);
                a.deadman = p != 0;
            } else if ("position".equals(c.prop)) {
                double p = Math.max(0, Math.min(1, c.value));
                ((Servo) d).setPosition(p);
                a.what = "position " + format(p);
                a.deadman = false;
            } else if ("velocity".equals(c.prop)) {
                DcMotorEx m = (DcMotorEx) d;
                if (velocityMode.add(c.name)) m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
                m.setVelocity(c.value);
                a.what = "velocity " + String.format(Locale.US, "%.0f", c.value) + " ticks/s";
                a.deadman = c.value != 0;
            }
            lastMessage = c.name + ": " + a.what;
        } catch (Throwable t) {
            lastMessage = "Error on " + c.name + ": " + t.getMessage();
        }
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
        clearPending = false; // a clearFault was dropped: the latch stays, refused again until the next Clear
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

    /** OpMode stop: every disabled motor enabled again and every saved current alert restored. */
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
        telemetry.addLine("Use the Devices page in Kinetic to drive one motor or servo at a time.");
        telemetry.addLine("Motors and continuous servos stop when no command arrives for 1 second.");
        PowerGuard.Trip t = guard.tripped();
        if (t != null) telemetry.addData("Fault", t.message);
        if (batteryNote != null) telemetry.addData("Battery", batteryNote);
        telemetry.addData("Current limit", settings.currentCheck ? amps(settings.motorAmps) + " A" : "off");
        telemetry.addData("Last", lastMessage);
        if (active.isEmpty()) {
            telemetry.addLine("No device is active.");
        } else {
            for (Map.Entry<String, Active> e : active.entrySet()) telemetry.addData(e.getKey(), e.getValue().what);
        }
        telemetry.update();
    }
}
