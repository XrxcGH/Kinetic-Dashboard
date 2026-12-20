package android.os;

import java.util.PriorityQueue;

/**
 * Desktop stand-in for Android's {@code Looper}: a per-thread queue of timed runnables. The main looper runs on its own
 * daemon thread ("main"), started on first use; other threads get one through {@link #prepare()} and {@link #loop()}.
 */
public final class Looper {
    private static final ThreadLocal<Looper> CURRENT = new ThreadLocal<>();
    private static Looper main;

    final PriorityQueue<Message> queue = new PriorityQueue<>();
    private Thread thread;
    private boolean quitting;
    private long sequence;

    static final class Message implements Comparable<Message> {
        final long when;
        final long seq;
        final Runnable r;
        final Object token;

        Message(long when, long seq, Runnable r, Object token) { this.when = when; this.seq = seq; this.r = r; this.token = token; }

        @Override public int compareTo(Message o) {
            int c = Long.compare(when, o.when);
            return c != 0 ? c : Long.compare(seq, o.seq);
        }
    }

    private Looper() { }

    public static void prepare() {
        if (CURRENT.get() != null) throw new RuntimeException("Only one Looper may be created per thread");
        Looper l = new Looper();
        l.thread = Thread.currentThread();
        CURRENT.set(l);
    }

    public static void prepareMainLooper() { getMainLooper(); }

    public static synchronized Looper getMainLooper() {
        if (main == null) {
            Looper l = new Looper();
            Thread t = new Thread(() -> {
                CURRENT.set(l);
                loop();
            }, "main");
            t.setDaemon(true);
            l.thread = t;
            main = l;
            t.start();
        }
        return main;
    }

    public static Looper myLooper() { return CURRENT.get(); }

    /** Runs this thread's queue until {@link #quit()}. */
    public static void loop() {
        Looper l = CURRENT.get();
        if (l == null) throw new RuntimeException("No Looper; Looper.prepare() wasn't called on this thread.");
        while (true) {
            Message m;
            synchronized (l) {
                while (true) {
                    if (l.quitting) return;
                    Message head = l.queue.peek();
                    long now = SystemClock.uptimeMillis();
                    if (head != null && head.when <= now) { m = l.queue.poll(); break; }
                    try {
                        l.wait(head == null ? 0 : Math.max(1, head.when - now));
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
            m.r.run();
        }
    }

    public Thread getThread() { return thread; }

    public boolean isCurrentThread() { return Thread.currentThread() == thread; }

    public synchronized void quit() { quitting = true; queue.clear(); notifyAll(); }

    public void quitSafely() { quit(); }

    synchronized boolean enqueue(Runnable r, long when, Object token) {
        if (quitting) return false;
        queue.add(new Message(when, sequence++, r, token));
        notifyAll();
        return true;
    }

    synchronized void remove(Runnable r, Object token) {
        queue.removeIf(m -> (r == null || m.r == r) && (token == null || m.token == token));
    }
}
