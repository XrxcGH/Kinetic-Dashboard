package android.net.wifi;

/**
 * Desktop stand-in for Android's {@code WifiManager}, present so that FIRST's networking signatures load. The
 * simulator has no radio: Wi-Fi reads as off and locks only count.
 */
public class WifiManager {
    public static final int WIFI_MODE_FULL = 1;
    public static final int WIFI_MODE_FULL_HIGH_PERF = 3;
    public static final int WIFI_STATE_DISABLED = 1;

    public boolean isWifiEnabled() { return false; }

    public boolean setWifiEnabled(boolean enabled) { return false; }

    public int getWifiState() { return WIFI_STATE_DISABLED; }

    public WifiLock createWifiLock(int lockType, String tag) { return new WifiLock(tag); }

    public WifiLock createWifiLock(String tag) { return new WifiLock(tag); }

    /** A Wi-Fi lock that only tracks whether it is held. */
    public class WifiLock {
        private final String tag;
        private int count;
        private boolean refCounted = true;

        WifiLock(String tag) { this.tag = tag; }

        public synchronized void acquire() { count = refCounted ? count + 1 : 1; }

        public synchronized void release() { count = refCounted ? Math.max(0, count - 1) : 0; }

        public synchronized boolean isHeld() { return count > 0; }

        public synchronized void setReferenceCounted(boolean value) { refCounted = value; }

        @Override public String toString() { return "WifiLock{" + tag + "}"; }
    }
}
