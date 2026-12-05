package com.kinetic.core;

import com.kinetic.KineticTunable;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Array;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Live-tunable static fields (reflection over registered classes and their nested classes, recursively), with saved
 * overrides persisted as JSON ({id: value}) in the storage directory and applied at registration.
 *
 * <p>Fields and classes may carry {@link KineticTunable}: its label, units, range, step, description, role, and
 * whileRunning flag are published with the field, and the range and whileRunning rules are enforced here (a set, save,
 * or revert that breaks them is refused with a readable message; a saved value outside the range is ignored at start).
 */
public final class Tunables {
    public static final String FILE_NAME = "tunables.json";
    static final String FINAL_CONST_REASON =
            "static final: javac copies the value into the code; remove 'final' to tune it";
    static final String FINAL_REF_REASON = "static final: remove 'final' to tune it";

    /** Callback for every value change (from the dashboard or a revert). */
    public interface Listener {
        void onChanged(String id, Object value);
    }

    /** Manifest version sent with the tunables ("protocol" in TunablesMsg and /api/tunables). */
    public static final String TUNING_PROTOCOL = "kinetic-tuning/1";

    /** Thrown when a value is outside a field's @KineticTunable range (a refusal, not a type error). */
    static final class OutOfRangeException extends IllegalArgumentException {
        OutOfRangeException(String msg) {
            super(msg);
        }
    }

    /** What a field's {@link KineticTunable} says, after validation. */
    static final class Annotation {
        String label = "", units = "", description = "", role = "";
        double min = Double.NEGATIVE_INFINITY, max = Double.POSITIVE_INFINITY, step = 0;
        boolean declared = true, whileRunning = true;

        boolean hasRange() {
            return hasRange(min, max);
        }

        /** True when either bound is finite (an infinite bound is open). */
        static boolean hasRange(double min, double max) {
            return min > Double.NEGATIVE_INFINITY || max < Double.POSITIVE_INFINITY;
        }
    }

    public static final class Entry {
        public final String id, group, name, className, type;
        final Field field;
        final boolean readOnly;
        final String readOnlyReason;
        final boolean finalArray;
        final String[] enumValues;
        final Object defaultValue; // deep copy captured at registration
        final String defaultJson;
        /** The field's @KineticTunable after validation; null when the field has none. */
        Annotation ann;
        String lastJson;
        boolean savedApplied;

        Entry(String group, Field f, String type, Object def) {
            this.group = group;
            this.name = f.getName();
            this.id = group + "." + f.getName();
            this.className = f.getDeclaringClass().getName();
            this.type = type;
            this.field = f;
            boolean fin = Modifier.isFinal(f.getModifiers());
            this.finalArray = fin && f.getType().isArray();
            this.readOnly = fin && !f.getType().isArray();
            this.readOnlyReason = !readOnly ? null
                    : (f.getType().isPrimitive() || f.getType() == String.class) ? FINAL_CONST_REASON : FINAL_REF_REASON;
            if (f.getType().isEnum()) {
                Object[] cs = f.getType().getEnumConstants();
                enumValues = new String[cs.length];
                for (int i = 0; i < cs.length; i++) enumValues[i] = ((Enum<?>) cs[i]).name();
            } else {
                enumValues = null;
            }
            this.defaultValue = def;
            this.defaultJson = Json.write(def);
            this.lastJson = defaultJson;
        }
    }

    private static final class Group {
        final String name, className;
        final List<Entry> fields = new ArrayList<Entry>();
        String label = "", description = "";

        Group(String name, String className) {
            this.name = name;
            this.className = className;
        }
    }

    private final KineticCore core;
    private final LinkedHashMap<String, Group> groups = new LinkedHashMap<String, Group>();
    private final LinkedHashMap<String, Entry> entries = new LinkedHashMap<String, Entry>();
    private final Set<Class<?>> registered = new HashSet<Class<?>>();
    private final Map<String, Object> saved = new TreeMap<String, Object>(); // id -> JSON value
    private File storageDir;
    private boolean savedLoaded;

    Tunables(KineticCore core) {
        this.core = core;
    }

    // ------------------------------------------------------------------------------------------------ registration

    /** Registers classes (nested classes included). Saved overrides are applied now if the storage dir is known. */
    public void register(Class<?>... classes) {
        List<String> applied;
        synchronized (this) {
            boolean any = false;
            for (Class<?> c : classes) {
                if (c == null || !registered.add(c)) continue;
                any = true;
                walk(c, c);
            }
            if (!any) return;
            applied = applySavedLocked();
        }
        reportApplied(applied);
        core.onTunablesChanged();
    }

    /** Sets the storage directory, loads saved overrides, and applies them to classes registered earlier. */
    public void setStorageDir(File dir) {
        List<String> applied;
        synchronized (this) {
            storageDir = dir;
            loadLocked();
            applied = applySavedLocked();
        }
        reportApplied(applied);
        core.onTunablesChanged();
    }

    private void walk(Class<?> c, Class<?> top) {
        if (c.isEnum() || c.isAnnotation() || c.isAnonymousClass() || c.isLocalClass() || c.isSynthetic()) return;
        KineticTunable classAnn = null;
        try {
            classAnn = c.getAnnotation(KineticTunable.class);
        } catch (Throwable ignored) {
            // unreadable annotation: treat the class as unannotated
        }
        if (classAnn != null && classAnn.exclude()) return;
        String group = groupName(c, top);
        Field[] fs;
        try {
            fs = c.getDeclaredFields();
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot read the fields of " + c.getName() + ": " + t);
            return;
        }
        for (Field f : fs) {
            int mod = f.getModifiers();
            if (!Modifier.isStatic(mod) || !Modifier.isPublic(mod) || f.isSynthetic()) continue;
            String type = typeOf(f.getType());
            if (type == null) continue;
            KineticTunable fieldAnn = null;
            try {
                fieldAnn = f.getAnnotation(KineticTunable.class);
            } catch (Throwable ignored) {
                // unreadable annotation: treat the field as unannotated
            }
            if (fieldAnn != null && fieldAnn.exclude()) continue;
            try {
                f.setAccessible(true);
                Object v = f.get(null);
                Entry e = new Entry(group, f, type, deepCopy(v));
                if (fieldAnn != null) e.ann = readAnnotation(e.id, type, v, fieldAnn);
                Group g = groups.get(group);
                if (g == null) {
                    g = new Group(group, c.getName());
                    if (classAnn != null) {
                        g.label = classAnn.label() == null ? "" : classAnn.label();
                        g.description = classAnn.description() == null ? "" : classAnn.description();
                    }
                    groups.put(group, g);
                }
                g.fields.add(e);
                entries.put(e.id, e);
            } catch (Throwable t) {
                core.logInternal("warn", "Cannot read " + c.getName() + "." + f.getName() + ": " + t);
            }
        }
        Class<?>[] nested;
        try {
            nested = c.getDeclaredClasses();
        } catch (Throwable t) {
            return;
        }
        // getDeclaredClasses() order is unspecified; sort by the order of appearance in the binary name for stability
        Arrays.sort(nested, new Comparator<Class<?>>() {
            @Override
            public int compare(Class<?> a, Class<?> b) {
                return a.getName().compareTo(b.getName());
            }
        });
        for (Class<?> n : nested) {
            if (Modifier.isStatic(n.getModifiers())) walk(n, top);
        }
    }

    static String groupName(Class<?> c, Class<?> top) {
        String topName = top.getName();
        int dot = topName.lastIndexOf('.');
        String rel = dot >= 0 ? c.getName().substring(dot + 1) : c.getName();
        return rel.replace('$', '.');
    }

    static String typeOf(Class<?> t) {
        if (t == double.class) return "double";
        if (t == float.class) return "float";
        if (t == int.class) return "int";
        if (t == long.class) return "long";
        if (t == short.class) return "short";
        if (t == byte.class) return "byte";
        if (t == boolean.class) return "boolean";
        if (t == char.class) return "char";
        if (t == String.class) return "string";
        if (t.isEnum()) return "enum";
        if (t == double[].class) return "double[]";
        if (t == float[].class) return "float[]";
        if (t == int[].class) return "int[]";
        if (t == long[].class) return "long[]";
        if (t == boolean[].class) return "boolean[]";
        if (t == String[].class) return "string[]";
        if (t == double[][].class) return "double[][]";
        if (t == int[][].class) return "int[][]";
        return null;
    }

    /** True for the types a numeric range applies to (numbers and arrays or tables of numbers). */
    static boolean isNumericType(String type) {
        return "double".equals(type) || "float".equals(type) || "int".equals(type) || "long".equals(type)
                || "short".equals(type) || "byte".equals(type) || "double[]".equals(type) || "float[]".equals(type)
                || "int[]".equals(type) || "long[]".equals(type) || "double[][]".equals(type) || "int[][]".equals(type);
    }

    /**
     * Validates a field's annotation. Never throws: a problem is logged once and the field is published as undeclared
     * ({@code declared: false}) without a range.
     */
    private Annotation readAnnotation(String id, String type, Object codeValue, KineticTunable a) {
        Annotation m = new Annotation();
        try {
            m.label = a.label() == null ? "" : a.label();
            m.units = a.units() == null ? "" : a.units();
            m.description = a.description() == null ? "" : a.description();
            m.role = a.role() == null ? "" : a.role();
            m.whileRunning = a.whileRunning();
            double min = a.min(), max = a.max(), step = a.step();
            String problem = null;
            if (Double.isNaN(step) || Double.isInfinite(step) || step < 0) {
                problem = "step must be a finite number of 0 or more, not " + fmt(step);
                step = 0;
            }
            m.step = step;
            boolean hasRange = Annotation.hasRange(min, max);
            if (problem == null && (Double.isNaN(min) || Double.isNaN(max))) {
                problem = "min and max must be numbers";
            } else if (problem == null && min > max) {
                problem = "min " + fmt(min) + " is greater than max " + fmt(max);
            } else if (problem == null && hasRange && !isNumericType(type)) {
                problem = "a range applies only to number fields";
            } else if (problem == null && hasRange) {
                String bad = firstOutside(codeValue, min, max);
                if (bad != null) problem = "the code value " + bad + " is outside " + rangeText(min, max);
            }
            if (problem != null) {
                m.declared = false;
                core.logInternal("error", id + ": " + problem + "; its range is ignored (@KineticTunable)");
            } else {
                m.min = min;
                m.max = max;
            }
        } catch (Throwable t) {
            m.declared = false;
            m.min = Double.NEGATIVE_INFINITY;
            m.max = Double.POSITIVE_INFINITY;
            core.logInternal("error", id + ": cannot read @KineticTunable: " + t);
        }
        return m;
    }

    /** The first number in v (a number or a nested array of numbers) outside [min, max], formatted; null if none. */
    static String firstOutside(Object v, double min, double max) {
        if (v == null) return null;
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return d < min || d > max ? fmt(d) : null;
        }
        if (v.getClass().isArray()) {
            int n = Array.getLength(v);
            for (int i = 0; i < n; i++) {
                String s = firstOutside(Array.get(v, i), min, max);
                if (s != null) return s;
            }
        }
        return null;
    }

    static String rangeText(double min, double max) {
        if (min > Double.NEGATIVE_INFINITY && max < Double.POSITIVE_INFINITY) return fmt(min) + ".." + fmt(max);
        if (min > Double.NEGATIVE_INFINITY) return "the minimum " + fmt(min);
        return "the maximum " + fmt(max);
    }

    static String fmt(double d) {
        StringBuilder sb = new StringBuilder();
        if (Double.isNaN(d) || Double.isInfinite(d)) return String.valueOf(d);
        Json.writeDouble(sb, d);
        return sb.toString();
    }

    /**
     * "between min and max", "at least min", or "at most max". Each caller decides which bounds count: a field's range
     * by finiteness, a topic's meta by key presence (so an infinite bound there still reads "between").
     */
    static String ruleText(boolean hasMin, double min, boolean hasMax, double max) {
        if (hasMin && hasMax) return "between " + fmt(min) + " and " + fmt(max);
        return hasMin ? "at least " + fmt(min) : "at most " + fmt(max);
    }

    /** Refuses a converted value outside the entry's range (every element of an array). */
    private static void checkRange(Entry e, Object v) {
        Annotation a = e.ann;
        if (a == null || !a.hasRange()) return;
        String bad = firstOutside(v, a.min, a.max);
        if (bad == null) return;
        String rule = ruleText(a.min > Double.NEGATIVE_INFINITY, a.min, a.max < Double.POSITIVE_INFINITY, a.max);
        String what = e.type.endsWith("]") ? "Every value of " + e.id : e.id;
        throw new OutOfRangeException(what + " must be " + rule + ", not " + bad);
    }

    /** True when the entry may not change now (whileRunning = false and an OpMode is RUNNING). */
    private boolean lockedWhileRunning(Entry e) {
        return e.ann != null && !e.ann.whileRunning && "RUNNING".equals(core.opModeState());
    }

    private static String whileRunningMessage(Entry e) {
        return e.id + " can change only while no OpMode is running";
    }

    static Object deepCopy(Object v) {
        if (v == null || !v.getClass().isArray()) return v;
        int n = Array.getLength(v);
        Object out = Array.newInstance(v.getClass().getComponentType(), n);
        for (int i = 0; i < n; i++) Array.set(out, i, deepCopy(Array.get(v, i)));
        return out;
    }

    // ------------------------------------------------------------------------------------------------ queries

    public synchronized Entry entry(String id) {
        return entries.get(id);
    }

    public synchronized int size() {
        return entries.size();
    }

    /** Current value (deep copy). */
    public synchronized Object get(String id) {
        Entry e = entries.get(id);
        if (e == null) return null;
        return currentValue(e);
    }

    private Object currentValue(Entry e) {
        try {
            return deepCopy(e.field.get(null));
        } catch (Exception ex) {
            return null;
        }
    }

    /** Number of saved overrides that differ from the compiled defaults. */
    public synchronized int savedActiveCount() {
        int n = 0;
        for (Entry e : entries.values()) {
            if (saved.containsKey(e.id) && !Json.write(currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /** TunablesMsg payload groups. */
    public synchronized List<Object> groupsJson() {
        List<Object> out = new ArrayList<Object>();
        for (Group g : groups.values()) {
            List<Object> fs = new ArrayList<Object>();
            for (Entry e : g.fields) fs.add(fieldJsonLocked(e));
            Map<String, Object> gm = Json.obj("name", g.name, "className", g.className, "fields", fs);
            if (!g.label.isEmpty()) gm.put("label", g.label);
            if (!g.description.isEmpty()) gm.put("description", g.description);
            out.add(gm);
        }
        return out;
    }

    /**
     * The full tunables manifest: {@code groups} (as {@link #groupsJson()}), {@code protocol} ({@link #TUNING_PROTOCOL}),
     * {@code overrides} (how many fields differ from the code), and {@code snapshot} (paste-ready text listing them).
     * Used by TunablesMsg and GET /api/tunables.
     */
    public synchronized Map<String, Object> manifestJson() {
        return Json.obj("groups", groupsJson(), "protocol", TUNING_PROTOCOL, "overrides", overrideCount(),
                "snapshot", snapshotText());
    }

    /** Number of fields whose current value differs from the value compiled into the code. */
    public synchronized int overrideCount() {
        int n = 0;
        for (Entry e : entries.values()) {
            if (!Json.write(currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /**
     * Paste-ready text: a two-line header, then one line per field whose value differs from the code,
     * {@code "<id> = <value>   (code <default>[, saved on the robot])"}. Empty when nothing differs. This is how a tuned
     * value becomes permanent: a person types it into the named constant and redeploys; Kinetic never edits Java itself.
     */
    public synchronized String snapshotText() {
        StringBuilder sb = new StringBuilder();
        for (Entry e : entries.values()) {
            String cur = Json.write(currentValue(e));
            if (cur.equals(e.defaultJson)) continue;
            if (sb.length() == 0) {
                sb.append("# Kinetic tuning snapshot: values on the robot that differ from the code.\n");
                sb.append("# Type each one into the named constant and redeploy. Kinetic never edits your Java on its own.\n");
            }
            sb.append(e.id).append(" = ").append(cur).append("   (code ").append(e.defaultJson);
            if (saved.containsKey(e.id)) sb.append(", saved on the robot");
            sb.append(")\n");
        }
        return sb.toString();
    }

    public synchronized Map<String, Object> fieldJson(String id) {
        Entry e = entries.get(id);
        return e == null ? null : fieldJsonLocked(e);
    }

    private Map<String, Object> fieldJsonLocked(Entry e) {
        Object cur = currentValue(e);
        String curJson = Json.write(cur);
        e.lastJson = curJson;
        Map<String, Object> m = Json.obj("id", e.id, "group", e.group, "name", e.name, "className", e.className,
                "type", e.type, "value", new Json.Raw(curJson), "defaultValue", new Json.Raw(e.defaultJson),
                "saved", saved.containsKey(e.id), "modified", !curJson.equals(e.defaultJson));
        if (e.enumValues != null) m.put("enumValues", e.enumValues);
        if (e.readOnly) {
            m.put("readOnly", true);
            m.put("readOnlyReason", e.readOnlyReason);
        }
        Annotation a = e.ann;
        if (a != null) {
            if (!a.label.isEmpty()) m.put("label", a.label);
            if (!a.units.isEmpty()) m.put("units", a.units);
            if (a.min > Double.NEGATIVE_INFINITY) m.put("min", a.min);
            if (a.max < Double.POSITIVE_INFINITY) m.put("max", a.max);
            if (a.step > 0) m.put("step", a.step);
            if (!a.description.isEmpty()) m.put("description", a.description);
            if (!a.role.isEmpty()) m.put("role", a.role);
            m.put("declared", a.declared);
            m.put("whileRunning", a.whileRunning);
        }
        return m;
    }

    /** Ids whose value changed since last published (robot code assigned them). Called about once per second. */
    synchronized List<String> pollChanged() {
        List<String> out = null;
        for (Entry e : entries.values()) {
            String j = Json.write(currentValue(e));
            if (!j.equals(e.lastJson)) {
                if (out == null) out = new ArrayList<String>();
                out.add(e.id);
            }
        }
        return out;
    }

    // ------------------------------------------------------------------------------------------------ changes

    /** Sets a field from a JSON value. Throws IllegalArgumentException with a readable message. */
    public void set(String id, Object jsonValue) {
        Object newValue;
        synchronized (this) {
            Entry e = entries.get(id);
            if (e == null) throw new IllegalArgumentException("Unknown tunable '" + id + "'");
            if (e.readOnly) throw new IllegalArgumentException(e.id + " is read-only (" + e.readOnlyReason + ")");
            if (lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
            applyLocked(e, jsonValue);
            newValue = currentValue(e);
        }
        core.onTunableChanged(id, newValue);
    }

    private void applyLocked(Entry e, Object jsonValue) {
        Class<?> t = e.field.getType();
        Object v = convert(t, jsonValue, e.id);
        checkRange(e, v);
        try {
            if (e.finalArray) {
                Object target = e.field.get(null);
                if (target == null) throw new IllegalArgumentException(e.id + " is null and final; it cannot be set");
                copyInPlace(target, v, e.id);
            } else {
                e.field.set(null, v);
            }
        } catch (IllegalAccessException ex) {
            throw new IllegalArgumentException("Cannot write " + e.id + ": " + ex.getMessage());
        }
    }

    private static void copyInPlace(Object target, Object src, String id) {
        int n = Array.getLength(target);
        if (Array.getLength(src) != n) {
            throw new IllegalArgumentException(id + " is a final array of length " + n + "; the new value has length "
                    + Array.getLength(src) + " (remove 'final' to change its size)");
        }
        if (target.getClass().getComponentType().isArray()) {
            for (int i = 0; i < n; i++) {
                Object row = Array.get(target, i);
                Object srow = Array.get(src, i);
                if (row == null || Array.getLength(row) != Array.getLength(srow)) {
                    throw new IllegalArgumentException(id + "[" + i + "] has a different length; remove 'final' to"
                            + " change the table shape");
                }
            }
            for (int i = 0; i < n; i++) copyInPlace(Array.get(target, i), Array.get(src, i), id + "[" + i + "]");
        } else {
            System.arraycopy(src, 0, target, 0, n);
        }
    }

    /** Converts a parsed JSON value to an instance of t. Throws IllegalArgumentException with a readable message. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    static Object convert(Class<?> t, Object v, String id) {
        if (t == double.class || t == Double.class) return num(v, id).doubleValue();
        if (t == float.class || t == Float.class) return (float) num(v, id).doubleValue();
        if (t == int.class || t == Integer.class) return (int) integral(v, id, Integer.MIN_VALUE, Integer.MAX_VALUE);
        if (t == long.class || t == Long.class) return integral(v, id, Long.MIN_VALUE, Long.MAX_VALUE);
        if (t == short.class || t == Short.class) return (short) integral(v, id, Short.MIN_VALUE, Short.MAX_VALUE);
        if (t == byte.class || t == Byte.class) return (byte) integral(v, id, Byte.MIN_VALUE, Byte.MAX_VALUE);
        if (t == boolean.class || t == Boolean.class) {
            if (v instanceof Boolean) return v;
            if ("true".equals(v)) return Boolean.TRUE;
            if ("false".equals(v)) return Boolean.FALSE;
            throw new IllegalArgumentException(id + " needs true or false, not " + describe(v));
        }
        if (t == char.class || t == Character.class) {
            if (v instanceof String && ((String) v).length() == 1) return ((String) v).charAt(0);
            throw new IllegalArgumentException(id + " needs a single character, not " + describe(v));
        }
        if (t == String.class) {
            if (v instanceof String) return v;
            if (v == null) return null;
            if (v instanceof Number || v instanceof Boolean) return String.valueOf(v);
            throw new IllegalArgumentException(id + " needs a string, not " + describe(v));
        }
        if (t.isEnum()) {
            if (v instanceof String) {
                for (Object c : t.getEnumConstants()) {
                    if (((Enum) c).name().equals(v)) return c;
                }
            }
            StringBuilder names = new StringBuilder();
            Object[] cs = t.getEnumConstants();
            for (int i = 0; i < cs.length; i++) {
                if (i > 0) names.append(i == cs.length - 1 ? (cs.length > 2 ? ", or " : " or ") : ", ");
                names.append(((Enum) cs[i]).name());
            }
            throw new IllegalArgumentException(id + " needs one of " + names + ", not " + describe(v));
        }
        if (t.isArray()) {
            if (!(v instanceof List)) throw new IllegalArgumentException(id + " needs an array, not " + describe(v));
            List<Object> l = (List<Object>) v;
            Class<?> ct = t.getComponentType();
            Object out = Array.newInstance(ct, l.size());
            for (int i = 0; i < l.size(); i++) {
                Object el = l.get(i);
                if (el == null && ct.isPrimitive()) throw new IllegalArgumentException(id + "[" + i + "] is null");
                Array.set(out, i, convert(ct, el, id + "[" + i + "]"));
            }
            return out;
        }
        throw new IllegalArgumentException(id + " has an unsupported type");
    }

    private static Number num(Object v, String id) {
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) throw new IllegalArgumentException(id + " must be finite");
            return (Number) v;
        }
        throw new IllegalArgumentException(id + " needs a number, not " + describe(v));
    }

    private static long integral(Object v, String id, long min, long max) {
        Number n = num(v, id);
        long l;
        if (n instanceof Long || n instanceof Integer || n instanceof Short || n instanceof Byte) {
            l = n.longValue();
        } else {
            double d = n.doubleValue();
            if (d != Math.rint(d)) throw new IllegalArgumentException(id + " needs a whole number, not " + d);
            if (d < -9.2e18 || d > 9.2e18) throw new IllegalArgumentException(id + " is out of range");
            l = (long) d;
        }
        if (l < min || l > max) {
            throw new IllegalArgumentException(id + " must be between " + min + " and " + max + ", not " + l);
        }
        return l;
    }

    private static String describe(Object v) {
        if (v == null) return "null";
        if (v instanceof String) return "\"" + v + "\"";
        if (v instanceof List) return "an array";
        if (v instanceof Map) return "an object";
        return String.valueOf(v);
    }

    /** Saves current values (ids null = every modified field). Returns the ids saved. */
    public List<String> save(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        synchronized (this) {
            if (storageDir == null) throw new IOException("Kinetic has no storage folder yet");
            refuseLockedWhileRunning(ids);
            if (ids == null) {
                for (Entry e : entries.values()) {
                    if (e.readOnly || lockedWhileRunning(e)) continue;
                    Object cur = currentValue(e);
                    String j = Json.write(cur);
                    if (!j.equals(e.defaultJson)) {
                        saved.put(e.id, Json.parse(j));
                        changed.add(e.id);
                    } else if (saved.remove(e.id) != null) {
                        changed.add(e.id);
                    }
                }
            } else {
                for (String id : ids) {
                    Entry e = entries.get(id);
                    if (e == null) throw new IOException("Unknown tunable '" + id + "'");
                    if (e.readOnly) continue;
                    String j = Json.write(currentValue(e));
                    if (!j.equals(e.defaultJson)) saved.put(id, Json.parse(j));
                    else saved.remove(id);
                    changed.add(id);
                }
            }
            writeLocked();
        }
        for (String id : changed) core.onTunableChanged(id, get(id));
        return changed;
    }

    /** Refuses (before anything changes) a save or revert that names a field locked while an OpMode is RUNNING. */
    private void refuseLockedWhileRunning(Collection<String> ids) {
        if (ids == null) return;
        for (String id : ids) {
            Entry e = entries.get(id);
            if (e != null && lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
        }
    }

    /** Restores compiled defaults and forgets saved overrides (ids null = all). Returns the ids reverted. */
    public List<String> revert(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        synchronized (this) {
            refuseLockedWhileRunning(ids);
            Collection<String> targets = ids != null ? ids : new ArrayList<String>(entries.keySet());
            for (String id : targets) {
                Entry e = entries.get(id);
                if (e == null) {
                    if (ids != null && saved.remove(id) == null) throw new IOException("Unknown tunable '" + id + "'");
                    continue;
                }
                if (ids == null && lockedWhileRunning(e)) continue;
                boolean wasSaved = saved.remove(id) != null;
                String cur = Json.write(currentValue(e));
                if (!e.readOnly && !cur.equals(e.defaultJson)) {
                    applyLocked(e, Json.parse(e.defaultJson));
                    changed.add(id);
                } else if (wasSaved) {
                    changed.add(id);
                }
            }
            if (storageDir != null) writeLocked();
        }
        for (String id : changed) core.onTunableChanged(id, get(id));
        return changed;
    }

    // ------------------------------------------------------------------------------------------------ persistence

    private void loadLocked() {
        if (savedLoaded || storageDir == null) return;
        savedLoaded = true;
        File f = new File(storageDir, FILE_NAME);
        if (!f.exists()) return;
        try {
            String text = readFile(f);
            Map<String, Object> m = Json.parseObject(text);
            saved.putAll(m);
        } catch (Exception e) {
            core.logInternal("error", "Cannot read " + f + ": " + e.getMessage() + " (saved tuned values ignored)");
        }
    }

    private List<String> applySavedLocked() {
        List<String> applied = new ArrayList<String>();
        if (storageDir == null) return applied;
        for (Entry e : entries.values()) {
            if (e.savedApplied || !saved.containsKey(e.id)) continue;
            e.savedApplied = true;
            Object v = saved.get(e.id);
            if (e.readOnly) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + e.readOnlyReason);
                continue;
            }
            try {
                applyLocked(e, v);
                applied.add(e.id + " = " + Json.write(v));
            } catch (OutOfRangeException ex) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            } catch (Exception ex) {
                core.logInternal("error", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            }
        }
        return applied;
    }

    private void reportApplied(List<String> applied) {
        if (applied == null || applied.isEmpty()) return;
        core.logInternal("warn", "Applied " + applied.size() + " saved tuned "
                + (applied.size() == 1 ? "value that overrides" : "values that override") + " the code: "
                + KineticCore.joinList(applied));
    }

    private void writeLocked() throws IOException {
        if (storageDir == null) return;
        if (!storageDir.isDirectory() && !storageDir.mkdirs()) throw new IOException("Cannot create " + storageDir);
        File f = new File(storageDir, FILE_NAME);
        File tmp = new File(storageDir, FILE_NAME + ".tmp");
        StringBuilder sb = new StringBuilder("{\n");
        boolean first = true;
        for (Map.Entry<String, Object> e : saved.entrySet()) {
            if (!first) sb.append(",\n");
            first = false;
            sb.append("  ");
            Json.writeString(sb, e.getKey());
            sb.append(": ");
            Json.write(sb, e.getValue());
        }
        sb.append("\n}\n");
        OutputStream out = new FileOutputStream(tmp);
        try {
            out.write(sb.toString().getBytes(WsCodec.UTF8));
        } finally {
            out.close();
        }
        if (f.exists() && !f.delete()) throw new IOException("Cannot replace " + f);
        if (!tmp.renameTo(f)) throw new IOException("Cannot rename " + tmp + " to " + f);
    }

    static String readFile(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            return new String(Io.readAll(in), WsCodec.UTF8);
        } finally {
            in.close();
        }
    }
}
