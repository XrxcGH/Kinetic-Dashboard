package android.content;

import java.util.HashMap;
import java.util.Map;

/** Desktop stand-in for Android's {@code Intent}: an action and extras. */
public class Intent {
    public static final String ACTION_BATTERY_CHANGED = "android.intent.action.BATTERY_CHANGED";
    public static final String ACTION_MAIN = "android.intent.action.MAIN";
    public static final int FLAG_ACTIVITY_NEW_TASK = 0x10000000;
    public static final int FLAG_ACTIVITY_CLEAR_TOP = 0x04000000;

    private String action;
    private ComponentName component;
    private int flags;
    private final Map<String, Object> extras = new HashMap<>();

    public Intent() { }

    public Intent(String action) { this.action = action; }

    public Intent(Context packageContext, Class<?> cls) { component = new ComponentName(packageContext, cls); }

    public ComponentName getComponent() { return component; }

    public Intent setComponent(ComponentName component) { this.component = component; return this; }

    public int getFlags() { return flags; }

    public Intent addFlags(int flags) { this.flags |= flags; return this; }

    public Intent setFlags(int flags) { this.flags = flags; return this; }

    public String getAction() { return action; }

    public Intent setAction(String action) { this.action = action; return this; }

    public Intent putExtra(String name, int value) { extras.put(name, value); return this; }

    public Intent putExtra(String name, boolean value) { extras.put(name, value); return this; }

    public Intent putExtra(String name, String value) { extras.put(name, value); return this; }

    public int getIntExtra(String name, int defaultValue) {
        Object v = extras.get(name);
        return v instanceof Integer ? (Integer) v : defaultValue;
    }

    public boolean getBooleanExtra(String name, boolean defaultValue) {
        Object v = extras.get(name);
        return v instanceof Boolean ? (Boolean) v : defaultValue;
    }

    public String getStringExtra(String name) {
        Object v = extras.get(name);
        return v instanceof String ? (String) v : null;
    }

    public boolean hasExtra(String name) { return extras.containsKey(name); }
}
