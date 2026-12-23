// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A handle on one topic: its metadata (role, group, units, label, description, range) plus allocation-free value
 * writes and inputs that carry that metadata. Get one with {@link Kinetic#topic(String)}; the same instance is returned
 * for the same name, so keeping it in a field or calling {@code Kinetic.topic(name)} every loop are equally cheap.
 *
 * <pre>
 *   KineticTopic vel = Kinetic.topic("Shooter/Velocity").units("ticks/s").role(KineticRoles.MEASURED).group("Shooter");
 *   ...
 *   vel.put(flywheel.getVelocity());          // every loop: no allocation when the value is unchanged
 * </pre>
 *
 * <p>Metadata setters return this handle and are meant for configuration (they build a new meta map only when the value
 * differs, and the next write re-announces the topic once). Values: the same overloads and conversions as
 * {@link Kinetic#put(String, double)} and its siblings. A write after the type changed (a double topic written with a
 * string) re-announces the topic with the new type.
 *
 * <p>Thread-safe. Never throws into robot code (a failure is logged once per handle and call). In competition mode every
 * call returns at once (inputs return their default).
 */
public final class KineticTopic {
    /** The meta keys every handle owns (set through the setters; a merge replaces them, see merge). */
    private static final Set<String> CORE_KEYS = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(
            "role", "group", "units", "label", "description", "min", "max", "step")));

    private final String name;

    // configuration, guarded by this
    private String role, group, units, label, description;
    private volatile double min = Double.NaN, max = Double.NaN;
    private double step = Double.NaN;
    private LinkedHashMap<String, Object> extra;
    /** Extra keys this handle set through meta(key, value); with CORE_KEYS, the keys it owns in the topic's meta. */
    private final Set<String> owned = new HashSet<String>();

    /** Immutable meta built at configuration time; null until a setter was called. */
    private volatile Map<String, Object> meta;
    /** The meta changed since the topic was last defined. */
    private volatile boolean metaDirty;
    private volatile Topic cached;

    KineticTopic(String name) {
        this.name = name;
    }

    /** The full topic name. */
    public String name() {
        return name;
    }

    // ------------------------------------------------------------------------------------------------ metadata

    /** Units shown next to the value ("in", "ticks/s", "deg", "V"); null removes them. */
    public synchronized KineticTopic units(String units) {
        if (!same(units, this.units)) {
            this.units = units;
            rebuild();
        }
        return this;
    }

    /** One sentence of help shown by the app; null removes it. */
    public synchronized KineticTopic description(String text) {
        if (!same(text, description)) {
            description = text;
            rebuild();
        }
        return this;
    }

    /** Short display name; null removes it. */
    public synchronized KineticTopic label(String label) {
        if (!same(label, this.label)) {
            this.label = label;
            rebuild();
        }
        return this;
    }

    /** What the value means (a {@link KineticRoles} constant, or any string); null removes it. */
    public synchronized KineticTopic role(String role) {
        if (!same(role, this.role)) {
            this.role = role;
            rebuild();
        }
        return this;
    }

    /** Which instance the value belongs to (the camera, mechanism, drive, or odometry name); null removes it. */
    public synchronized KineticTopic group(String group) {
        if (!same(group, this.group)) {
            this.group = group;
            rebuild();
        }
        return this;
    }

    /**
     * Lowest value. On a writable number ({@link #number(double)}) the robot refuses a set below it and clamps the value
     * it returns; on a readout it is the display range. NaN removes it.
     */
    public synchronized KineticTopic min(double min) {
        if (!Kinetic.sameBits(min, this.min)) {
            this.min = min;
            rebuild();
        }
        return this;
    }

    /** Highest value (see {@link #min(double)}). NaN removes it. */
    public synchronized KineticTopic max(double max) {
        if (!Kinetic.sameBits(max, this.max)) {
            this.max = max;
            rebuild();
        }
        return this;
    }

    /** Increment for the app's slider and arrows. NaN removes it. */
    public synchronized KineticTopic step(double step) {
        if (!Kinetic.sameBits(step, this.step)) {
            this.step = step;
            rebuild();
        }
        return this;
    }

    /**
     * Any other meta key (an escape hatch; "role", "group", "units", "label", "description", "min", "max", and "step" go
     * through their setters). A null value removes the key.
     */
    public synchronized KineticTopic meta(String key, String value) {
        if (key == null) return this;
        if (reservedString(key, value)) return this;
        if (isRange(key)) return this;
        putExtra(key, value);
        return this;
    }

    /** Same as {@link #meta(String, String)} for a number (NaN removes the key). */
    public synchronized KineticTopic meta(String key, double value) {
        if (key == null) return this;
        if ("min".equals(key)) return min(value);
        if ("max".equals(key)) return max(value);
        if ("step".equals(key)) return step(value);
        if (isReservedString(key)) return this;
        putExtra(key, Double.isNaN(value) ? null : Double.valueOf(value));
        return this;
    }

    /** Same as {@link #meta(String, String)} for a boolean. */
    public synchronized KineticTopic meta(String key, boolean value) {
        if (key == null || isReservedString(key) || isRange(key)) return this;
        putExtra(key, Boolean.valueOf(value));
        return this;
    }

    /**
     * A nested object meta key (for example {@code meta.mech} on a mechanism's Setpoint leaf, set by
     * {@link KineticMechanism#describe(String, String, double, double)}). Stores an unmodifiable copy (later changes to
     * the caller's map are not seen); a null value removes the key. The keys the scalar setters own are refused.
     * Configuration-time only: it builds a new meta map when the value differs.
     */
    synchronized KineticTopic metaObject(String key, Map<String, Object> value) {
        if (key == null || isReservedString(key) || isRange(key)) return this;
        putExtra(key, value == null ? null
                : Collections.unmodifiableMap(new LinkedHashMap<String, Object>(value)));
        return this;
    }

    private static boolean isReservedString(String key) {
        return "role".equals(key) || "group".equals(key) || "units".equals(key) || "label".equals(key)
                || "description".equals(key);
    }

    private static boolean isRange(String key) {
        return "min".equals(key) || "max".equals(key) || "step".equals(key);
    }

    private boolean reservedString(String key, String value) {
        if ("role".equals(key)) role(value);
        else if ("group".equals(key)) group(value);
        else if ("units".equals(key)) units(value);
        else if ("label".equals(key)) label(value);
        else if ("description".equals(key)) description(value);
        else return false;
        return true;
    }

    private void putExtra(String key, Object value) {
        Object cur = extra == null ? null : extra.get(key);
        if (value == null ? cur == null && (extra == null || !extra.containsKey(key)) : value.equals(cur)) return;
        if (extra == null) extra = new LinkedHashMap<String, Object>();
        if (value == null) extra.remove(key);
        else extra.put(key, value);
        owned.add(key);
        rebuild();
    }

    private void rebuild() {
        LinkedHashMap<String, Object> m = new LinkedHashMap<String, Object>();
        putIf(m, "role", role);
        putIf(m, "group", group);
        putIf(m, "units", units);
        putIf(m, "label", label);
        putIf(m, "description", description);
        if (!Double.isNaN(min)) m.put("min", min);
        if (!Double.isNaN(max)) m.put("max", max);
        if (!Double.isNaN(step)) m.put("step", step);
        if (extra != null) m.putAll(extra);
        meta = Collections.unmodifiableMap(m);
        metaDirty = true;
    }

    private static void putIf(Map<String, Object> m, String k, String v) {
        if (v != null) m.put(k, v);
    }

    static boolean same(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    // ------------------------------------------------------------------------------------------------ topic access

    /** The topic for a value write of this type: cached, re-defined only after a meta, type, or removal change. */
    Topic ensureValue(TopicStore s, String type) {
        Topic t = cached;
        if (t != null && !metaDirty && type.equals(t.type()) && s.get(name) == t) return t;
        return redefine(s, type, null, null);
    }

    /** The topic for an input of this kind (writable). */
    private Topic ensureInput(TopicStore s, String type, String kind, Object def) {
        Topic t = cachedInput(s, type, kind);
        return t != null ? t : redefine(s, type, kind, def);
    }

    /** The cached input topic when it is still valid, else null (no allocation). */
    private Topic cachedInput(TopicStore s, String type, String kind) {
        Topic t = cached;
        if (t != null && !metaDirty && t.writable() && kind.equals(t.kind()) && type.equals(t.type())
                && s.get(name) == t) {
            return t;
        }
        return null;
    }

    private synchronized Topic redefine(TopicStore s, String type, String inputKind, Object def) {
        metaDirty = false; // before define: a concurrent meta change sets it again
        Map<String, Object> m = meta;
        Topic t = s.get(name);
        if (inputKind != null) {
            t = s.define(name, type, inputKind, true, merge(t == null ? null : t.meta(), m), def);
        } else if (t == null) {
            t = s.define(name, type, null, false, m, null);
        } else {
            String k = t.kind();
            t = s.define(name, type, "value".equals(k) ? null : k, t.writable(), merge(t.meta(), m), null);
        }
        cached = t;
        return t;
    }

    /** The topic's existing meta with this handle's keys replaced (keys set elsewhere, like chooser options, stay). */
    private Map<String, Object> merge(Map<String, Object> existing, Map<String, Object> mine) {
        if (mine == null) return null; // define keeps the existing meta
        if (existing == null || existing.isEmpty() || existing == mine) return mine;
        LinkedHashMap<String, Object> out = new LinkedHashMap<String, Object>();
        for (Map.Entry<String, Object> e : existing.entrySet()) {
            if (!CORE_KEYS.contains(e.getKey()) && !owned.contains(e.getKey())) out.put(e.getKey(), e.getValue());
        }
        out.putAll(mine);
        return TopicStore.metaEquals(out, mine) ? mine : Collections.unmodifiableMap(out);
    }

    // ------------------------------------------------------------------------------------------------ values

    /** Publishes a double (no allocation when unchanged; NaN and infinities are sent as null). */
    public void put(double v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            s.setDouble(ensureValue(s, Topic.DOUBLE), v, KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a float as a double topic. */
    public void put(float v) {
        put((double) v);
    }

    /** Publishes an int as a double topic. */
    public void put(int v) {
        put((double) v);
    }

    /** Publishes a long as a double topic (exact up to 2^53). */
    public void put(long v) {
        put((double) v);
    }

    /** Publishes a boolean. */
    public void put(boolean v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            s.setValue(ensureValue(s, Topic.BOOLEAN), v ? Boolean.TRUE : Boolean.FALSE, KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a string (null is sent as ""). */
    public void put(String v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            s.setValue(ensureValue(s, Topic.STRING), v == null ? "" : v, KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes an enum constant as a string topic ({@code v.name()}; null is sent as ""). */
    public void put(Enum<?> v) {
        put(v == null ? "" : v.name());
    }

    /** Publishes a double array. No allocation when equal to the current value; otherwise one copy. */
    public void put(double[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            putDoubles(v, v == null ? 0 : v.length);
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a float array as a double array (no allocation when unchanged). */
    public void put(float[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic t = ensureValue(s, Topic.DOUBLE_ARR);
            int n = v == null ? 0 : v.length;
            Object cur = t.value();
            if (cur instanceof double[] && ((double[]) cur).length == n) {
                double[] c = (double[]) cur;
                int i = 0;
                while (i < n && Kinetic.sameBits(c[i], v[i])) i++;
                if (i == n) return;
            }
            s.setValue(t, TopicValues.toDoubles(v), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes an int array as a double array (no allocation when unchanged). */
    public void put(int[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic t = ensureValue(s, Topic.DOUBLE_ARR);
            int n = v == null ? 0 : v.length;
            Object cur = t.value();
            if (cur instanceof double[] && ((double[]) cur).length == n) {
                double[] c = (double[]) cur;
                int i = 0;
                while (i < n && Kinetic.sameBits(c[i], v[i])) i++;
                if (i == n) return;
            }
            s.setValue(t, TopicValues.toDoubles(v), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a long array as a double array (no allocation when unchanged). */
    public void put(long[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic t = ensureValue(s, Topic.DOUBLE_ARR);
            int n = v == null ? 0 : v.length;
            Object cur = t.value();
            if (cur instanceof double[] && ((double[]) cur).length == n) {
                double[] c = (double[]) cur;
                int i = 0;
                while (i < n && Kinetic.sameBits(c[i], (double) v[i])) i++;
                if (i == n) return;
            }
            s.setValue(t, TopicValues.toDoubles(v), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a boolean array (no allocation when unchanged). */
    public void put(boolean[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic t = ensureValue(s, Topic.BOOLEAN_ARR);
            boolean[] a = v == null ? TopicValues.NO_BOOLEANS : v;
            Object cur = t.value();
            if (cur instanceof boolean[] && Arrays.equals((boolean[]) cur, a)) return;
            s.setValue(t, a.clone(), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a string array (no allocation when unchanged; null elements are sent as null). */
    public void put(String[] v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic t = ensureValue(s, Topic.STRING_ARR);
            String[] a = v == null ? TopicValues.NO_STRINGS : v;
            Object cur = t.value();
            if (cur instanceof String[] && Arrays.equals((String[]) cur, a)) return;
            s.setValue(t, a.clone(), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a list with the rules of {@link Kinetic#put(String, List)}. Allocates; not for tight loops. */
    public void put(List<?> v) {
        put((Object) v);
    }

    /** Publishes a map as a JSON object (see {@link Kinetic#put(String, Map)}). Allocates; not for tight loops. */
    public void put(Map<String, ?> v) {
        put((Object) v);
    }

    /** Publishes any value with the rules of {@link Kinetic#put(String, Object)}. */
    public void put(Object v) {
        if (name == null || Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic cur = s.get(name);
            Object[] out = new Object[1];
            String type = TopicValues.convert(name, v, cur == null ? null : cur.type(), out);
            if (type == null) return;
            if (Topic.DOUBLE.equals(type)) {
                s.setDouble(ensureValue(s, type), ((Double) out[0]).doubleValue(), KineticCore.now());
            } else {
                s.setValue(ensureValue(s, type), out[0], KineticCore.now());
            }
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** Publishes a JSON value (must be valid JSON; invalid JSON is logged once and ignored). */
    public void putJson(String json) {
        if (name == null || Kinetic.off()) return;
        try {
            Json.parse(json);
            TopicStore s = Kinetic.store();
            s.setValue(ensureValue(s, Topic.JSON), new Json.Raw(json), KineticCore.now());
        } catch (Throwable t) {
            Kinetic.failOnce("putJson", name, t);
        }
    }

    /** Writes the first n values of src as a double array; no allocation when equal to the current value. */
    void putDoubles(double[] src, int n) {
        TopicStore s = Kinetic.store();
        Topic t = ensureValue(s, Topic.DOUBLE_ARR);
        Object cur = t.value();
        if (cur instanceof double[] && ((double[]) cur).length == n) {
            double[] c = (double[]) cur;
            int i = 0;
            while (i < n && Kinetic.sameBits(c[i], src[i])) i++;
            if (i == n) return;
        }
        s.setValue(t, n == 0 ? new double[0] : Arrays.copyOf(src, n), KineticCore.now());
    }

    /** Writes [a, b, c]; no allocation when unchanged. Caller checks competition mode and catches. */
    void putVector(double a, double b, double c) {
        TopicStore s = Kinetic.store();
        Topic t = ensureValue(s, Topic.DOUBLE_ARR);
        Object cur = t.value();
        if (cur instanceof double[]) {
            double[] v = (double[]) cur;
            if (v.length == 3 && Kinetic.sameBits(v[0], a) && Kinetic.sameBits(v[1], b) && Kinetic.sameBits(v[2], c)) {
                return;
            }
        }
        s.setValue(t, new double[]{a, b, c}, KineticCore.now());
    }

    // ------------------------------------------------------------------------------------------------ inputs

    /**
     * A number the app can edit, carrying this handle's metadata. Returns the current value (def until changed), clamped
     * to this handle's min and max; the robot also refuses an app set outside them.
     */
    public double number(double def) {
        if (name == null || Kinetic.off()) return def;
        try {
            Topic t = numberTopic(def);
            Object v = t.value();
            return clamp(v instanceof Double ? ((Double) v).doubleValue() : def, def);
        } catch (Throwable e) {
            Kinetic.failOnce("number", name, e);
            return def;
        }
    }

    /**
     * The topic of {@link #number(double)}, defined when missing with def clamped to the range. Kinetic.tunable also
     * uses it.
     */
    Topic numberTopic(double def) {
        TopicStore s = Kinetic.store();
        Topic t = cachedInput(s, Topic.DOUBLE, "number");
        return t != null ? t : redefine(s, Topic.DOUBLE, "number", Double.valueOf(clamp(def, def)));
    }

    double clamp(double v, double def) {
        if (Double.isNaN(v)) return def;
        double lo = min, hi = max;
        if (!Double.isNaN(lo) && v < lo) return lo;
        if (!Double.isNaN(hi) && v > hi) return hi;
        return v;
    }

    /** An on/off switch the app can flip, carrying this handle's metadata. */
    public boolean toggle(boolean def) {
        if (name == null || Kinetic.off()) return def;
        try {
            Topic t = ensureInput(Kinetic.store(), Topic.BOOLEAN, "toggle", def ? Boolean.TRUE : Boolean.FALSE);
            Object v = t.value();
            return v instanceof Boolean ? ((Boolean) v).booleanValue() : def;
        } catch (Throwable e) {
            Kinetic.failOnce("toggle", name, e);
            return def;
        }
    }

    /** A text field the app can edit, carrying this handle's metadata. */
    public String text(String def) {
        if (name == null || Kinetic.off()) return def;
        try {
            Topic t = ensureInput(Kinetic.store(), Topic.STRING, "text", def == null ? "" : def);
            Object v = t.value();
            return v instanceof String ? (String) v : def;
        } catch (Throwable e) {
            Kinetic.failOnce("text", name, e);
            return def;
        }
    }

    /** True once per app press (the topic is reset to false when this returns true). */
    public boolean button() {
        if (name == null || Kinetic.off()) return false;
        try {
            TopicStore s = Kinetic.store();
            return s.consumeButton(ensureInput(s, Topic.BOOLEAN, "button", Boolean.FALSE));
        } catch (Throwable e) {
            Kinetic.failOnce("button", name, e);
            return false;
        }
    }

    @Override
    public String toString() {
        return "KineticTopic(" + name + ")";
    }
}
