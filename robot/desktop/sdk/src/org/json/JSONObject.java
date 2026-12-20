package org.json;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Desktop stand-in for the {@code org.json.JSONObject} that Android provides (FIRST's Limelight results parse with
 * it). Names keep insertion order; numbers, strings, booleans, nested objects, arrays, and {@link #NULL} are held.
 */
public class JSONObject {
    /** The JSON null value, distinct from a missing name. */
    public static final Object NULL = new Object() {
        @Override public boolean equals(Object o) { return o == this || o == null; }

        @Override public int hashCode() { return 0; }

        @Override public String toString() { return "null"; }
    };

    private final Map<String, Object> values = new LinkedHashMap<>();

    public JSONObject() { }

    public JSONObject(String json) throws JSONException {
        Object o = JSON.parse(json);
        if (!(o instanceof JSONObject)) throw new JSONException("not a JSON object: " + json);
        values.putAll(((JSONObject) o).values);
    }

    public JSONObject(Map<?, ?> copyFrom) {
        if (copyFrom != null) for (Map.Entry<?, ?> e : copyFrom.entrySet()) putRaw(String.valueOf(e.getKey()), JSON.wrapJava(e.getValue()));
    }

    void putRaw(String name, Object value) { values.put(name, value); }

    public int length() { return values.size(); }

    public JSONObject put(String name, boolean value) throws JSONException { values.put(check(name), value); return this; }

    public JSONObject put(String name, double value) throws JSONException {
        if (Double.isNaN(value) || Double.isInfinite(value)) throw new JSONException("Forbidden numeric value: " + value);
        values.put(check(name), value);
        return this;
    }

    public JSONObject put(String name, int value) throws JSONException { values.put(check(name), value); return this; }

    public JSONObject put(String name, long value) throws JSONException { values.put(check(name), value); return this; }

    /** A null value removes the name, as on Android. */
    public JSONObject put(String name, Object value) throws JSONException {
        if (value == null) {
            values.remove(name);
            return this;
        }
        values.put(check(name), JSON.wrapJava(value));
        return this;
    }

    public JSONObject putOpt(String name, Object value) throws JSONException {
        if (name == null || value == null) return this;
        return put(name, value);
    }

    private static String check(String name) throws JSONException {
        if (name == null) throw new JSONException("Names must be non-null");
        return name;
    }

    public Object remove(String name) { return values.remove(name); }

    public boolean isNull(String name) { Object v = values.get(name); return v == null || v == NULL; }

    public boolean has(String name) { return values.containsKey(name); }

    public Object get(String name) throws JSONException {
        Object v = values.get(name);
        if (v == null) throw new JSONException("No value for " + name);
        return v;
    }

    public Object opt(String name) { return values.get(name); }

    public boolean getBoolean(String name) throws JSONException {
        Boolean b = JSON.toBoolean(get(name));
        if (b == null) throw new JSONException("Value at " + name + " is not a boolean");
        return b;
    }

    public boolean optBoolean(String name) { return optBoolean(name, false); }

    public boolean optBoolean(String name, boolean fallback) {
        Boolean b = JSON.toBoolean(opt(name));
        return b != null ? b : fallback;
    }

    public double getDouble(String name) throws JSONException {
        Double d = JSON.toDouble(get(name));
        if (d == null) throw new JSONException("Value at " + name + " is not a number");
        return d;
    }

    public double optDouble(String name) { return optDouble(name, Double.NaN); }

    public double optDouble(String name, double fallback) {
        Double d = JSON.toDouble(opt(name));
        return d != null ? d : fallback;
    }

    public int getInt(String name) throws JSONException {
        Integer i = JSON.toInteger(get(name));
        if (i == null) throw new JSONException("Value at " + name + " is not an int");
        return i;
    }

    public int optInt(String name) { return optInt(name, 0); }

    public int optInt(String name, int fallback) {
        Integer i = JSON.toInteger(opt(name));
        return i != null ? i : fallback;
    }

    public long getLong(String name) throws JSONException {
        Long l = JSON.toLong(get(name));
        if (l == null) throw new JSONException("Value at " + name + " is not a long");
        return l;
    }

    public long optLong(String name) { return optLong(name, 0L); }

    public long optLong(String name, long fallback) {
        Long l = JSON.toLong(opt(name));
        return l != null ? l : fallback;
    }

    public String getString(String name) throws JSONException {
        String s = JSON.toString(get(name));
        if (s == null) throw new JSONException("Value at " + name + " is null");
        return s;
    }

    public String optString(String name) { return optString(name, ""); }

    public String optString(String name, String fallback) {
        String s = JSON.toString(opt(name));
        return s != null ? s : fallback;
    }

    public JSONArray getJSONArray(String name) throws JSONException {
        Object v = get(name);
        if (!(v instanceof JSONArray)) throw new JSONException("Value at " + name + " is not a JSONArray");
        return (JSONArray) v;
    }

    public JSONArray optJSONArray(String name) {
        Object v = opt(name);
        return v instanceof JSONArray ? (JSONArray) v : null;
    }

    public JSONObject getJSONObject(String name) throws JSONException {
        Object v = get(name);
        if (!(v instanceof JSONObject)) throw new JSONException("Value at " + name + " is not a JSONObject");
        return (JSONObject) v;
    }

    public JSONObject optJSONObject(String name) {
        Object v = opt(name);
        return v instanceof JSONObject ? (JSONObject) v : null;
    }

    public Iterator<String> keys() { return values.keySet().iterator(); }

    public JSONArray names() { return values.isEmpty() ? null : new JSONArray(values.keySet()); }

    @Override public String toString() {
        StringBuilder b = new StringBuilder("{");
        boolean first = true;
        for (Map.Entry<String, Object> e : values.entrySet()) {
            if (!first) b.append(',');
            first = false;
            JSON.quote(b, e.getKey());
            b.append(':');
            JSON.write(b, e.getValue());
        }
        return b.append('}').toString();
    }

    public static String quote(String data) {
        StringBuilder b = new StringBuilder();
        JSON.quote(b, data == null ? "" : data);
        return b.toString();
    }

    public static Object wrap(Object o) { return JSON.wrapJava(o); }
}
