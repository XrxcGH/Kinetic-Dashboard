// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

/** Finds and reads members of the team's follower or drive by name. Package-private. */
final class FollowerReflection {
    private FollowerReflection() {
    }

    /** Reads x, y, and heading from a library pose (x()/getX() or public fields; Road Runner's position and heading). */
    static boolean readPose(Object pose, double[] out) {
        if (pose == null) return false;
        try {
            double x = number(pose, "x"), y = number(pose, "y"), h = number(pose, "heading");
            if (Double.isNaN(x) || Double.isNaN(y)) {
                Object pos = member(pose, "position");
                if (pos != null) {
                    x = number(pos, "x");
                    y = number(pos, "y");
                }
            }
            if (Double.isNaN(h)) {
                Object rot = member(pose, "heading");
                if (rot != null) {
                    Method m = instance(rot.getClass(), "toDouble", 0);
                    if (m == null) m = instance(rot.getClass(), "log", 0);
                    Object v = m == null ? null : m.invoke(rot);
                    if (v instanceof Number) h = ((Number) v).doubleValue();
                }
            }
            out[0] = x;
            out[1] = y;
            out[2] = h;
            return DriveTests.finite(x) && DriveTests.finite(y) && DriveTests.finite(h);
        } catch (Throwable e) {
            return false;
        }
    }

    /** A number member: {@code name()}, {@code getName()}, or a public field; NaN when none is a number. */
    private static double number(Object o, String name) throws Exception {
        Object v = member(o, name);
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    private static Object member(Object o, String name) throws Exception {
        Class<?> c = o.getClass();
        Method m = instance(c, name, 0);
        if (m == null) m = instance(c, "get" + Character.toUpperCase(name.charAt(0)) + name.substring(1), 0);
        if (m != null) return m.invoke(o);
        Field f = publicField(c, name);
        return f == null || Modifier.isStatic(f.getModifiers()) ? null : f.get(o);
    }

    /** A public instance method with {@code args} parameters, or null. */
    static Method instance(Class<?> c, String name, int args) {
        for (Method m : c.getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == args && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    /** A public instance method taking {@code count} doubles, or null. */
    static Method numbers(Class<?> c, String name, int count) {
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name) || Modifier.isStatic(m.getModifiers())) continue;
            Class<?>[] p = m.getParameterTypes();
            if (p.length != count) continue;
            boolean ok = true;
            for (Class<?> t : p) if (t != double.class) ok = false;
            if (ok) return m;
        }
        return null;
    }

    /** A public instance method taking one object (not a number, array, or flag), or null. */
    static Method objectArg(Class<?> c, String name) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && p.length == 1 && !p[0].isPrimitive() && !p[0].isArray()
                    && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    static Method staticMethod(Class<?> c, String name, int args) {
        for (Method m : c.getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == args && Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    static Method staticNumbers(Class<?> c, String name, int count) {
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name) || !Modifier.isStatic(m.getModifiers())) continue;
            Class<?>[] p = m.getParameterTypes();
            if (p.length == count && (count == 0 || p[0] == double.class)) return m;
        }
        return null;
    }

    /** A public static method taking two poses. */
    static Method staticPair(Class<?> c, String name, Class<?> poseCls) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && Modifier.isStatic(m.getModifiers()) && p.length == 2
                    && p[0].isAssignableFrom(poseCls) && p[1].isAssignableFrom(poseCls)) {
                return m;
            }
        }
        return null;
    }

    /** A public static method taking one array of poses (varargs). */
    static Method staticArray(Class<?> c, String name, Class<?> poseCls) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && Modifier.isStatic(m.getModifiers()) && p.length == 1 && p[0].isArray()
                    && p[0].getComponentType().isAssignableFrom(poseCls)) {
                return m;
            }
        }
        return null;
    }

    static Field staticField(Class<?> c, String name) {
        Field f = publicField(c, name);
        return f != null && Modifier.isStatic(f.getModifiers()) ? f : null;
    }

    /** {@code until(double, <interpolator>)} on the piecewise interpolator's class. */
    static Method untilMethod(Class<?> c, Class<?> interpolator) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals("until") && p.length == 2 && p[0] == double.class && p[1].isAssignableFrom(interpolator)
                    && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    static Field publicField(Class<?> c, String name) {
        try {
            return c.getField(name);
        } catch (Throwable e) {
            return null;
        }
    }

    static Field doubleField(Class<?> c, String name) {
        Field f = publicField(c, name);
        return f != null && f.getType() == double.class && !Modifier.isStatic(f.getModifiers()) ? f : null;
    }

    /** {@code <parent package of type>.<rest>} (for example a path class's {@code api.Paths}), or null. */
    static Class<?> sibling(Class<?> type, String rest) {
        String n = type.getName();
        int dot = n.lastIndexOf('.');
        if (dot <= 0) return null;
        String pkg = n.substring(0, dot);
        int up = pkg.lastIndexOf('.');
        return up <= 0 ? null : TargetAccess.classNamed(pkg.substring(0, up) + "." + rest);
    }

    static Object fail(String[] error, String msg) {
        if (error != null && error.length > 0) error[0] = msg;
        return null;
    }

    static String describe(Throwable e) {
        Throwable c = e;
        while (c.getCause() != null && c.getCause() != c) c = c.getCause();
        String m = c.getMessage();
        return m == null || m.length() == 0 ? c.getClass().getSimpleName() : m;
    }
}
