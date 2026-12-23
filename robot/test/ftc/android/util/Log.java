package android.util;

/** Stands in for android.jar's class, whose methods only throw: the SDK logs the start and end of an OpMode. */
public final class Log {
    public static final int VERBOSE = 2, DEBUG = 3, INFO = 4, WARN = 5, ERROR = 6, ASSERT = 7;

    public static int v(String tag, String msg) {
        return 0;
    }

    public static int v(String tag, String msg, Throwable t) {
        return 0;
    }

    public static int d(String tag, String msg) {
        return 0;
    }

    public static int d(String tag, String msg, Throwable t) {
        return 0;
    }

    public static int i(String tag, String msg) {
        return 0;
    }

    public static int i(String tag, String msg, Throwable t) {
        return 0;
    }

    public static int w(String tag, String msg) {
        return 0;
    }

    public static int w(String tag, String msg, Throwable t) {
        return 0;
    }

    public static int e(String tag, String msg) {
        return println(ERROR, tag, msg);
    }

    public static int e(String tag, String msg, Throwable t) {
        return println(ERROR, tag, msg + ": " + t);
    }

    public static String getStackTraceString(Throwable t) {
        return String.valueOf(t);
    }

    public static boolean isLoggable(String tag, int level) {
        return level >= ERROR;
    }

    public static int println(int level, String tag, String msg) {
        if (level >= ERROR) System.err.println(tag + ": " + msg);
        return 0;
    }

    private Log() {
    }
}