// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceLinks;
import com.kinetic.core.HardwareMonitor;
import com.kinetic.core.HubMonitor;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.sim.SimMath.fmt0;
import static com.kinetic.sim.SimMath.round3;

/**
 * The simulated hubs (synthetic data only): the hardware monitor the core calls, per device
 * ({@link #sample}, the sim's motors and servos) and per hub ({@link #sampleHubs}, {@code HW/<hub>/*} with the same
 * names, units, groups, and pass rules as the FTC glue), the hub entries of the devices message, and the
 * {@code Sim/Fault/*} toggles.
 *
 * <p>Model, recomputed every sim step by {@link #tick} on the sim thread: a hub's current is the sum of its motors'
 * currents ({@link #motorAmps}); its input is the battery model minus {@link #HUB_WIRE_OHMS} times that current; the
 * 5 V rail reads 5.0 V; the temperature rises slowly toward ambient plus a share of the current; bulk caching is
 * {@code AUTO} on every hub, or with --faults {@code OFF} on every hub after the Control Hub ({@link #bulkOff}, so
 * the app's hint shows). The monitor thread only reads the snapshot {@link #readings}, and the running minimum input
 * since INIT is kept from the published readings, as on a robot.
 *
 * <p>Fault toggles (read on the sim thread every step): {@code brownout} drops the fault hub's input to
 * {@link #BROWNOUT_V} for {@link #BROWNOUT_SEC} (once per switch-on; with --faults it repeats every
 * {@link #BROWNOUT_REPEAT_SEC}); {@code hubUnresponsive} makes the last hub report {@code notResponding} and stop its
 * readings; {@code overCurrent} makes the intake motor read {@link #OVER_CURRENT_AMPS} with its current-alert flag
 * set; {@code oldFirmware} makes the fault hub report {@link #OLD_HUB_FIRMWARE} (the devices message is re-sent);
 * {@code hubWarning} adds {@link #warningText()} to {@code Robot/HubWarnings}. The fault hub is "Expansion Hub 2"
 * (the Control Hub with --hubs 1).
 *
 * <p>It is also the {@link HubReader} the Device Tester's {@link PowerGuard} reads ({@link #hubNames},
 * {@link #inputVolts}, {@link #notResponding}, {@link #motorAmps}, {@link #warnings}); {@link #overCurrentOn} is the
 * fault's current-alert flag.
 */
final class SimHubs implements HardwareMonitor, HubMonitor, HubReader {
    static final int DEFAULT_HUBS = 2, MAX_HUBS = 4;
    static final String CONTROL_HUB = "Control Hub", EXPANSION_HUB = "Expansion Hub 2";
    static final String HUB_CLASS = "com.qualcomm.hardware.lynx.LynxModule";
    /** Hub names in configuration order; --hubs N uses the first N. The 4th is long on purpose (layout checks). */
    static final String[] HUB_NAMES = {CONTROL_HUB, EXPANSION_HUB, "Expansion Hub 3",
            "Expansion Hub 4 (long name for layout checks)"};
    static final int[] HUB_ADDRESSES = {173, 2, 3, 4};
    /**
     * Hub serials as the SDK reports them: the Control Hub's built-in module says "(embedded)", like a real Control
     * Hub, so the app shows "Built into the Control Hub"; a child on RS485 reports a serial the library drops.
     */
    static final String[] HUB_SERIALS = {"(embedded)", "SIM-EH-0002", "SIM-EH-0003", "SIM-EH-0004"};
    static final String HUB_FIRMWARE = "1.8.2", OLD_HUB_FIRMWARE = "1.8.0";
    /** Resistance of a hub's power wiring in the model, ohms. */
    static final double HUB_WIRE_OHMS = 0.02;
    static final double AUX_V = 5.0, AMBIENT_C = 28, C_PER_AMP = 2.5, THERMAL_SEC = 120;
    /** Bus currents (A): the Control Hub's I2C bus feeds the IMU and the Pinpoint; nothing uses the GPIO pins. */
    static final double CONTROL_HUB_I2C_A = 0.045, GPIO_A = 0;
    static final double BROWNOUT_V = 8.5, BROWNOUT_SEC = 1.5, BROWNOUT_REPEAT_SEC = 6, OVER_CURRENT_AMPS = 12;
    static final String OVER_CURRENT_MOTOR = Hardware.INTAKE_MOTOR;

    static final String FAULT_PREFIX = "Sim/Fault/";
    static final String BROWNOUT = "brownout", HUB_UNRESPONSIVE = "hubUnresponsive", OVER_CURRENT = "overCurrent",
            OLD_FIRMWARE = "oldFirmware", HUB_WARNING = "hubWarning";
    /** The fault toggles, in the order the app lists them. */
    static final String[] FAULTS = {BROWNOUT, HUB_UNRESPONSIVE, OVER_CURRENT, OLD_FIRMWARE, HUB_WARNING};
    static final String LOOP_DELAY = "Sim/Loop delay ms";

    // readings snapshot columns
    static final int IN_V = 0, CUR_A = 1, AUX = 2, GPIO = 3, I2C = 4, TEMP = 5, COLS = 6;

    /** Configured hub names (the first N of {@link #HUB_NAMES}). */
    final List<String> names;
    /** The hub the brownout and old-firmware faults hit, and the hub that stops responding. */
    final String faultHub, unresponsiveHub;
    /** Motor name to the configured hub it is plugged into (absent when that hub is not configured). */
    final Map<String, String> motorHub = new LinkedHashMap<String, String>();
    /** Fault names on at start (--faults); the brownout then repeats. Set before the server starts. */
    List<String> startOn = Collections.emptyList();
    boolean repeatBrownout;
    private final String[] descriptions = new String[FAULTS.length];

    // fault state: written on the sim thread, read by the monitor and server threads
    volatile boolean brownout, unresponsive, overCurrent, oldFirmware, warning;
    // brownout timing (sim thread only)
    private boolean brownoutWas;
    private double brownoutUntil = Double.NEGATIVE_INFINITY, brownoutNext;
    /** Per hub {inputV, currentA, auxV, gpioA, i2cA, tempC}, replaced whole by every {@link #tick}; null before. */
    volatile double[][] readings;
    private final double[] temps;
    /** Lowest published input per hub since the last INIT (monitor thread writes, sim thread clears). */
    private final ConcurrentHashMap<String, Double> minInputV = new ConcurrentHashMap<String, Double>();
    /** notResponding last published per hub (monitor thread only; null = never). */
    private final Boolean[] sentNotResponding;
    private final ConcurrentHashMap<String, Map<String, Object>> metas =
            new ConcurrentHashMap<String, Map<String, Object>>();

    /** The simulator whose motors, battery, and core this reads. */
    final KineticSim sim;

    SimHubs(KineticSim sim, int count) {
        this.sim = sim;
        if (count < 1 || count > MAX_HUBS) throw new IllegalArgumentException("hub count " + count);
        names = Collections.unmodifiableList(new ArrayList<String>(Arrays.asList(HUB_NAMES).subList(0, count)));
        faultHub = count > 1 ? EXPANSION_HUB : CONTROL_HUB;
        unresponsiveHub = names.get(count - 1);
        temps = new double[count];
        Arrays.fill(temps, AMBIENT_C);
        sentNotResponding = new Boolean[count];
        for (DeviceInfo d : sim.devices.profile()) {
            if (!"DcMotor".equals(d.type)) continue;
            String h = hubOfConnection(d.connection);
            if (h != null) motorHub.put(d.name, h);
        }
        descriptions[0] = brownoutDescription();
        descriptions[1] = unresponsiveHub + " stops answering: it reports notResponding and its readings stop.";
        descriptions[2] = OVER_CURRENT_MOTOR + " reads " + fmt0(OVER_CURRENT_AMPS)
                + " A and its current-alert flag is set.";
        descriptions[3] = faultHub + " reports firmware " + OLD_HUB_FIRMWARE + ", below the " + HUB_FIRMWARE
                + " floor.";
        descriptions[4] = "Adds a made-up hub warning to Robot/HubWarnings.";
    }

    /** With --faults, every hub after the Control Hub reports bulk caching {@code OFF} (else all are AUTO). */
    boolean bulkOff() {
        return !startOn.isEmpty();
    }

    /** --faults: these toggles start on, the brownout repeats, and the later hubs report bulk reads OFF. */
    void startWith(List<String> faults) {
        startOn = Collections.unmodifiableList(new ArrayList<String>(faults));
        repeatBrownout = !faults.isEmpty();
        descriptions[0] = brownoutDescription();
    }

    /** The brownout toggle's description: one dip per switch-on, or a dip every few seconds with --faults. */
    String brownoutDescription() {
        String dip = "Drops the " + faultHub + " input to " + BROWNOUT_V + " V for " + BROWNOUT_SEC + " s";
        return repeatBrownout ? dip + ", again every " + fmt0(BROWNOUT_REPEAT_SEC) + " s while it is on (--faults)."
                : dip + ". Turn it off and on again for another dip.";
    }

    /** --hubs value, or null when it is not a whole number from 1 to {@link #MAX_HUBS}. */
    static Integer parseHubCount(String s) {
        try {
            int n = Integer.parseInt(s.trim());
            return n >= 1 && n <= MAX_HUBS ? n : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** --faults value: "all" or a comma-separated list of {@link #FAULTS} names (blanks and repeats skipped). */
    static List<String> parseFaults(String s) {
        List<String> out = new ArrayList<String>();
        if ("all".equalsIgnoreCase(s.trim())) {
            out.addAll(Arrays.asList(FAULTS));
            return out;
        }
        for (String part : s.split(",")) {
            String f = part.trim();
            if (f.isEmpty() || out.contains(f)) continue;
            if (!Arrays.asList(FAULTS).contains(f)) {
                throw new IllegalArgumentException("Unknown fault \"" + f + "\" in --faults: use all, or any of "
                        + String.join(", ", FAULTS) + ".");
            }
            out.add(f);
        }
        if (out.isEmpty()) {
            throw new IllegalArgumentException("--faults needs all, or any of " + String.join(", ", FAULTS) + ".");
        }
        return out;
    }

    static boolean isActuator(DeviceInfo d) {
        return "DcMotor".equals(d.type) || "CRServo".equals(d.type) || "Servo".equals(d.type);
    }

    /** The configured hub a connection text ("Expansion Hub 2, port 0") names, or null. */
    String hubOfConnection(String connection) {
        if (connection == null) return null;
        for (String h : names) {
            if (connection.equals(h) || connection.startsWith(h + ",")) return h;
        }
        return null;
    }

    /** One LynxModule entry per configured hub, with its identity map (address, parent, firmware, serial). */
    List<DeviceInfo> hubDevices() {
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        for (int i = 0; i < names.size(); i++) {
            String name = names.get(i);
            boolean parent = i == 0;
            DeviceInfo d = new DeviceInfo(name, "LynxModule", HUB_CLASS,
                    (parent ? "Embedded; module " : "RS485; module ") + HUB_ADDRESSES[i], null);
            Map<String, Object> id = new LinkedHashMap<String, Object>();
            id.put("address", HUB_ADDRESSES[i]);
            id.put("parent", parent);
            id.put("firmware", firmware(name));
            id.put("serial", HUB_SERIALS[i]);
            // as the library does: a child on RS485 names its parent hub instead of a serial
            d.hub = DeviceLinks.hubIdentity(id, parent ? null : names.get(0));
            l.add(d);
        }
        return l;
    }

    String firmware(String hub) {
        return oldFirmware && faultHub.equals(hub) ? OLD_HUB_FIRMWARE : HUB_FIRMWARE;
    }

    /**
     * Reads the {@code Sim/Fault/*} toggles (sim thread; also registers them). When old firmware switches, the devices
     * message is sent again so the app sees the new version.
     */
    void readToggles() {
        brownout = toggle(0);
        unresponsive = toggle(1);
        overCurrent = toggle(2);
        boolean old = toggle(3);
        warning = toggle(4);
        if (old != oldFirmware) {
            oldFirmware = old;
            sim.core.refreshDevices();
        }
    }

    private boolean toggle(int i) {
        String f = FAULTS[i];
        return Kinetic.topic(FAULT_PREFIX + f).description(descriptions[i]).toggle(startOn.contains(f));
    }

    /**
     * One model step at sim time {@code simT} (s) with the battery model at {@code batteryV}: brownout timing, hub
     * currents, inputs, and temperatures, published to the monitor as a new {@link #readings} snapshot.
     */
    void tick(double simT, double batteryV) {
        if (brownout && (!brownoutWas || (repeatBrownout && simT >= brownoutNext))) {
            brownoutUntil = simT + BROWNOUT_SEC;
            brownoutNext = simT + BROWNOUT_REPEAT_SEC;
        }
        brownoutWas = brownout;
        boolean dip = brownout && simT < brownoutUntil;
        double[][] r = new double[names.size()][];
        for (int i = 0; i < r.length; i++) {
            String hub = names.get(i);
            double amps = 0;
            for (Map.Entry<String, String> e : motorHub.entrySet()) {
                if (!hub.equals(e.getValue())) continue;
                double a = motorAmps(e.getKey());
                if (!Double.isNaN(a)) amps += a;
            }
            double in = dip && hub.equals(faultHub) ? BROWNOUT_V : batteryV - HUB_WIRE_OHMS * amps;
            in += sim.diagRnd.nextGaussian() * 0.004;
            temps[i] += (AMBIENT_C + C_PER_AMP * amps - temps[i]) * Math.min(1, KineticSim.DT / THERMAL_SEC);
            double[] row = new double[COLS];
            row[IN_V] = round3(in);
            row[CUR_A] = round3(amps);
            row[AUX] = round3(AUX_V - 0.002 * amps);
            row[GPIO] = GPIO_A;
            row[I2C] = i == 0 ? CONTROL_HUB_I2C_A : 0;
            row[TEMP] = Math.round(temps[i] * 10) / 10.0;
            r[i] = row;
        }
        readings = r;
    }

    /** True while the brownout dip holds the fault hub's input down (tests). */
    boolean inBrownout(double simT) {
        return brownout && simT < brownoutUntil;
    }

    // ---- HardwareMonitor / HubMonitor (monitor thread)

    @Override
    public void sample(KineticCore c, boolean includeCurrent) {
        sim.devices.sample(c, includeCurrent);
    }

    /**
     * {@code HW/<hub>/inputV}, {@code minInputV}, and {@code currentA} every pass; on slow passes also {@code auxV},
     * {@code gpioA}, {@code i2cA}, {@code tempC}, {@code notResponding}, and {@code bulkMode}. An unresponsive hub
     * publishes only {@code notResponding} (true), on every pass; the flag is also re-sent on any pass where it
     * changed.
     */
    @Override
    public void sampleHubs(KineticCore c, boolean slow) {
        double[][] r = readings;
        if (r == null) return;
        for (int i = 0; i < r.length && i < names.size(); i++) {
            String hub = names.get(i);
            String p = "HW/" + hub + "/";
            boolean nr = notResponding(hub);
            if (nr || slow || !Boolean.valueOf(nr).equals(sentNotResponding[i])) {
                c.putHardware(p + "notResponding", Topic.BOOLEAN, nr, meta(hub, ""));
                sentNotResponding[i] = nr;
            }
            if (nr) continue;
            double[] row = r[i];
            double v = row[IN_V];
            put(c, hub, p + "inputV", v, "V");
            if (v > 0.5) {
                Double min = minInputV.get(hub);
                if (min == null || v < min) {
                    min = v;
                    minInputV.put(hub, min);
                }
                put(c, hub, p + "minInputV", min, "V");
            }
            put(c, hub, p + "currentA", row[CUR_A], "A");
            if (!slow) continue;
            put(c, hub, p + "auxV", row[AUX], "V");
            put(c, hub, p + "gpioA", row[GPIO], "A");
            put(c, hub, p + "i2cA", row[I2C], "A");
            put(c, hub, p + "tempC", row[TEMP], "°C");
            c.putHardware(p + "bulkMode", Topic.STRING, i == 0 || !bulkOff() ? "AUTO" : "OFF", meta(hub, ""));
        }
    }

    private void put(KineticCore c, String hub, String name, double v, String units) {
        c.putHardware(name, Topic.DOUBLE, v, meta(hub, units));
    }

    /** Same meta as the FTC glue: units (when any) and group = the hub name. */
    private Map<String, Object> meta(String hub, String units) {
        String key = hub + '\n' + units;
        Map<String, Object> m = metas.get(key);
        if (m == null) {
            m = units.isEmpty() ? Json.obj("group", hub) : Json.obj("units", units, "group", hub);
            m = Collections.unmodifiableMap(m);
            metas.put(key, m);
        }
        return m;
    }

    /** Clears the running minimum inputs (every OpMode INIT). */
    void resetMinimums() {
        minInputV.clear();
    }

    // ---- HubReader (the Device Tester's guard; any thread: reads the snapshot and the volatile fault flags)

    @Override
    public List<String> hubNames() {
        return names;
    }

    /** The hub's input (V), or NaN for an unknown or unresponsive hub, or before the first step. */
    @Override
    public double inputVolts(String hub) {
        double[][] r = readings;
        int i = names.indexOf(hub);
        if (r == null || i < 0 || notResponding(hub)) return Double.NaN;
        return r[i][IN_V];
    }

    @Override
    public boolean notResponding(String hub) {
        return unresponsive && unresponsiveHub.equals(hub);
    }

    /**
     * The motor's current (A) in the model: 4.2 A at full power plus 0.05 A (the plant's current for the mechanisms
     * profile's plant-backed motors), or 12 A for the over-current fault.
     */
    @Override
    public double motorAmps(String motor) {
        if (overCurrentOn(motor)) return OVER_CURRENT_AMPS;
        double[] m = sim.motors.get(motor);
        if (m != null && m.length > MechanismRig.AMPS) return m[MechanismRig.AMPS]; // a plant-backed motor
        return m == null ? Double.NaN : Math.abs(m[0]) * 4.2 + 0.05;
    }

    /** The motor's current-alert flag (isOverCurrent): set for the intake motor by the over-current fault. */
    boolean overCurrentOn(String motor) {
        return overCurrent && OVER_CURRENT_MOTOR.equals(motor);
    }

    /** The hub warnings: the made-up one while {@code Sim/Fault/hubWarning} is on, else none (never unknown). */
    @Override
    public List<String> warnings() {
        List<String> out = new ArrayList<String>(1);
        if (warning) out.add(warningText());
        return out;
    }

    String warningText() {
        return "Simulated hub warning: " + faultHub + " saw low battery voltage (Sim/Fault/hubWarning)";
    }
}
