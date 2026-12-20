package com.kinetic.desktop.host;

import com.kinetic.desktop.SimLog;

import java.util.concurrent.atomic.AtomicInteger;

/**
 * The host's {@link SimLog} sink: FIRST's {@code RobotLog} lines (the robot's logcat) go to the host's listener, with
 * two kinds of handling.
 *
 * <ul>
 *   <li>Known harmless lines are dropped and counted: FIRST's class scan tries every class in the code path, and on a
 *   laptop the Android-only UI classes (views, dialogs, camera previews) cannot load, so each one logs a warning with
 *   a stack trace (about 1,700 lines per boot, Wave 1 answer 16). {@link #takeSkippedSummary()} gives one line instead.</li>
 *   <li>An exception from team code ({@code OpModeManager}'s "User code threw an uncaught exception") is also passed
 *   to {@link Listener#opModeError}, with its stack trace, for the Driver Station error line and Output.</li>
 * </ul>
 */
final class HostLog implements SimLog.Sink {
    /** Where the host's log lines go. */
    interface Listener {
        void log(char level, String tag, String message, Throwable error);

        void opModeError(String message, Throwable error);
    }

    /** The SDK's text when team code throws (OpModeManagerImpl.handleUserCodeException, SDK 12.0). */
    static final String USER_CODE_EXCEPTION = "User code threw an uncaught exception";

    private final Listener listener;
    private final boolean verbose;
    private final AtomicInteger skipped = new AtomicInteger();

    HostLog(Listener listener, boolean verbose) {
        this.listener = listener;
        this.verbose = verbose;
    }

    @Override
    public void log(char level, String tag, String message, Throwable error) {
        if (isHarmlessClassScanLine(level, tag, message, error)) {
            skipped.incrementAndGet();
            return;
        }
        if (level == SimLog.ERROR && "OpModeManager".equals(tag) && message != null
                && message.startsWith(USER_CODE_EXCEPTION)) {
            listener.opModeError(message, error);
        }
        if (!verbose && level != SimLog.WARN && level != SimLog.ERROR && level != SimLog.ASSERT) return;
        listener.log(level, tag, message, error);
    }

    /**
     * True for FIRST's class scan warning about a class that needs an Android type the laptop does not have
     * ({@code W/ClassManager: <class> java.lang.NoClassDefFoundError: android/...}), or the Android build tools that
     * OnBotJava compiles with on a robot. Only those: a class of the team's or a library's that fails for another
     * reason still shows.
     */
    static boolean isHarmlessClassScanLine(char level, String tag, String message, Throwable error) {
        if (level != SimLog.WARN || !"ClassManager".equals(tag)) return false;
        Throwable t = error;
        while (t != null && !(t instanceof LinkageError)) t = t.getCause();
        String text = t != null ? String.valueOf(t.getMessage()) : message;
        if (text == null) return false;
        if (t == null) {
            int i = text.indexOf("NoClassDefFoundError: ");
            if (i < 0) return false;
            text = text.substring(i + "NoClassDefFoundError: ".length());
        }
        String missing = text.trim().replace('.', '/');
        return missing.startsWith("android/") || missing.startsWith("androidx/")
                || missing.startsWith("com/android/tools/"); // OnBotJava's on-robot compiler (D8 and R8)
    }

    /** How many lines were dropped since the last call, as one sentence; null when none were. */
    String takeSkippedSummary() {
        int n = skipped.getAndSet(0);
        if (n == 0) return null;
        return n + (n == 1 ? " class" : " classes") + " in the code path need Android (its user interface or build"
                + " tools) and were skipped, as expected on a laptop.";
    }
}
