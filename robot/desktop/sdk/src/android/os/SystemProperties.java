package android.os;

import java.util.concurrent.ConcurrentHashMap;

/**
 * Desktop stand-in for Android's hidden {@code SystemProperties}, which FIRST's SDK reads by reflection (for example
 * the Control Hub OS version). The desktop has no Android properties: a key reads as its default unless the host set
 * it with {@link #set} or the JVM was started with {@code -Dkinetic.android.<key>=<value>}.
 */
public class SystemProperties {
    private static final String PREFIX = "kinetic.android.";
    private static final ConcurrentHashMap<String, String> VALUES = new ConcurrentHashMap<>();

    private SystemProperties() { }

    public static String get(String key) { return get(key, ""); }

    public static String get(String key, String def) {
        String v = VALUES.get(key);
        if (v == null) v = System.getProperty(PREFIX + key);
        return v != null ? v : def == null ? "" : def;
    }

    public static void set(String key, String value) {
        if (value == null) VALUES.remove(key); else VALUES.put(key, value);
    }

    public static int getInt(String key, int def) {
        try { return Integer.parseInt(get(key, "").trim()); } catch (NumberFormatException e) { return def; }
    }

    public static long getLong(String key, long def) {
        try { return Long.parseLong(get(key, "").trim()); } catch (NumberFormatException e) { return def; }
    }

    /** Android's rule: y, yes, 1, true, or on read true; n, no, 0, false, or off read false; anything else, the default. */
    public static boolean getBoolean(String key, boolean def) {
        switch (get(key, "")) {
            case "y": case "yes": case "1": case "true": case "on": return true;
            case "n": case "no": case "0": case "false": case "off": return false;
            default: return def;
        }
    }
}
