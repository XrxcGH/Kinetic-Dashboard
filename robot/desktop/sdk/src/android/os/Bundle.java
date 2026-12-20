package android.os;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** Desktop stand-in for Android's {@code Bundle}: a string-keyed map. */
public final class Bundle {
    private final Map<String, Object> map = new LinkedHashMap<>();

    public Bundle() { }

    public int size() { return map.size(); }

    public boolean isEmpty() { return map.isEmpty(); }

    public boolean containsKey(String key) { return map.containsKey(key); }

    public Set<String> keySet() { return map.keySet(); }

    public Object get(String key) { return map.get(key); }

    public void remove(String key) { map.remove(key); }

    public void clear() { map.clear(); }

    public void putString(String key, String value) { map.put(key, value); }

    public String getString(String key) { return getString(key, null); }

    public String getString(String key, String defaultValue) { Object v = map.get(key); return v instanceof String ? (String) v : defaultValue; }

    public void putInt(String key, int value) { map.put(key, value); }

    public int getInt(String key) { return getInt(key, 0); }

    public int getInt(String key, int defaultValue) { Object v = map.get(key); return v instanceof Integer ? (Integer) v : defaultValue; }

    public void putLong(String key, long value) { map.put(key, value); }

    public long getLong(String key) { return getLong(key, 0L); }

    public long getLong(String key, long defaultValue) { Object v = map.get(key); return v instanceof Long ? (Long) v : defaultValue; }

    public void putDouble(String key, double value) { map.put(key, value); }

    public double getDouble(String key) { return getDouble(key, 0.0); }

    public double getDouble(String key, double defaultValue) { Object v = map.get(key); return v instanceof Double ? (Double) v : defaultValue; }

    public void putBoolean(String key, boolean value) { map.put(key, value); }

    public boolean getBoolean(String key) { return getBoolean(key, false); }

    public boolean getBoolean(String key, boolean defaultValue) { Object v = map.get(key); return v instanceof Boolean ? (Boolean) v : defaultValue; }

    @Override public String toString() { return "Bundle" + map; }
}
