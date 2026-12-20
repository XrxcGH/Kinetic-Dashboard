package android.os;

/** Desktop stand-in for Android's {@code Handler}: posts runnables to a {@link Looper}'s queue. */
public class Handler {
    public interface Callback {
        boolean handleMessage(Object msg);
    }

    private final Looper looper;

    /** Uses the calling thread's looper, or the main looper when the thread has none. */
    public Handler() {
        Looper l = Looper.myLooper();
        this.looper = l != null ? l : Looper.getMainLooper();
    }

    public Handler(Looper looper) { this.looper = looper; }

    public Handler(Looper looper, Callback callback) { this(looper); }

    public final Looper getLooper() { return looper; }

    public final boolean post(Runnable r) { return looper.enqueue(r, SystemClock.uptimeMillis(), null); }

    public final boolean postDelayed(Runnable r, long delayMillis) {
        return looper.enqueue(r, SystemClock.uptimeMillis() + Math.max(0, delayMillis), null);
    }

    public final boolean postDelayed(Runnable r, Object token, long delayMillis) {
        return looper.enqueue(r, SystemClock.uptimeMillis() + Math.max(0, delayMillis), token);
    }

    public final boolean postAtTime(Runnable r, long uptimeMillis) { return looper.enqueue(r, uptimeMillis, null); }

    public final boolean postAtFrontOfQueue(Runnable r) { return looper.enqueue(r, Long.MIN_VALUE, null); }

    public final void removeCallbacks(Runnable r) { looper.remove(r, null); }

    public final void removeCallbacksAndMessages(Object token) { looper.remove(null, token); }
}
