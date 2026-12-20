package com.kinetic.desktop;

/**
 * Where FIRST's code restarts the Robot Controller app ({@code AppUtil.restartApp}). On a robot that is the moment a
 * stuck OpMode is given up on: FIRST's stuck-code monitor has set the global error, dumped the threads, and waited a
 * second. The simulator cannot restart its own process from inside, so the host installs a {@link Handler} that reports
 * the stuck OpMode and ends the run then. With no handler installed, the request is only logged.
 */
public final class AppRestart {
    private AppRestart() {
    }

    /** The host's answer to a restart request. Called on the thread that asked (FIRST's stuck-code monitor). */
    public interface Handler {
        void restartRequested(int exitCode);
    }

    private static volatile Handler handler;

    /** Installs the host's handler (null removes it). */
    public static void install(Handler h) {
        handler = h;
    }

    public static Handler handler() {
        return handler;
    }

    /** Tells the handler; returns false when none is installed. */
    public static boolean request(int exitCode) {
        Handler h = handler;
        if (h == null) return false;
        h.restartRequested(exitCode);
        return true;
    }
}
