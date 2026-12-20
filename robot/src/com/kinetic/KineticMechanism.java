// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * A mechanism's control readouts for the app's flywheel and PID tuners, shot table, graphs, and Test Day page. Get one
 * with {@link Kinetic#mechanism(String)}; stage values each loop, then {@link #send()}:
 *
 * <pre>
 *   KineticMechanism shooter = Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40);   // once
 *   // every loop:
 *   shooter.setpoint(targetTps).measured(flywheel.getVelocity()).output(flywheel.getPower()).send();
 * </pre>
 *
 * <p>Default leaves under "&lt;name&gt;/" (each with its role and {@code meta.group = name}): {@code Setpoint},
 * {@code Measured}, {@code Output} (units power), {@code AtTarget}, {@code Error}, {@code Position} (ticks),
 * {@code Velocity} (ticks/s), {@code Current} (A), {@code AppliedVolts} (V), and {@code Goal} (the final target of a
 * profiled move). {@link #units(String)} labels setpoint, measured, error, and goal. Keep your
 * own names with {@link #names(String, String, String)} or {@link #leaf(String, String)} (before the first send):
 * {@code Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed").units("ticks/s")}.
 *
 * <p>With a {@link #tolerance(double)}, {@code AtTarget} is computed as |setpoint − measured| &lt;= tolerance whenever
 * {@link #atTarget(boolean)} was not called this loop (the last setpoint and measured values are remembered). With
 * {@link #publishError(boolean) publishError(true)}, {@code Error} = setpoint − measured is published when
 * {@link #error(double)} was not called. Only leaves you set (or that are computed) are created.
 *
 * <p>{@link #describe(String, String, double, double)} and {@link #geometry(double, double, double)} say once what the
 * mechanism is (type, units, travel, and size); the app reads them from {@code meta.mech} on the Setpoint leaf to label
 * graphs and draw the mechanism. They cost nothing per loop.
 *
 * <p>One instance per name, used from one thread. No allocation per loop when values are unchanged. Never throws; a
 * no-op in competition mode.
 */
public final class KineticMechanism {
    static final int SETPOINT = 0, MEASURED = 1, OUTPUT = 2, AT_TARGET = 3, ERROR = 4, POSITION = 5, VELOCITY = 6,
            CURRENT = 7, APPLIED_VOLTS = 8, GOAL = 9, LEAVES = 10;
    static final String[] ROLES = {KineticRoles.SETPOINT, KineticRoles.MEASURED, KineticRoles.OUTPUT,
            KineticRoles.AT_TARGET, KineticRoles.ERROR, KineticRoles.POSITION, KineticRoles.VELOCITY,
            KineticRoles.CURRENT, KineticRoles.APPLIED_VOLTS, KineticRoles.GOAL};
    /** Leaf names by index: the original eight, then the two added with the mechanism tools. */
    static final String[] DEFAULT_LEAVES = {"Setpoint", "Measured", "Output", "AtTarget", "Error", "Position", "Velocity",
            "Current", "AppliedVolts", "Goal"};
    private static final String[] DEFAULT_UNITS = {null, null, "power", null, null, "ticks", "ticks/s", "A", "V", null};
    /** The meta key on the Setpoint leaf that describe and geometry fill. */
    static final String META_MECH = "mech";

    private final String name;
    private final String[] leaves = DEFAULT_LEAVES.clone();
    private final KineticTopic[] handles = new KineticTopic[LEAVES];
    private final double[] values = new double[LEAVES];
    private String units;
    private double tolerance = Double.NaN;
    private boolean publishError;
    private double lastSetpoint = Double.NaN, lastMeasured = Double.NaN;
    private boolean atTarget;
    private int set;
    // describe and geometry (configuration; the meta.mech object is built when they change, never per loop)
    private String mechType, mechUnits;
    private double mechMin = Double.NaN, mechMax = Double.NaN;
    private double lengthIn = Double.NaN, pivotXIn = Double.NaN, pivotYIn = Double.NaN;
    private Map<String, Object> mech;

    KineticMechanism(String name) {
        this.name = name;
    }

    /** The name given to {@link Kinetic#mechanism(String)}. */
    public String name() {
        return name;
    }

    /** Units of setpoint, measured, and error ("ticks/s", "deg", "in"); null = none. */
    public KineticMechanism units(String units) {
        if (KineticTopic.same(units, this.units)) return this;
        this.units = units;
        for (int i : new int[]{SETPOINT, MEASURED, ERROR, GOAL}) {
            if (handles[i] != null) handles[i].units(units);
        }
        return this;
    }

    /**
     * What the mechanism is, published once as {@code meta.mech} on the Setpoint leaf: its type ("lift", "arm",
     * "turret", "flywheel", "roller", or "servo"; any other name is kept as given in lower case), the units of its
     * positions ("in", "deg", "rev", "ticks"), and its travel from min to max in those units (NaN leaves a bound out).
     * A null type removes the description. Configuration: call once (KineticMechanismControl calls it for you).
     */
    public KineticMechanism describe(String type, String units, double min, double max) {
        String t = type == null ? null : type.trim().toLowerCase(Locale.ROOT);
        if (t != null && t.isEmpty()) t = null;
        if (KineticTopic.same(t, mechType) && KineticTopic.same(units, mechUnits) && Kinetic.sameBits(min, mechMin)
                && Kinetic.sameBits(max, mechMax)) {
            return this;
        }
        mechType = t;
        mechUnits = units;
        mechMin = min;
        mechMax = max;
        return rebuildMech();
    }

    /**
     * The mechanism's size for drawing it, added to {@code meta.mech} next to {@link #describe}: the arm or slide length
     * and the pivot (or base) position on the robot, in inches (NaN leaves a value out). Shown once describe was called.
     */
    public KineticMechanism geometry(double lengthIn, double pivotXIn, double pivotYIn) {
        if (Kinetic.sameBits(lengthIn, this.lengthIn) && Kinetic.sameBits(pivotXIn, this.pivotXIn)
                && Kinetic.sameBits(pivotYIn, this.pivotYIn)) {
            return this;
        }
        this.lengthIn = lengthIn;
        this.pivotXIn = pivotXIn;
        this.pivotYIn = pivotYIn;
        return rebuildMech();
    }

    private KineticMechanism rebuildMech() {
        Map<String, Object> m = null;
        if (mechType != null) {
            m = new LinkedHashMap<String, Object>();
            m.put("type", mechType);
            if (mechUnits != null) m.put("units", mechUnits);
            putFinite(m, "min", mechMin);
            putFinite(m, "max", mechMax);
            putFinite(m, "len", lengthIn);
            putFinite(m, "px", pivotXIn);
            putFinite(m, "py", pivotYIn);
        }
        mech = m;
        KineticTopic h = handles[SETPOINT];
        if (h != null) h.metaObject(META_MECH, m);
        return this;
    }

    private static void putFinite(Map<String, Object> m, String key, double v) {
        if (!Double.isNaN(v) && !Double.isInfinite(v)) m.put(key, Double.valueOf(v));
    }

    /** AtTarget is computed as |setpoint − measured| &lt;= t when {@link #atTarget(boolean)} is not called. NaN = off. */
    public KineticMechanism tolerance(double t) {
        tolerance = t;
        return this;
    }

    /** true: Error = setpoint − measured is published when {@link #error(double)} is not called (default false). */
    public KineticMechanism publishError(boolean on) {
        publishError = on;
        return this;
    }

    /** Your names for the setpoint and measured leaves. */
    public KineticMechanism names(String setpointLeaf, String measuredLeaf) {
        leaf(KineticRoles.SETPOINT, setpointLeaf);
        return leaf(KineticRoles.MEASURED, measuredLeaf);
    }

    /** Your names for the setpoint, measured, and at-target leaves. */
    public KineticMechanism names(String setpointLeaf, String measuredLeaf, String atTargetLeaf) {
        names(setpointLeaf, measuredLeaf);
        return leaf(KineticRoles.AT_TARGET, atTargetLeaf);
    }

    /**
     * Renames one leaf ("&lt;name&gt;/&lt;leafName&gt;") by role, e.g. {@code leaf(KineticRoles.OUTPUT, "Power")}. Call
     * before the first send; a topic already published under the old name stays as it was.
     */
    public KineticMechanism leaf(String role, String leafName) {
        if (role == null || leafName == null || leafName.isEmpty()) return this;
        for (int i = 0; i < LEAVES; i++) {
            if (ROLES[i].equals(role)) {
                if (!leafName.equals(leaves[i])) {
                    leaves[i] = leafName;
                    handles[i] = null;
                }
                return this;
            }
        }
        Kinetic.logOnce("mechanism-leaf:" + name + ":" + role, "warn", "Kinetic.mechanism(" + name + ").leaf: '" + role
                + "' is not a mechanism role; ignored");
        return this;
    }

    private KineticMechanism stage(int i, double v) {
        values[i] = v;
        set |= 1 << i;
        return this;
    }

    /** Where the mechanism should be. */
    public KineticMechanism setpoint(double v) {
        lastSetpoint = v;
        return stage(SETPOINT, v);
    }

    /** Where the mechanism is. */
    public KineticMechanism measured(double v) {
        lastMeasured = v;
        return stage(MEASURED, v);
    }

    /** What the controller commands (usually motor power, -1..1). */
    public KineticMechanism output(double v) {
        return stage(OUTPUT, v);
    }

    /** At target (overrides the tolerance computation this loop). */
    public KineticMechanism atTarget(boolean b) {
        atTarget = b;
        set |= 1 << AT_TARGET;
        return this;
    }

    /** The controller's error. */
    public KineticMechanism error(double v) {
        return stage(ERROR, v);
    }

    /** Encoder position. */
    public KineticMechanism position(double v) {
        return stage(POSITION, v);
    }

    /** Encoder velocity. */
    public KineticMechanism velocity(double v) {
        return stage(VELOCITY, v);
    }

    /** Motor current in amps. */
    public KineticMechanism current(double amps) {
        return stage(CURRENT, amps);
    }

    /** The volts the controller asked for (power times the battery volts). */
    public KineticMechanism appliedVolts(double volts) {
        return stage(APPLIED_VOLTS, volts);
    }

    /** The final target of a profiled move (the setpoint is the profile's moving reference). Same units as setpoint. */
    public KineticMechanism goal(double v) {
        return stage(GOAL, v);
    }

    private KineticTopic handle(int i) {
        KineticTopic h = handles[i];
        if (h == null) {
            String u = (i == SETPOINT || i == MEASURED || i == ERROR || i == GOAL) ? units : DEFAULT_UNITS[i];
            h = Kinetic.topic(name + "/" + leaves[i]).role(ROLES[i]).group(name).units(u);
            if (i == SETPOINT && mech != null) h.metaObject(META_MECH, mech);
            handles[i] = h;
        }
        return h;
    }

    /** Publishes what was set since the last send (plus computed AtTarget and Error), then forgets it. */
    public void send() {
        int s = set;
        set = 0;
        if (name == null || Kinetic.off()) return;
        try {
            boolean known = !Double.isNaN(lastSetpoint) && !Double.isNaN(lastMeasured);
            boolean at = atTarget;
            if ((s & 1 << AT_TARGET) == 0 && !Double.isNaN(tolerance) && known) {
                at = Math.abs(lastSetpoint - lastMeasured) <= tolerance;
                s |= 1 << AT_TARGET;
            }
            if ((s & 1 << ERROR) == 0 && publishError && known) {
                values[ERROR] = lastSetpoint - lastMeasured;
                s |= 1 << ERROR;
            }
            if (s == 0) return;
            for (int i = 0; i < LEAVES; i++) {
                if ((s & 1 << i) == 0) continue;
                if (i == AT_TARGET) handle(i).put(at);
                else handle(i).put(values[i]);
            }
        } catch (Throwable t) {
            Kinetic.failOnce("mechanism.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticMechanism(" + name + ")";
    }
}
