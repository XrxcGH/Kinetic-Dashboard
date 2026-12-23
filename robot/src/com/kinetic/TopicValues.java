// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Arrays;
import java.util.Collection;
import java.util.Map;

/** Publishes plain values, and converts a Java value to its topic type and wire value. */
final class TopicValues {
    static final boolean[] NO_BOOLEANS = new boolean[0];
    static final String[] NO_STRINGS = new String[0];

    private TopicValues() {
    }

    static double[] toDoubles(float[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    static double[] toDoubles(int[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    static double[] toDoubles(long[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    /** See {@link Kinetic#put(String, double)}. */
    static void put(String name, double v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().putDouble(name, v);
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, boolean)}. */
    static void put(String name, boolean v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.BOOLEAN, v ? Boolean.TRUE : Boolean.FALSE);
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, String)}. */
    static void put(String name, String v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.STRING, v == null ? "" : v);
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, double[])}. */
    static void put(String name, double[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.DOUBLE_ARR, v == null ? new double[0] : v.clone());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, float[])}. */
    static void put(String name, float[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, int[])}. */
    static void put(String name, int[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, long[])}. */
    static void put(String name, long[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, boolean[])}. */
    static void put(String name, boolean[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.BOOLEAN_ARR, v == null ? new boolean[0] : v.clone());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, String[])}. */
    static void put(String name, String[] v) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put(name, Topic.STRING_ARR, v == null ? new String[0] : v.clone());
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#put(String, Object)}. */
    static void put(String name, Object v) {
        if (Kinetic.off()) return;
        try {
            TopicStore s = Kinetic.store();
            Topic cur = s.get(name);
            Object[] out = new Object[1];
            String type = convert(name, v, cur == null ? null : cur.type(), out);
            if (type == null) return;
            if (Topic.DOUBLE.equals(type)) s.putDouble(name, ((Double) out[0]).doubleValue());
            else s.put(name, type, out[0]);
        } catch (Throwable t) {
            Kinetic.failOnce("put", name, t);
        }
    }

    /** See {@link Kinetic#putJson}. */
    static void putJson(String name, String json) {
        if (Kinetic.off()) return;
        try {
            Json.parse(json);
            Kinetic.store().put(name, Topic.JSON, new Json.Raw(json));
        } catch (Throwable t) {
            Kinetic.failOnce("putJson", name, t);
        }
    }

    /**
     * Converts a value to a topic type and wire value (out[0]). Returns null when the value is refused. curType is the
     * topic's current type (an empty list keeps it).
     */
    static String convert(String name, Object v, String curType, Object[] out) {
        if (v == null) {
            out[0] = "";
            return Topic.STRING;
        }
        if (v instanceof Double) {
            out[0] = v;
            return Topic.DOUBLE;
        }
        if (v instanceof Number) {
            out[0] = Double.valueOf(((Number) v).doubleValue());
            return Topic.DOUBLE;
        }
        if (v instanceof Boolean) {
            out[0] = v;
            return Topic.BOOLEAN;
        }
        if (v instanceof CharSequence || v instanceof Character) {
            out[0] = v.toString();
            return Topic.STRING;
        }
        if (v instanceof Enum) {
            out[0] = ((Enum<?>) v).name();
            return Topic.STRING;
        }
        if (v instanceof double[]) {
            out[0] = ((double[]) v).clone();
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof float[]) {
            out[0] = toDoubles((float[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof int[]) {
            out[0] = toDoubles((int[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof long[]) {
            out[0] = toDoubles((long[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof short[]) {
            short[] a = (short[]) v;
            double[] d = new double[a.length];
            for (int i = 0; i < a.length; i++) d[i] = a[i];
            out[0] = d;
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof byte[]) {
            byte[] a = (byte[]) v;
            double[] d = new double[a.length];
            for (int i = 0; i < a.length; i++) d[i] = a[i];
            out[0] = d;
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof boolean[]) {
            out[0] = ((boolean[]) v).clone();
            return Topic.BOOLEAN_ARR;
        }
        if (v instanceof char[]) {
            out[0] = new String((char[]) v);
            return Topic.STRING;
        }
        if (v instanceof String[]) {
            out[0] = ((String[]) v).clone();
            return Topic.STRING_ARR;
        }
        if (v instanceof Object[]) return convertCollection(Arrays.asList((Object[]) v), curType, out);
        if (v instanceof Collection) return convertCollection((Collection<?>) v, curType, out);
        if (v instanceof Map) {
            out[0] = new Json.Raw(Json.write(v));
            return Topic.JSON;
        }
        if (v instanceof Json.Raw) {
            Json.parse(((Json.Raw) v).json);
            out[0] = v;
            return Topic.JSON;
        }
        if (v instanceof RoutePlan || v instanceof FieldDraw) {
            Kinetic.logOnce("put-builder:" + name, "warn", "Kinetic.put(" + name + ", " + v.getClass().getSimpleName()
                    + ") ignored: publish a " + v.getClass().getSimpleName() + " with its send()");
            return null;
        }
        if (v instanceof Json.JsonWritable) {
            out[0] = new Json.Raw(Json.write(v));
            return Topic.JSON;
        }
        out[0] = String.valueOf(v);
        return Topic.STRING;
    }

    private static String convertCollection(Collection<?> c, String curType, Object[] out) {
        int n = c.size();
        if (n == 0) {
            if (Topic.STRING_ARR.equals(curType)) {
                out[0] = new String[0];
                return Topic.STRING_ARR;
            }
            if (Topic.BOOLEAN_ARR.equals(curType)) {
                out[0] = new boolean[0];
                return Topic.BOOLEAN_ARR;
            }
            if (Topic.JSON.equals(curType)) {
                out[0] = new Json.Raw("[]");
                return Topic.JSON;
            }
            out[0] = new double[0];
            return Topic.DOUBLE_ARR;
        }
        boolean allNum = true, allStr = true, allBool = true;
        for (Object o : c) {
            if (!(o instanceof Number)) allNum = false;
            if (!(o instanceof CharSequence)) allStr = false;
            if (!(o instanceof Boolean)) allBool = false;
        }
        if (allNum) {
            double[] d = new double[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                d[i++] = ((Number) o).doubleValue();
            }
            out[0] = i == n ? d : Arrays.copyOf(d, i);
            return Topic.DOUBLE_ARR;
        }
        if (allStr) {
            String[] a = new String[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                a[i++] = o.toString();
            }
            out[0] = i == n ? a : Arrays.copyOf(a, i);
            return Topic.STRING_ARR;
        }
        if (allBool) {
            boolean[] a = new boolean[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                a[i++] = (Boolean) o;
            }
            out[0] = i == n ? a : Arrays.copyOf(a, i);
            return Topic.BOOLEAN_ARR;
        }
        out[0] = new Json.Raw(Json.write(c));
        return Topic.JSON;
    }
}
