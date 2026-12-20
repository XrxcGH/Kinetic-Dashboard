// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Reflective live apply and read-back for target-map entries (DRIVE-TUNING-SPEC §4.3, §3.14). Never throws: every
 * call returns a {@link Result} whose {@code error} is a readable sentence (or null). Lookups of classes, fields, and
 * methods are cached. Class names come from the team's own code (the target map), never hard-coded here. Internal:
 * not a team API. Java 8, no lambdas.
 *
 * <p>Path forms ({@code kind}):
 * <ul>
 * <li>{@code staticField}: {@code a.b.C.FIELD} (nested classes as {@code a.b.Outer.Inner.FIELD} or
 * {@code a.b.Outer$Inner.FIELD}).</li>
 * <li>{@code nestedField}: {@code a.b.C.PARAMS.field}: a static holder, then instance fields (any depth).</li>
 * <li>{@code configVar}: {@code a.b.C.config.frontLeftName}: walk to a ConfigVar-like object, then {@code set(Object)}
 * and {@code get()}; when {@code get()} throws after the set (the value failed the library's check), the previous value
 * is set back and the error says so.</li>
 * <li>{@code setter}: {@code follower.setXVelocity} (a root bound with {@link #bindRoot}, such as the team follower
 * {@link FollowerBridge} built) or {@code a.b.C.FIELD.setX}: a method on the object; read-back through the matching
 * getter ({@code getX}, {@code isX}, {@code x()}) or field when there is one.</li>
 * <li>{@code topic}: a Kinetic number topic name (for example {@code Auto/Controller/Translation/kP}).</li>
 * <li>{@code factory}: {@code <member path>=<pkg.Class>#<method>}: calls the static factory with the value's numbers
 * (for example {@code Controller.proportional(x)}) and stores the new object in the member (a field, or a ConfigVar's
 * {@code set}).</li>
 * </ul>
 * Values: numbers (converted to the member's type; whole-number types refuse fractions), booleans, strings, enum
 * constants by name, and lists of numbers (setter and factory arguments). Bounds ({@code validMin}, {@code validMax})
 * apply per numeric component (the last bound repeats; NaN or a missing array = open).
 */
public final class TargetAccess {
    /** The root name {@link DriveTests#rebuild} binds the team follower or drive to. */
    public static final String FOLLOWER_ROOT = "follower";

    /** Outcome of one apply or read. {@code applies} defaults by kind (topic and setter: immediate; else nextInit). */
    public static final class Result {
        public boolean ok;
        public Object before;
        public Object after;
        public Object readBack;
        public String applies;
        public String error;

        Result(String applies) {
            this.applies = applies;
        }

        Result fail(String msg) {
            ok = false;
            error = msg;
            return this;
        }
    }

    private static final Map<String, Object> ROOTS = new HashMap<String, Object>();
    private static final Map<String, Object> CACHE = new HashMap<String, Object>();
    private static final Object MISSING = new Object();

    private TargetAccess() {
    }

    /** Binds (or with null, unbinds) a named root object for {@code setter} paths. */
    public static void bindRoot(String name, Object obj) {
        synchronized (ROOTS) {
            if (obj == null) ROOTS.remove(name);
            else ROOTS.put(name, obj);
        }
    }

    /** Forgets cached lookups (after the team's classes were reloaded, for example by the simulator). */
    public static void clearCache() {
        synchronized (CACHE) {
            CACHE.clear();
        }
    }

    // ------------------------------------------------------------------------------------------------ API

    /** Sets {@code path} to {@code value} after validation, then reads it back. Never throws. */
    public static Result apply(String path, String kind, Object value, double[] validMin, double[] validMax) {
        Result r = new Result(defaultApplies(kind));
        try {
            if (path == null || path.length() == 0) return r.fail("The target has no path.");
            if (kind == null) return r.fail("The target has no kind.");
            String bad = checkBounds(path, value, validMin, validMax);
            if (bad != null) return r.fail(bad);
            if ("staticField".equals(kind) || "nestedField".equals(kind)) return applyField(r, path, value);
            if ("configVar".equals(kind)) return applyConfigVar(r, path, value);
            if ("setter".equals(kind)) return applySetter(r, path, value);
            if ("topic".equals(kind)) return applyTopic(r, path, value);
            if ("factory".equals(kind)) return applyFactory(r, path, value);
            return r.fail("Unknown target kind \"" + kind + "\".");
        } catch (Throwable e) {
            return r.fail("Could not set " + path + ": " + describe(e));
        }
    }

    /** Reads {@code path}. Never throws. */
    public static Result read(String path, String kind) {
        Result r = new Result(defaultApplies(kind));
        try {
            if (path == null || path.length() == 0) return r.fail("The target has no path.");
            Object v;
            if ("staticField".equals(kind) || "nestedField".equals(kind)) {
                Member m = member(path);
                v = m.field.get(m.owner);
            } else if ("configVar".equals(kind)) {
                Object cv = walk(path);
                v = invoke0(cv, "get");
            } else if ("setter".equals(kind)) {
                Getter g = getterFor(path);
                if (g == null) return r.fail("There is no getter for " + path + ", so it cannot be read back.");
                v = g.get();
            } else if ("topic".equals(kind)) {
                Topic t = topic(path, false);
                if (t == null) return r.fail("There is no topic named " + path + ".");
                v = t.value();
            } else if ("factory".equals(kind)) {
                String[] parts = splitFactory(path);
                Object holder = readMember(parts[0]);
                v = holder == null ? null : String.valueOf(holder);
            } else {
                return r.fail("Unknown target kind \"" + kind + "\".");
            }
            r.before = r.after = r.readBack = plain(v);
            r.ok = true;
            return r;
        } catch (Throwable e) {
            return r.fail("Could not read " + path + ": " + describe(e));
        }
    }

    // ------------------------------------------------------------------------------------------------ kinds

    private static Result applyField(Result r, String path, Object value) throws Exception {
        Member m = member(path);
        if (Modifier.isFinal(m.field.getModifiers())) {
            return r.fail(path + " is final, so it cannot change on the robot: edit the code and deploy.");
        }
        Object before = m.field.get(m.owner);
        Object v = convert(value, m.field.getType(), before, path);
        m.field.set(m.owner, v);
        Object back = m.field.get(m.owner);
        r.before = plain(before);
        r.after = plain(v);
        r.readBack = plain(back);
        r.ok = true;
        return r;
    }

    private static Result applyConfigVar(Result r, String path, Object value) throws Exception {
        Object cv = walk(path);
        if (cv == null) return r.fail(path + " is null.");
        Object before = null;
        boolean haveBefore = true;
        try {
            before = invoke0(cv, "get");
        } catch (Throwable e) {
            haveBefore = false;
        }
        Method set = method(cv.getClass(), "set", 1);
        if (set == null) return r.fail(path + " has no set(value) method.");
        Object v = convert(value, set.getParameterTypes()[0], before, path);
        set.invoke(cv, v);
        Object back;
        try {
            back = invoke0(cv, "get");
        } catch (Throwable e) {
            String why = describe(e);
            if (!haveBefore) {
                return r.fail(path + " refused " + plain(v) + " (" + why + "), and its previous value could not be "
                        + "read, so it was not set back: check it in the code before the next run.");
            }
            try {
                set.invoke(cv, before);
            } catch (Throwable ignored) {
                return r.fail(path + " refused " + plain(v) + " (" + why + "), and the previous value could not be "
                        + "set back.");
            }
            r.before = plain(before);
            r.after = plain(before);
            r.readBack = plain(before);
            return r.fail(path + " refused " + plain(v) + " (" + why + "); the previous value was set back.");
        }
        r.before = plain(before);
        r.after = plain(v);
        r.readBack = plain(back);
        r.ok = true;
        return r;
    }

    private static Result applySetter(Result r, String path, Object value) throws Exception {
        int dot = path.lastIndexOf('.');
        if (dot <= 0) return r.fail("A setter path needs an object and a method, like follower.setXVelocity.");
        String name = path.substring(dot + 1);
        Object target = objectAt(path.substring(0, dot));
        if (target == null) return r.fail(path.substring(0, dot) + " is null or not bound.");
        Object[] in = args(value);
        Method m = method(target.getClass(), name, in.length);
        if (m == null) return r.fail(target.getClass().getSimpleName() + " has no method " + name + " with " + in.length
                + (in.length == 1 ? " argument." : " arguments."));
        Getter g = getterFor(path);
        Object before = g == null ? null : g.get();
        Class<?>[] types = m.getParameterTypes();
        Object[] call = new Object[types.length];
        for (int i = 0; i < types.length; i++) call[i] = convert(in[i], types[i], null, path);
        m.invoke(target, call);
        r.before = plain(before);
        r.after = plain(value);
        r.readBack = g == null ? null : plain(g.get());
        r.ok = true;
        return r;
    }

    private static Result applyTopic(Result r, String path, Object value) {
        if (!(value instanceof Number)) return r.fail(path + " takes a number.");
        double v = ((Number) value).doubleValue();
        Topic t = topic(path, true);
        if (t == null) return r.fail("The topic " + path + " is not available on this robot.");
        if (!t.writable() || !Topic.DOUBLE.equals(t.type())) return r.fail(path + " is not a number the app can set.");
        TopicStore store = KineticCore.get().topics();
        Object before = t.value();
        store.setValue(t, Double.valueOf(v), KineticCore.now());
        r.before = plain(before);
        r.after = v;
        r.readBack = plain(t.value());
        r.ok = true;
        return r;
    }

    private static Result applyFactory(Result r, String path, Object value) throws Exception {
        String[] parts = splitFactory(path);
        if (parts == null) return r.fail("A factory path is <member>=<pkg.Class>#<method>.");
        String memberPath = parts[0];
        int hash = parts[1].lastIndexOf('#');
        Class<?> cls = classNamed(parts[1].substring(0, hash));
        if (cls == null) return r.fail("The class " + parts[1].substring(0, hash) + " was not found on the robot.");
        String name = parts[1].substring(hash + 1);
        Object[] in = args(value);
        Method f = method(cls, name, in.length);
        if (f == null || !Modifier.isStatic(f.getModifiers())) {
            return r.fail(cls.getSimpleName() + " has no static " + name + " with " + in.length + " arguments.");
        }
        Class<?>[] types = f.getParameterTypes();
        Object[] call = new Object[types.length];
        for (int i = 0; i < types.length; i++) call[i] = convert(in[i], types[i], null, path);
        Object made = f.invoke(null, call);
        if (made == null) return r.fail(cls.getSimpleName() + "." + name + " returned null.");
        Object before = readMember(memberPath);
        Object last = lastObject(memberPath);
        if (last != null && method(last.getClass(), "set", 1) != null && method(last.getClass(), "get", 0) != null) {
            Result inner = applyConfigVar(new Result(r.applies), memberPath, made);
            r.before = inner.before;
            r.after = String.valueOf(made);
            r.readBack = inner.readBack == null ? null : String.valueOf(readMember(memberPath));
            r.ok = inner.ok;
            r.error = inner.error;
            return r;
        }
        Member m = member(memberPath);
        if (Modifier.isFinal(m.field.getModifiers())) return r.fail(memberPath + " is final: edit the code and deploy.");
        if (!m.field.getType().isInstance(made)) {
            return r.fail(name + " builds a " + made.getClass().getSimpleName() + ", which " + memberPath + " cannot hold.");
        }
        m.field.set(m.owner, made);
        Object back = m.field.get(m.owner);
        r.before = before == null ? null : String.valueOf(before);
        r.after = String.valueOf(made);
        r.readBack = back == made ? String.valueOf(back) : null;
        r.ok = back == made;
        if (!r.ok) r.error = memberPath + " did not keep the new value.";
        return r;
    }

    // ------------------------------------------------------------------------------------------------ paths

    /** A field and the object that owns it (null for a static field). */
    private static final class Member {
        final Field field;
        final Object owner;

        Member(Field field, Object owner) {
            this.field = field;
            this.owner = owner;
        }
    }

    /** A read-back getter bound to its object. */
    private static final class Getter {
        final Object target;
        final Method method;
        final Field field;

        Getter(Object target, Method method, Field field) {
            this.target = target;
            this.method = method;
            this.field = field;
        }

        Object get() throws Exception {
            return method != null ? method.invoke(target) : field.get(target);
        }
    }

    /** The class prefix of {@code segs} and how many segments it used. */
    private static Object[] resolveClass(String[] segs) {
        for (int i = segs.length - 1; i >= 1; i--) {
            for (int nested = 0; nested < i; nested++) {
                StringBuilder sb = new StringBuilder();
                for (int k = 0; k < i; k++) {
                    if (k > 0) sb.append(k >= i - nested ? '$' : '.');
                    sb.append(segs[k]);
                }
                Class<?> c = classNamed(sb.toString());
                if (c != null) return new Object[]{c, i};
            }
        }
        return null;
    }

    /** The object at a dotted path: a bound root, or a class's static field followed by instance fields. */
    private static Object objectAt(String path) throws Exception {
        String[] segs = path.split("\\.");
        Object root;
        synchronized (ROOTS) {
            root = ROOTS.get(segs[0]);
        }
        Object obj;
        Class<?> cls;
        int i;
        if (root != null) {
            obj = root;
            cls = root.getClass();
            i = 1;
        } else {
            Object[] rc = resolveClass(segs);
            if (rc == null) throw new IllegalArgumentException("no class was found for " + path);
            cls = (Class<?>) rc[0];
            obj = null;
            i = (Integer) rc[1];
            if (i == segs.length) throw new IllegalArgumentException(path + " is a class, not a value");
        }
        for (; i < segs.length; i++) {
            Field f = field(cls, segs[i], obj == null);
            if (f == null) throw new IllegalArgumentException(cls.getSimpleName() + " has no field " + segs[i]);
            obj = f.get(obj);
            if (obj == null) return null;
            cls = obj.getClass();
        }
        return obj;
    }

    /** The field named by the last segment and its owner (null for a static field of a class named by the rest). */
    private static Member member(String path) throws Exception {
        int dot = path.lastIndexOf('.');
        if (dot <= 0) throw new IllegalArgumentException("the path names no class");
        String name = path.substring(dot + 1);
        String head = path.substring(0, dot);
        Class<?> cls = classForAll(head.split("\\."));
        if (cls != null) {
            Field f = field(cls, name, true);
            if (f == null) throw new IllegalArgumentException(cls.getSimpleName() + " has no static field " + name);
            return new Member(f, null);
        }
        Object owner = objectAt(head);
        if (owner == null) throw new IllegalArgumentException(head + " is null");
        Field f = field(owner.getClass(), name, false);
        if (f == null) throw new IllegalArgumentException(owner.getClass().getSimpleName() + " has no field " + name);
        return new Member(f, owner);
    }

    /** The class named by every segment (trailing segments may be nested classes), or null. */
    private static Class<?> classForAll(String[] segs) {
        for (int nested = 0; nested < segs.length; nested++) {
            StringBuilder sb = new StringBuilder();
            for (int k = 0; k < segs.length; k++) {
                if (k > 0) sb.append(k >= segs.length - nested ? '$' : '.');
                sb.append(segs[k]);
            }
            Class<?> c = classNamed(sb.toString());
            if (c != null) return c;
        }
        return null;
    }

    /** The object a {@code configVar} path names. */
    private static Object walk(String path) throws Exception {
        return objectAt(path);
    }

    private static Object lastObject(String path) {
        try {
            return objectAt(path);
        } catch (Throwable e) {
            return null;
        }
    }

    private static Object readMember(String path) throws Exception {
        Object o = lastObject(path);
        if (o != null && method(o.getClass(), "get", 0) != null && method(o.getClass(), "set", 1) != null) {
            return invoke0(o, "get");
        }
        Member m = member(path);
        return m.field.get(m.owner);
    }

    private static Getter getterFor(String setterPath) {
        try {
            int dot = setterPath.lastIndexOf('.');
            String name = setterPath.substring(dot + 1);
            Object target = objectAt(setterPath.substring(0, dot));
            if (target == null) return null;
            String base = name.startsWith("set") && name.length() > 3 ? name.substring(3) : name;
            String lower = Character.toLowerCase(base.charAt(0)) + base.substring(1);
            String[] names = {"get" + base, "is" + base, lower};
            for (String g : names) {
                Method m = method(target.getClass(), g, 0);
                if (m != null && m.getReturnType() != void.class) return new Getter(target, m, null);
            }
            Field f = field(target.getClass(), lower, false);
            return f == null ? null : new Getter(target, null, f);
        } catch (Throwable e) {
            return null;
        }
    }

    private static String[] splitFactory(String path) {
        int eq = path.indexOf('=');
        if (eq <= 0 || path.indexOf('#', eq) < 0) return null;
        return new String[]{path.substring(0, eq).trim(), path.substring(eq + 1).trim()};
    }

    private static Topic topic(String name, boolean define) {
        try {
            KineticCore core = KineticCore.get();
            if (core.off()) return null;
            TopicStore store = core.topics();
            Topic t = store.get(name);
            if (t == null && define) {
                com.kinetic.Kinetic.number(name, 0);
                t = store.get(name);
            }
            return t;
        } catch (Throwable e) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ cached lookups

    static Class<?> classNamed(String name) {
        String key = "c:" + name;
        synchronized (CACHE) {
            Object c = CACHE.get(key);
            if (c != null) return c == MISSING ? null : (Class<?>) c;
        }
        Class<?> found = null;
        ClassLoader[] loaders = {Thread.currentThread().getContextClassLoader(), TargetAccess.class.getClassLoader()};
        for (ClassLoader l : loaders) {
            if (l == null || found != null) continue;
            try {
                found = Class.forName(name, true, l);
            } catch (Throwable ignored) {
                // try the next loader
            }
        }
        synchronized (CACHE) {
            CACHE.put(key, found == null ? MISSING : found);
        }
        return found;
    }

    private static Field field(Class<?> cls, String name, boolean wantStatic) {
        String key = "f:" + cls.getName() + "#" + name + (wantStatic ? "/s" : "/i");
        synchronized (CACHE) {
            Object c = CACHE.get(key);
            if (c != null) return c == MISSING ? null : (Field) c;
        }
        Field found = null;
        for (Class<?> k = cls; k != null && found == null; k = k.getSuperclass()) {
            try {
                Field f = k.getDeclaredField(name);
                if (Modifier.isStatic(f.getModifiers()) == wantStatic || !wantStatic) {
                    f.setAccessible(true);
                    found = f;
                }
            } catch (Throwable ignored) {
                // not declared here
            }
        }
        synchronized (CACHE) {
            CACHE.put(key, found == null ? MISSING : found);
        }
        return found;
    }

    private static Method method(Class<?> cls, String name, int argc) {
        String key = "m:" + cls.getName() + "#" + name + "/" + argc;
        synchronized (CACHE) {
            Object c = CACHE.get(key);
            if (c != null) return c == MISSING ? null : (Method) c;
        }
        Method found = null;
        for (Method m : cls.getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == argc) {
                found = m;
                break;
            }
        }
        for (Class<?> k = cls; k != null && found == null; k = k.getSuperclass()) {
            for (Method m : k.getDeclaredMethods()) {
                if (m.getName().equals(name) && m.getParameterTypes().length == argc) {
                    found = m;
                    break;
                }
            }
        }
        if (found != null) {
            try {
                found.setAccessible(true);
            } catch (Throwable ignored) {
                // public methods work without it
            }
        }
        synchronized (CACHE) {
            CACHE.put(key, found == null ? MISSING : found);
        }
        return found;
    }

    private static Object invoke0(Object target, String name) throws Exception {
        Method m = method(target.getClass(), name, 0);
        if (m == null) throw new IllegalArgumentException(target.getClass().getSimpleName() + " has no " + name + "()");
        return m.invoke(target);
    }

    // ------------------------------------------------------------------------------------------------ values

    private static String defaultApplies(String kind) {
        return "topic".equals(kind) || "setter".equals(kind) ? "immediate" : "nextInit";
    }

    private static Object[] args(Object value) {
        if (value instanceof List) return ((List<?>) value).toArray();
        if (value instanceof Object[]) return (Object[]) value;
        if (value instanceof double[]) {
            double[] d = (double[]) value;
            Object[] o = new Object[d.length];
            for (int i = 0; i < d.length; i++) o[i] = d[i];
            return o;
        }
        return new Object[]{value};
    }

    /** Null when every numeric component is finite and inside its bounds; else a readable sentence. */
    static String checkBounds(String path, Object value, double[] min, double[] max) {
        Object[] parts = args(value);
        for (int i = 0; i < parts.length; i++) {
            Object p = parts[i];
            if (!(p instanceof Number)) continue;
            double v = ((Number) p).doubleValue();
            if (Double.isNaN(v) || Double.isInfinite(v)) return path + " must be a finite number.";
            double lo = bound(min, i), hi = bound(max, i);
            if ((!Double.isNaN(lo) && v < lo) || (!Double.isNaN(hi) && v > hi)) {
                return path + " must be between " + text(lo) + " and " + text(hi) + ", not " + text(v) + ".";
            }
        }
        return null;
    }

    private static double bound(double[] b, int i) {
        if (b == null || b.length == 0) return Double.NaN;
        return b[Math.min(i, b.length - 1)];
    }

    private static String text(double v) {
        if (Double.isNaN(v)) return "any";
        if (v == Math.rint(v) && Math.abs(v) < 1e15) return String.valueOf((long) v);
        return String.valueOf(v);
    }

    /** Converts a JSON value to {@code type}; {@code current} gives the enum class when the type is Object. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    static Object convert(Object value, Class<?> type, Object current, String path) {
        Class<?> t = type;
        if ((t == Object.class || t == Number.class) && current != null) {
            if (current instanceof Enum) t = ((Enum<?>) current).getDeclaringClass();
            else if (current instanceof Number || current instanceof Boolean || current instanceof String) t = current.getClass();
        }
        if (t.isEnum()) {
            if (!(value instanceof String)) throw new IllegalArgumentException(path + " takes one of the names of "
                    + t.getSimpleName());
            try {
                return Enum.valueOf((Class<? extends Enum>) t, (String) value);
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("\"" + value + "\" is not one of " + t.getSimpleName() + "'s names");
            }
        }
        if (t == String.class) {
            if (!(value instanceof String)) throw new IllegalArgumentException(path + " takes text");
            return value;
        }
        if (t == boolean.class || t == Boolean.class) {
            if (!(value instanceof Boolean)) throw new IllegalArgumentException(path + " takes true or false");
            return value;
        }
        if (t == double.class || t == Double.class || t == float.class || t == Float.class || t == int.class
                || t == Integer.class || t == long.class || t == Long.class || t == short.class || t == Short.class
                || t == byte.class || t == Byte.class) {
            if (!(value instanceof Number)) throw new IllegalArgumentException(path + " takes a number");
            double d = ((Number) value).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) throw new IllegalArgumentException(path + " takes a finite number");
            if (t == double.class || t == Double.class) return d;
            if (t == float.class || t == Float.class) return (float) d;
            if (d != Math.rint(d)) throw new IllegalArgumentException(path + " takes a whole number");
            double lo, hi;
            if (t == int.class || t == Integer.class) {
                lo = Integer.MIN_VALUE;
                hi = Integer.MAX_VALUE;
            } else if (t == long.class || t == Long.class) {
                lo = -9.007199254740992E15; // the whole numbers a double holds exactly
                hi = 9.007199254740992E15;
            } else if (t == short.class || t == Short.class) {
                lo = Short.MIN_VALUE;
                hi = Short.MAX_VALUE;
            } else {
                lo = Byte.MIN_VALUE;
                hi = Byte.MAX_VALUE;
            }
            if (d < lo || d > hi) {
                throw new IllegalArgumentException(path + " takes a whole number from " + text(lo) + " to " + text(hi));
            }
            if (t == int.class || t == Integer.class) return (int) d;
            if (t == long.class || t == Long.class) return (long) d;
            if (t == short.class || t == Short.class) return (short) d;
            return (byte) d;
        }
        if (value == null || t.isInstance(value)) return value;
        throw new IllegalArgumentException(path + " holds a " + t.getSimpleName() + ", which this value is not");
    }

    /** A JSON-friendly copy: numbers, booleans, strings, enum names, lists; other objects as their text. */
    static Object plain(Object v) {
        if (v == null || v instanceof Number || v instanceof Boolean || v instanceof String) return v;
        if (v instanceof Enum) return ((Enum<?>) v).name();
        if (v instanceof double[]) return ((double[]) v).clone();
        if (v instanceof List) {
            List<Object> out = new ArrayList<Object>();
            for (Object o : (List<?>) v) out.add(plain(o));
            return out;
        }
        return String.valueOf(v);
    }

    private static String describe(Throwable e) {
        Throwable c = e;
        while (c.getCause() != null && c.getCause() != c) c = c.getCause();
        String m = c.getMessage();
        return m == null || m.length() == 0 ? c.getClass().getSimpleName() : m;
    }
}
