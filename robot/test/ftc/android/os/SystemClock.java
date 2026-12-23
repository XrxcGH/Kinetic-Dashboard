package android.os;

/** Stands in for android.jar's class, whose methods only throw: a Gamepad stamps itself with this. */
public final class SystemClock {
    public static long uptimeMillis() {
        return System.nanoTime() / 1000000L;
    }

    private SystemClock() {
    }
}
