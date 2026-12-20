// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;

import java.lang.reflect.AccessibleObject;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Cached, never-throwing reflection for the adapters (package-private).
 *
 * <p>Lookups ({@link #method}, {@link #field}, {@link #enumMethod}) run once per vendor class: every adapter keeps the
 * members it found in a per-class "access" object in a {@code ConcurrentHashMap<Class<?>, ...>}, so a loop pays one map
 * lookup per object plus the calls themselves. Members are matched by name, parameter count, and (where it matters)
 * parameter type, never by package, so the real FTC SDK, Pedro Pathing, and Road Runner classes and the test fakes with
 * the same simple names are read the same way.
 *
 * <p>Calls ({@link #invoke}, {@link #getDouble}, ...) catch every {@link Throwable}, log the first failure per key
 * (then at most one "(repeated N times)" line per 10 seconds), and return a neutral value (null, NaN, or the given
 * default). Nothing here ever throws into robot code.
 */
final class Reflect {
    private Reflect() {
    }

    /** Shared empty argument array for no-argument calls (never modified by {@code Method.invoke}). */
    static final Object[] NO_ARGS = new Object[0];

    private static final long REPEAT_NS = 10_000_000_000L;

    /** Failure bookkeeping per key: count since the last report and when that report was written. */
    private static final class Fail {
        int count;
        long lastReportNs;
    }

    private static final ConcurrentHashMap<String, Fail> FAILS = new ConcurrentHashMap<String, Fail>();
    private static final ConcurrentHashMap<String, Boolean> NOTES = new ConcurrentHashMap<String, Boolean>();

    // ------------------------------------------------------------------------------------------------ competition mode

    /** True when competition mode is on (every adapter returns at once): one volatile read; false on any failure. */
    static boolean off() {
        try {
            return KineticCore.get().off();
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ logging

    /** Writes a warning to the Kinetic log (the dashboard Logs page and the robot log). Never throws. */
    static void warn(String msg) {
        try {
            KineticCore.get().logInternal("warn", msg);
        } catch (Throwable ignored) {
        }
    }

    /** Logs {@code msg} the first time {@code key} is seen, and never again in this process. */
    static void note(String key, String msg) {
        if (NOTES.putIfAbsent(key, Boolean.TRUE) == null) warn(msg);
    }

    /**
     * Records a failure for {@code key}: the first is logged with its cause, later ones are counted and summarized at
     * most once per 10 seconds. Only the failure path allocates.
     */
    static void fail(String key, Throwable t) {
        try {
            Throwable c = t instanceof InvocationTargetException && t.getCause() != null ? t.getCause() : t;
            Fail f = FAILS.get(key);
            if (f == null) {
                Fail nf = new Fail();
                f = FAILS.putIfAbsent(key, nf);
                if (f == null) {
                    nf.lastReportNs = System.nanoTime();
                    warn(key + " failed: " + c);
                    return;
                }
            }
            synchronized (f) {
                f.count++;
                long now = System.nanoTime();
                if (now - f.lastReportNs >= REPEAT_NS) {
                    warn(key + " failed again (repeated " + f.count + " times): " + c);
                    f.count = 0;
                    f.lastReportNs = now;
                }
            }
        } catch (Throwable ignored) {
        }
    }

    /** Forgets every logged note and failure (tests only). */
    static void resetLogForTests() {
        FAILS.clear();
        NOTES.clear();
    }

    // ------------------------------------------------------------------------------------------------ lookups (once per class)

    private static void open(AccessibleObject o) {
        try {
            o.setAccessible(true); // a public method declared on a non-public class needs this to be invoked
        } catch (Throwable ignored) {
        }
    }

    /** The first public method (own or inherited) named {@code name} with {@code arity} parameters, or null. */
    static Method method(Class<?> c, String name, int arity) {
        if (c == null) return null;
        try {
            for (Method m : c.getMethods()) {
                if (m.getName().equals(name) && m.getParameterTypes().length == arity && m.getReturnType() != void.class) {
                    open(m);
                    return m;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** {@link #method(Class, String, int)} for the first of several names that exists. */
    static Method method(Class<?> c, int arity, String... names) {
        for (String n : names) {
            Method m = method(c, n, arity);
            if (m != null) return m;
        }
        return null;
    }

    /** A public method named {@code name} whose {@code arity} parameters are all {@code double}, or null. */
    static Method doubleArgMethod(Class<?> c, String name, int arity) {
        if (c == null) return null;
        try {
            for (Method m : c.getMethods()) {
                if (!m.getName().equals(name) || m.getReturnType() == void.class) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length != arity) continue;
                boolean ok = true;
                for (Class<?> pt : p) ok &= pt == double.class;
                if (ok) {
                    open(m);
                    return m;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** A method bound to its argument list, ready to invoke without allocating. */
    static final class Call {
        final Method method;
        final Object[] args;

        Call(Method method, Object[] args) {
            this.method = method;
            this.args = args;
        }
    }

    /**
     * A public one-parameter method named {@code name} whose parameter type is an enum with a constant named
     * {@code constant} (for example {@code getPosX(DistanceUnit)} with {@code INCH}), bound to that constant. When several
     * overloads qualify, the one whose parameter type's simple name is {@code preferType} wins (Pinpoint has both
     * {@code getHeading(AngleUnit)} and {@code getHeading(UnnormalizedAngleUnit)}). The SDK class is never named, so test
     * fakes work. Null when none qualifies.
     */
    static Call enumMethod(Class<?> c, String name, String constant, String preferType) {
        if (c == null) return null;
        Call any = null;
        try {
            for (Method m : c.getMethods()) {
                if (!m.getName().equals(name) || m.getReturnType() == void.class) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length != 1) continue;
                Object e = enumConstant(p[0], constant);
                if (e == null) continue;
                open(m);
                Call call = new Call(m, new Object[]{e});
                if (preferType == null || preferType.equals(p[0].getSimpleName())) return call;
                if (any == null) any = call;
            }
        } catch (Throwable ignored) {
        }
        return any;
    }

    /** The constant of enum type {@code type} named {@code name}, or null (also null when {@code type} is no enum). */
    static Object enumConstant(Class<?> type, String name) {
        try {
            if (type == null || !type.isEnum()) return null;
            Object[] all = type.getEnumConstants();
            if (all == null) return null;
            for (Object o : all) {
                if (((Enum<?>) o).name().equals(name)) return o;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /**
     * The field named {@code name} on {@code c} or a superclass: public first, otherwise declared (private included,
     * made accessible). Null when absent or not accessible.
     */
    static Field field(Class<?> c, String name) {
        if (c == null) return null;
        try {
            Field f = c.getField(name);
            open(f);
            return f;
        } catch (Throwable ignored) {
        }
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            try {
                Field f = k.getDeclaredField(name);
                f.setAccessible(true);
                return f;
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    /**
     * The no-argument constructor of {@code c}, made accessible, or null. Used to create the {@code SparkFunOTOS.Pose2D}
     * buffers {@code getPosVelAcc} fills.
     */
    static Object newInstance(Class<?> c) {
        try {
            Constructor<?> k = c.getDeclaredConstructor();
            k.setAccessible(true);
            return k.newInstance();
        } catch (Throwable t) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ calls (per loop)

    /** {@code m.invoke(target, args)}; null when {@code m} is null or the call fails (failure logged under key). */
    static Object invoke(Object target, Method m, Object[] args, String key) {
        if (m == null || target == null) return null;
        try {
            return m.invoke(target, args);
        } catch (Throwable t) {
            fail(key, t);
            return null;
        }
    }

    /** A no-argument call returning its numeric result as a double; NaN when absent, non-numeric, or failing. */
    static double invokeDouble(Object target, Method m, String key) {
        return num(invoke(target, m, NO_ARGS, key));
    }

    /** A bound enum-argument call returning its numeric result as a double; NaN when absent or failing. */
    static double invokeDouble(Object target, Call c, String key) {
        if (c == null) return Double.NaN;
        return num(invoke(target, c.method, c.args, key));
    }

    /** A no-argument boolean call; {@code def} when absent, non-boolean, or failing. */
    static boolean invokeBool(Object target, Method m, String key, boolean def) {
        Object o = invoke(target, m, NO_ARGS, key);
        return o instanceof Boolean ? (Boolean) o : def;
    }

    /** {@code f.get(target)}; null when absent or failing. */
    static Object get(Object target, Field f, String key) {
        if (f == null || target == null) return null;
        try {
            return f.get(target);
        } catch (Throwable t) {
            fail(key, t);
            return null;
        }
    }

    /** A primitive numeric field read without boxing ({@code Field.getDouble} widens); NaN when absent or failing. */
    static double getDouble(Object target, Field f, String key) {
        if (f == null || target == null) return Double.NaN;
        try {
            if (f.getType().isPrimitive()) return f.getDouble(target);
            return num(f.get(target));
        } catch (Throwable t) {
            fail(key, t);
            return Double.NaN;
        }
    }

    /** {@code o} as a double when it is a {@link Number}, else NaN. */
    static double num(Object o) {
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }

    /** The enum constant's name, a CharSequence's text, or null. */
    static String enumName(Object o) {
        if (o instanceof Enum) return ((Enum<?>) o).name();
        if (o instanceof CharSequence) return o.toString();
        return null;
    }

    /**
     * Inches per one unit of a distance-unit enum constant named like the FTC SDK's {@code DistanceUnit}
     * ({@code INCH}, {@code METER}, {@code CM}, {@code MM}) or common spellings; NaN when unknown.
     */
    static double inchesPer(String unitName) {
        if (unitName == null) return Double.NaN;
        String u = unitName.toUpperCase(Locale.ROOT);
        if (u.equals("INCH") || u.equals("INCHES") || u.equals("IN")) return 1.0;
        if (u.equals("METER") || u.equals("METERS") || u.equals("M")) return Kinetic.Units.IN_PER_M;
        if (u.equals("CM") || u.equals("CENTIMETER") || u.equals("CENTIMETERS")) return Kinetic.Units.IN_PER_CM;
        if (u.equals("MM") || u.equals("MILLIMETER") || u.equals("MILLIMETERS")) return Kinetic.Units.IN_PER_MM;
        if (u.equals("FOOT") || u.equals("FEET") || u.equals("FT")) return Kinetic.Units.IN_PER_FT;
        return Double.NaN;
    }

    /** Radians per one unit of an angle-unit enum constant ({@code RADIANS}, {@code DEGREES}); NaN when unknown. */
    static double radiansPer(String unitName) {
        if (unitName == null) return Double.NaN;
        String u = unitName.toUpperCase(Locale.ROOT);
        if (u.startsWith("RAD")) return 1.0;
        if (u.startsWith("DEG")) return Math.PI / 180.0;
        return Double.NaN;
    }

    /** The class's full name for log lines ("null" for null). */
    static String nameOf(Object o) {
        return o == null ? "null" : o.getClass().getName();
    }

    // ------------------------------------------------------------------------------------------------ class probes

    /**
     * Finds a class by name without initializing it, or returns null (the test seam behind {@link #findClass}: tests map
     * real vendor class names to synthetic fakes).
     */
    interface ClassProbe {
        Class<?> find(String name);
    }

    /** The default probe: {@code Class.forName(name, false, loader)}; null on any failure, LinkageError included. */
    private static final ClassProbe DEFAULT_PROBE = new ClassProbe() {
        @Override
        public Class<?> find(String name) {
            try {
                return Class.forName(name, false, Reflect.class.getClassLoader());
            } catch (Throwable t) {
                return null;
            }
        }
    };

    /** Marks a cached probe whose class was not found. */
    private static final class Absent {
        private Absent() {
        }
    }

    private static final Class<?> ABSENT = Absent.class;
    /** Probe results per class name ({@link #ABSENT} when not found). */
    private static final ConcurrentHashMap<String, Class<?>> CLASSES = new ConcurrentHashMap<String, Class<?>>();
    private static volatile ClassProbe probe = DEFAULT_PROBE;

    /** Replaces the class probe (tests); null restores the default. Either way the cache is cleared. */
    static void setClassProbe(ClassProbe p) {
        probe = p != null ? p : DEFAULT_PROBE;
        CLASSES.clear();
    }

    /**
     * The class named {@code name}, or null when it is not in the app. Never initializes the class (no static
     * initializer runs) and never throws. Cached per name, so a repeated probe costs one map lookup.
     */
    static Class<?> findClass(String name) {
        if (name == null) return null;
        Class<?> c = CLASSES.get(name);
        if (c == null) {
            Class<?> found = null;
            try {
                found = probe.find(name);
            } catch (Throwable ignored) {
            }
            c = found != null ? found : ABSENT;
            CLASSES.put(name, c);
        }
        return c == ABSENT ? null : c;
    }

    /** True when the class named {@code name} is in the app (see {@link #findClass}). */
    static boolean classPresent(String name) {
        return findClass(name) != null;
    }
}
