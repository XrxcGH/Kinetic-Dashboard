package com.kinetic.desktop;

/**
 * Where the desktop SDK's {@code RobotLog} writes (the robot writes to logcat). The host installs its own sink to
 * forward lines to Kinetic's Output; by default warnings and errors go to stderr, and verbose, debug, and info lines
 * only when the system property {@code kinetic.desktop.verboseLog} is true.
 */
public final class SimLog {
    private SimLog() {
    }

    /** Log levels, as Android's. */
    public static final char VERBOSE = 'V', DEBUG = 'D', INFO = 'I', WARN = 'W', ERROR = 'E', ASSERT = 'A';

    public interface Sink {
        void log(char level, String tag, String message, Throwable error);
    }

    public static final Sink STDERR = new Sink() {
        @Override
        public void log(char level, String tag, String message, Throwable error) {
            if (level != WARN && level != ERROR && level != ASSERT && !Boolean.getBoolean("kinetic.desktop.verboseLog")) {
                return;
            }
            System.err.println(level + "/" + tag + ": " + message);
            if (error != null) error.printStackTrace();
        }
    };

    private static volatile Sink sink = STDERR;

    /** Installs a sink (null restores stderr). */
    public static void install(Sink s) {
        sink = s == null ? STDERR : s;
    }

    public static Sink sink() {
        return sink;
    }

    /** Android log priorities (2 verbose to 7 assert) to a level letter. */
    public static char levelOf(int priority) {
        switch (priority) {
            case 2: return VERBOSE;
            case 3: return DEBUG;
            case 4: return INFO;
            case 5: return WARN;
            case 6: return ERROR;
            default: return ASSERT;
        }
    }

    public static void log(char level, String tag, String message, Throwable error) {
        try {
            sink.log(level, tag, message, error);
        } catch (RuntimeException ignored) {
            // a failing sink must not take the OpMode down
        }
    }
}
