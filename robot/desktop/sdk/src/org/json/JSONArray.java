package org.json;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/** Desktop stand-in for the {@code org.json.JSONArray} that Android provides. */
public class JSONArray {
    private final List<Object> values = new ArrayList<>();

    public JSONArray() { }

    public JSONArray(Collection<?> copyFrom) {
        if (copyFrom != null) for (Object o : copyFrom) values.add(JSON.wrapJava(o));
    }

    /** Copies a Java array of any element type. */
    public JSONArray(Object array) throws JSONException {
        if (array == null || !array.getClass().isArray()) throw new JSONException("Not a primitive array: " + array);
        int n = Array.getLength(array);
        for (int i = 0; i < n; i++) values.add(JSON.wrapJava(Array.get(array, i)));
    }

    public JSONArray(String json) throws JSONException {
        Object o = JSON.parse(json);
        if (!(o instanceof JSONArray)) throw new JSONException("not a JSON array: " + json);
        values.addAll(((JSONArray) o).values);
    }

    public int length() { return values.size(); }

    public JSONArray put(boolean value) { values.add(value); return this; }

    public JSONArray put(double value) throws JSONException { values.add(value); return this; }

    public JSONArray put(int value) { values.add(value); return this; }

    public JSONArray put(long value) { values.add(value); return this; }

    public JSONArray put(Object value) { values.add(JSON.wrapJava(value)); return this; }

    public JSONArray put(int index, Object value) throws JSONException {
        if (index < 0) throw new JSONException("Index " + index + " out of range");
        while (values.size() <= index) values.add(JSONObject.NULL);
        values.set(index, JSON.wrapJava(value));
        return this;
    }

    public boolean isNull(int index) { Object v = opt(index); return v == null || v == JSONObject.NULL; }

    public Object get(int index) throws JSONException {
        if (index < 0 || index >= values.size()) throw new JSONException("Index " + index + " out of range [0.." + values.size() + ")");
        return values.get(index);
    }

    public Object opt(int index) { return index >= 0 && index < values.size() ? values.get(index) : null; }

    public Object remove(int index) { return index >= 0 && index < values.size() ? values.remove(index) : null; }

    public boolean getBoolean(int index) throws JSONException {
        Boolean b = JSON.toBoolean(get(index));
        if (b == null) throw new JSONException("Value at " + index + " is not a boolean");
        return b;
    }

    public boolean optBoolean(int index) { return optBoolean(index, false); }

    public boolean optBoolean(int index, boolean fallback) {
        Boolean b = JSON.toBoolean(opt(index));
        return b != null ? b : fallback;
    }

    public double getDouble(int index) throws JSONException {
        Double d = JSON.toDouble(get(index));
        if (d == null) throw new JSONException("Value at " + index + " is not a number");
        return d;
    }

    public double optDouble(int index) { return optDouble(index, Double.NaN); }

    public double optDouble(int index, double fallback) {
        Double d = JSON.toDouble(opt(index));
        return d != null ? d : fallback;
    }

    public int getInt(int index) throws JSONException {
        Integer i = JSON.toInteger(get(index));
        if (i == null) throw new JSONException("Value at " + index + " is not an int");
        return i;
    }

    public int optInt(int index) { return optInt(index, 0); }

    public int optInt(int index, int fallback) {
        Integer i = JSON.toInteger(opt(index));
        return i != null ? i : fallback;
    }

    public long getLong(int index) throws JSONException {
        Long l = JSON.toLong(get(index));
        if (l == null) throw new JSONException("Value at " + index + " is not a number");
        return l;
    }

    public long optLong(int index) { return optLong(index, 0L); }

    public long optLong(int index, long fallback) {
        Long l = JSON.toLong(opt(index));
        return l != null ? l : fallback;
    }

    public String getString(int index) throws JSONException {
        String s = JSON.toString(get(index));
        if (s == null) throw new JSONException("Value at " + index + " is null");
        return s;
    }

    public String optString(int index) { return optString(index, ""); }

    public String optString(int index, String fallback) {
        String s = JSON.toString(opt(index));
        return s != null ? s : fallback;
    }

    public JSONArray getJSONArray(int index) throws JSONException {
        Object v = get(index);
        if (!(v instanceof JSONArray)) throw new JSONException("Value at " + index + " is not a JSONArray");
        return (JSONArray) v;
    }

    public JSONArray optJSONArray(int index) {
        Object v = opt(index);
        return v instanceof JSONArray ? (JSONArray) v : null;
    }

    public JSONObject getJSONObject(int index) throws JSONException {
        Object v = get(index);
        if (!(v instanceof JSONObject)) throw new JSONException("Value at " + index + " is not a JSONObject");
        return (JSONObject) v;
    }

    public JSONObject optJSONObject(int index) {
        Object v = opt(index);
        return v instanceof JSONObject ? (JSONObject) v : null;
    }

    public String join(String separator) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < values.size(); i++) {
            if (i > 0) b.append(separator);
            JSON.write(b, values.get(i));
        }
        return b.toString();
    }

    @Override public String toString() { return "[" + join(",") + "]"; }
}
