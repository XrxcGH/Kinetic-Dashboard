package android.os;

/** Desktop stand-in for Android's {@code Build}: the simulator identifies itself as a Kinetic desktop device. */
public class Build {
    public static final String MODEL = "Kinetic desktop simulator";
    public static final String MANUFACTURER = "Kinetic";
    public static final String BRAND = "Kinetic";
    public static final String DEVICE = "desktop";
    public static final String PRODUCT = "desktop";
    public static final String BOARD = "desktop";
    public static final String HARDWARE = "desktop";
    public static final String SERIAL = "unknown";
    public static final String ID = "desktop";
    public static final String DISPLAY = "desktop";
    public static final String FINGERPRINT = "kinetic/desktop";
    public static final String UNKNOWN = "unknown";

    public static String getSerial() { return SERIAL; }

    /** Reports Android 7.1 (API 25), what FIRST's Control Hub OS runs, so version checks take the Control Hub path. */
    public static class VERSION {
        public static final int SDK_INT = 25;
        public static final String RELEASE = "7.1.2";
        public static final String INCREMENTAL = "desktop";
        public static final String CODENAME = "REL";
    }

    public static class VERSION_CODES {
        public static final int KITKAT = 19;
        public static final int LOLLIPOP = 21;
        public static final int M = 23;
        public static final int N = 24;
        public static final int N_MR1 = 25;
        public static final int O = 26;
        public static final int P = 28;
        public static final int Q = 29;
        public static final int R = 30;
    }
}
