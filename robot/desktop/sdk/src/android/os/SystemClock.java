package android.os;

/**
 * Desktop stand-in for Android's {@code SystemClock}, on the JVM's monotonic clock. Time starts at zero when the
 * class loads, as uptime starts at boot on a robot.
 */
public final class SystemClock {
    private static final long START_NANOS = System.nanoTime();

    private SystemClock() { }

    public static long uptimeMillis() { return (System.nanoTime() - START_NANOS) / 1_000_000L; }

    public static long elapsedRealtime() { return uptimeMillis(); }

    public static long elapsedRealtimeNanos() { return System.nanoTime() - START_NANOS; }

    public static long currentThreadTimeMillis() { return uptimeMillis(); }

    /** Sleeps, ignoring interrupts like Android's version (the interrupt flag is kept). */
    public static void sleep(long ms) {
        long end = uptimeMillis() + ms;
        boolean interrupted = false;
        for (long left = ms; left > 0; left = end - uptimeMillis()) {
            try {
                Thread.sleep(left);
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
    }

    public static boolean setCurrentTimeMillis(long millis) { return false; }
}
