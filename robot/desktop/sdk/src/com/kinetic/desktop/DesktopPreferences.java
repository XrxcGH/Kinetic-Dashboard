package com.kinetic.desktop;

import android.content.SharedPreferences;

import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * In-memory {@link SharedPreferences} for the desktop SDK, one store per name, kept for the life of the process. A
 * simulator run starts from defaults, the way a freshly installed Robot Controller app does.
 */
public final class DesktopPreferences implements SharedPreferences {
    /** The name Android's PreferenceManager uses for an app's default preferences. */
    public static final String DEFAULT_NAME = DesktopEnv.PACKAGE_NAME + "_preferences";

    private static final Map<String, DesktopPreferences> STORES = new HashMap<>();

    private final Map<String, Object> values = new LinkedHashMap<>();
    private final CopyOnWriteArrayList<OnSharedPreferenceChangeListener> listeners = new CopyOnWriteArrayList<>();

    private DesktopPreferences() { }

    public static DesktopPreferences named(String name) {
        synchronized (STORES) {
            return STORES.computeIfAbsent(name == null ? "null" : name, n -> new DesktopPreferences());
        }
    }

    /** Forgets every store (tests and a fresh simulator run). */
    public static void resetAll() {
        synchronized (STORES) { STORES.clear(); }
    }

    @Override public synchronized Map<String, ?> getAll() { return new HashMap<>(values); }

    @Override public String getString(String key, String defValue) { return get(key, String.class, defValue); }

    @SuppressWarnings("unchecked")
    @Override public Set<String> getStringSet(String key, Set<String> defValues) { return get(key, Set.class, defValues); }

    @Override public int getInt(String key, int defValue) { return get(key, Integer.class, defValue); }

    @Override public long getLong(String key, long defValue) { return get(key, Long.class, defValue); }

    @Override public float getFloat(String key, float defValue) { return get(key, Float.class, defValue); }

    @Override public boolean getBoolean(String key, boolean defValue) { return get(key, Boolean.class, defValue); }

    @Override public synchronized boolean contains(String key) { return values.containsKey(key); }

    @Override public Editor edit() { return new DesktopEditor(); }

    @Override public void registerOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) { listeners.addIfAbsent(l); }

    @Override public void unregisterOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) { listeners.remove(l); }

    private synchronized <T> T get(String key, Class<T> type, T defValue) {
        Object v = values.get(key);
        if (v == null) return defValue;
        if (!type.isInstance(v)) throw new ClassCastException(key + " holds " + v.getClass().getSimpleName() + ", not " + type.getSimpleName());
        return type.cast(v);
    }

    private final class DesktopEditor implements Editor {
        private final Map<String, Object> puts = new LinkedHashMap<>();
        private final Set<String> removes = new HashSet<>();
        private boolean clear;

        @Override public Editor putString(String key, String value) { return put(key, value); }

        @Override public Editor putStringSet(String key, Set<String> values) {
            return put(key, values == null ? null : Collections.unmodifiableSet(new HashSet<>(values)));
        }

        @Override public Editor putInt(String key, int value) { return put(key, value); }

        @Override public Editor putLong(String key, long value) { return put(key, value); }

        @Override public Editor putFloat(String key, float value) { return put(key, value); }

        @Override public Editor putBoolean(String key, boolean value) { return put(key, value); }

        @Override public Editor remove(String key) { removes.add(key); return this; }

        @Override public Editor clear() { clear = true; return this; }

        @Override public boolean commit() {
            Set<String> changed = new HashSet<>();
            synchronized (DesktopPreferences.this) {
                if (clear) { changed.addAll(values.keySet()); values.clear(); }
                for (String k : removes) if (values.remove(k) != null) changed.add(k);
                for (Map.Entry<String, Object> e : puts.entrySet()) {
                    if (e.getValue() == null) values.remove(e.getKey()); else values.put(e.getKey(), e.getValue());
                    changed.add(e.getKey());
                }
            }
            for (String k : changed) for (OnSharedPreferenceChangeListener l : listeners) l.onSharedPreferenceChanged(DesktopPreferences.this, k);
            return true;
        }

        @Override public void apply() { commit(); }

        private Editor put(String key, Object value) { puts.put(key, value); return this; }
    }
}
