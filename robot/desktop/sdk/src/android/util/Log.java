package android.util;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.UnknownHostException;

/**
 * Desktop stand-in for Android's {@code Log}: lines go to standard error as {@code W/tag: message}. Lines below the
 * level in the {@code kinetic.desktop.logLevel} system property (default {@link #INFO}) are dropped.
 */
public final class Log {
    public static final int VERBOSE = 2;
    public static final int DEBUG = 3;
    public static final int INFO = 4;
    public static final int WARN = 5;
    public static final int ERROR = 6;
    public static final int ASSERT = 7;

    private static final String LETTERS = "??VDIWEA";

    private Log() { }

    public static int v(String tag, String msg) { return println(VERBOSE, tag, msg); }

    public static int v(String tag, String msg, Throwable tr) { return println(VERBOSE, tag, msg + '\n' + getStackTraceString(tr)); }

    public static int d(String tag, String msg) { return println(DEBUG, tag, msg); }

    public static int d(String tag, String msg, Throwable tr) { return println(DEBUG, tag, msg + '\n' + getStackTraceString(tr)); }

    public static int i(String tag, String msg) { return println(INFO, tag, msg); }

    public static int i(String tag, String msg, Throwable tr) { return println(INFO, tag, msg + '\n' + getStackTraceString(tr)); }

    public static int w(String tag, String msg) { return println(WARN, tag, msg); }

    public static int w(String tag, String msg, Throwable tr) { return println(WARN, tag, msg + '\n' + getStackTraceString(tr)); }

    public static int w(String tag, Throwable tr) { return println(WARN, tag, getStackTraceString(tr)); }

    public static int e(String tag, String msg) { return println(ERROR, tag, msg); }

    public static int e(String tag, String msg, Throwable tr) { return println(ERROR, tag, msg + '\n' + getStackTraceString(tr)); }

    public static int wtf(String tag, String msg) { return println(ASSERT, tag, msg); }

    public static int wtf(String tag, Throwable tr) { return println(ASSERT, tag, getStackTraceString(tr)); }

    public static int wtf(String tag, String msg, Throwable tr) { return println(ASSERT, tag, msg + '\n' + getStackTraceString(tr)); }

    public static boolean isLoggable(String tag, int level) { return level >= threshold(); }

    /** Same contract as Android: empty for null, and for network errors (which are noisy and expected). */
    public static String getStackTraceString(Throwable tr) {
        if (tr == null) return "";
        for (Throwable t = tr; t != null; t = t.getCause()) if (t instanceof UnknownHostException) return "";
        StringWriter sw = new StringWriter();
        PrintWriter pw = new PrintWriter(sw);
        tr.printStackTrace(pw);
        pw.flush();
        return sw.toString();
    }

    public static int println(int priority, String tag, String msg) {
        if (priority < threshold()) return 0;
        String line = LETTERS.charAt(Math.max(0, Math.min(7, priority))) + "/" + tag + ": " + msg;
        System.err.println(line);
        return line.length();
    }

    private static int threshold() { return Integer.getInteger("kinetic.desktop.logLevel", INFO); }
}
