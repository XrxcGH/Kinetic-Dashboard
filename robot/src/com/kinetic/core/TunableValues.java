// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.lang.reflect.Array;
import java.util.List;
import java.util.Map;

/** Reads and writes a tunable's field, and converts between its Java value and JSON. */
final class TunableValues {
    private TunableValues() {
    }

    /** The field's value now (deep copy), read through its current holder; null when the holder is null. */
    static Object currentValue(Tunables.Entry e) {
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) return null;
            return deepCopy(e.field.get(h));
        } catch (Exception ex) {
            return null;
        }
    }

    /** False while the field cannot be read: an object that holds it is null, or its OpenCV members cannot be read. */
    static boolean readable(Tunables.Entry e) {
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) return false;
            Object v = e.field.get(h);
            return v == null || deepCopy(v) != null;
        } catch (Exception ex) {
            return false;
        }
    }

    /**
     * Writes a parsed JSON value to the field, with the lock of {@link Tunables} held. The object that holds the field
     * then counts as looked after: no saved value is written over this one ({@link SavedTunables#applySavedLocked}).
     * Throws IllegalArgumentException with a readable message.
     */
    static void applyLocked(Tunables.Entry e, Object jsonValue) {
        Class<?> t = e.field.getType();
        Object v = convert(t, jsonValue, e.id);
        TunableRules.checkRange(e, v);
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) {
                throw new IllegalArgumentException(e.id + " cannot be set now: the object that holds it is null");
            }
            if (e.finalArray) {
                Object target = e.field.get(h);
                if (target == null) throw new IllegalArgumentException(e.id + " is null and final; it cannot be set");
                copyInPlace(target, v, e.id);
            } else {
                e.field.set(h, v);
            }
            e.savedFor = e.isStatic ? e : h;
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

    static Object deepCopy(Object v) {
        if (v != null && TunableTypes.fixedLength(v.getClass()) > 0) return openCvToArray(v); // as its array
        if (v == null || !v.getClass().isArray()) return v;
        int n = Array.getLength(v);
        Object out = Array.newInstance(v.getClass().getComponentType(), n);
        for (int i = 0; i < n; i++) Array.set(out, i, deepCopy(Array.get(v, i)));
        return out;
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
        if (TunableTypes.fixedLength(t) > 0) return openCvFromJson(t, v, id); // a new Scalar or Rect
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

    /**
     * An OpenCV Scalar or Rect as the array it is edited as: a copy of the Scalar's {@code val}, or the Rect's
     * {@code {x, y, width, height}}. Null when a member cannot be read.
     */
    static Object openCvToArray(Object v) {
        try {
            Class<?> c = v.getClass();
            if (TunableTypes.OPENCV_SCALAR.equals(c.getName())) {
                Object val = c.getField("val").get(v);
                return val instanceof double[] ? ((double[]) val).clone() : null;
            }
            return new int[]{c.getField("x").getInt(v), c.getField("y").getInt(v), c.getField("width").getInt(v),
                    c.getField("height").getInt(v)};
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Converts a JSON array to a new OpenCV Scalar or Rect (the write replaces the field's object). A length other than
     * {@value TunableTypes#OPENCV_LENGTH} is refused. Throws IllegalArgumentException with a readable message.
     */
    private static Object openCvFromJson(Class<?> t, Object v, String id) {
        boolean scalar = TunableTypes.OPENCV_SCALAR.equals(t.getName());
        if (!(v instanceof List)) throw new IllegalArgumentException(id + " needs an array, not " + describe(v));
        int n = ((List<?>) v).size();
        if (n != TunableTypes.OPENCV_LENGTH) {
            throw new IllegalArgumentException(id + " needs exactly " + TunableTypes.OPENCV_LENGTH + " values ("
                    + (scalar ? "an OpenCV Scalar" : "x, y, width, and height of an OpenCV Rect") + "), not " + n);
        }
        Object arr = convert(scalar ? double[].class : int[].class, v, id);
        try {
            Object o;
            if (scalar) {
                o = t.getConstructor(double[].class).newInstance(new Object[]{arr}); // copies the 4 values into val
            } else {
                int[] a = (int[]) arr;
                o = t.getConstructor().newInstance();
                t.getField("x").setInt(o, a[0]);
                t.getField("y").setInt(o, a[1]);
                t.getField("width").setInt(o, a[2]);
                t.getField("height").setInt(o, a[3]);
            }
            return o;
        } catch (Throwable ex) {
            throw new IllegalArgumentException("Cannot write " + id + ": " + ex);
        }
    }
}
