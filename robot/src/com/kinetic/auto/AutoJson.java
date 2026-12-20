// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Tolerant JSON field readers shared by the Auto Builder model classes. Error messages match
 * app/src/autobuilder/model.ts word for word ("waypoints[2].anchor.x is not a number").
 */
final class AutoJson {
    private AutoJson() {
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object v, String where) {
        if (!(v instanceof Map)) throw new IllegalArgumentException(where + " is not an object");
        return (Map<String, Object>) v;
    }

    static boolean isObj(Object v) {
        return v instanceof Map;
    }

    /** Parses text into an object ("Not valid JSON: ..." / "The file is not an object"). */
    static Map<String, Object> parseText(String text) {
        Object raw;
        try {
            raw = Json.parse(text == null ? "" : text);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Not valid JSON: " + e.getMessage());
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Not valid JSON: " + e);
        }
        return obj(raw, "The file");
    }

    static double num(Object v, String where) {
        if (!(v instanceof Number)) throw new IllegalArgumentException(where + " is not a number");
        double d = ((Number) v).doubleValue();
        if (Double.isNaN(d) || Double.isInfinite(d)) throw new IllegalArgumentException(where + " is not a number");
        return d;
    }

    static double numOr(Object v, double def, String where) {
        return v == null ? def : num(v, where);
    }

    static double pos(Object v, String where) {
        double n = num(v, where);
        if (n <= 0) throw new IllegalArgumentException(where + " must be greater than 0");
        return n;
    }

    /** NaN stands for null. */
    static double posOrNaN(Object v, String where) {
        return v == null ? Double.NaN : pos(v, where);
    }

    static String strOr(Object v, String def) {
        return v instanceof String ? (String) v : def;
    }

    /** A non-empty string or null. */
    static String strOrNull(Object v) {
        return v instanceof String && !((String) v).isEmpty() ? (String) v : null;
    }

    static boolean boolOr(Object v, boolean def) {
        return v instanceof Boolean ? ((Boolean) v).booleanValue() : def;
    }

    @SuppressWarnings("unchecked")
    static List<Object> arr(Object v, String where) {
        if (v == null) return Collections.emptyList();
        if (!(v instanceof List)) throw new IllegalArgumentException(where + " is not a list");
        return (List<Object>) v;
    }

    static String oneOf(Object v, String[] options, String def) {
        if (v instanceof String) {
            for (String o : options) {
                if (o.equals(v)) return o;
            }
        }
        return def;
    }

    static double[] point(Object v, String where) {
        Map<String, Object> o = obj(v, where);
        return new double[]{num(o.get("x"), where + ".x"), num(o.get("y"), where + ".y")};
    }

    static double[] pointOrNull(Object v, String where) {
        return v == null ? null : point(v, where);
    }

    static Map<String, Object> pointJson(double[] p) {
        return p == null ? null : Json.obj("x", p[0], "y", p[1]);
    }

    static Object nanToNull(double d) {
        return Double.isNaN(d) ? null : (Object) d;
    }

    static <T> List<T> frozen(List<T> list) {
        return Collections.unmodifiableList(new ArrayList<T>(list));
    }

    // ------------------------------------------------------------------------------------------------ unknown keys
    // kinetic.project.json is lossless (MECHANISM-TOOLS-SPEC T2): keys this version does not know are kept in an
    // insertion-ordered map and written back after the known keys, in their original order (model.ts does the same).

    /** The keys of {@code o} that are not in {@code known}, in order, as deep copies (unmodifiable; empty when none). */
    static Map<String, Object> extras(Map<String, Object> o, String... known) {
        if (o == null) return Collections.emptyMap();
        Map<String, Object> out = null;
        for (Map.Entry<String, Object> e : o.entrySet()) {
            if (isKnown(e.getKey(), known)) continue;
            if (out == null) out = new LinkedHashMap<String, Object>();
            out.put(e.getKey(), copy(e.getValue()));
        }
        return out == null ? Collections.<String, Object>emptyMap() : Collections.unmodifiableMap(out);
    }

    /** An unmodifiable, insertion-ordered deep copy of {@code m} (empty when null). */
    static Map<String, Object> frozenExtras(Map<String, Object> m) {
        if (m == null || m.isEmpty()) return Collections.emptyMap();
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        for (Map.Entry<String, Object> e : m.entrySet()) out.put(e.getKey(), copy(e.getValue()));
        return Collections.unmodifiableMap(out);
    }

    /** Appends the unknown keys to {@code m} (never over a key {@code m} already has); returns m. */
    static Map<String, Object> putExtras(Map<String, Object> m, Map<String, Object> extras) {
        if (extras == null) return m;
        for (Map.Entry<String, Object> e : extras.entrySet()) {
            if (!m.containsKey(e.getKey())) m.put(e.getKey(), copy(e.getValue()));
        }
        return m;
    }

    private static boolean isKnown(String key, String[] known) {
        for (String k : known) {
            if (k.equals(key)) return true;
        }
        return false;
    }

    /** A deep copy of a parsed JSON value (maps keep their key order). */
    @SuppressWarnings("unchecked")
    static Object copy(Object v) {
        if (v instanceof Map) {
            Map<String, Object> out = new LinkedHashMap<String, Object>();
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) out.put(e.getKey(), copy(e.getValue()));
            return out;
        }
        if (v instanceof List) {
            List<Object> out = new ArrayList<Object>();
            for (Object o : (List<Object>) v) out.add(copy(o));
            return out;
        }
        return v;
    }
}
