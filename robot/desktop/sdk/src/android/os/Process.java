package android.os;

/** Desktop stand-in for Android's {@code Process}: ids of the simulator's JVM and threads. */
public class Process {
    public static final int THREAD_PRIORITY_DEFAULT = 0;
    public static final int THREAD_PRIORITY_BACKGROUND = 10;
    public static final int THREAD_PRIORITY_FOREGROUND = -2;
    public static final int THREAD_PRIORITY_DISPLAY = -4;
    public static final int THREAD_PRIORITY_URGENT_DISPLAY = -8;
    public static final int THREAD_PRIORITY_AUDIO = -16;
    public static final int THREAD_PRIORITY_URGENT_AUDIO = -19;
    /** The first application uid on Android; the simulator reports this as its own. */
    public static final int FIRST_APPLICATION_UID = 10000;

    public static int myPid() {
        String n = java.lang.management.ManagementFactory.getRuntimeMXBean().getName();
        try { return Integer.parseInt(n.substring(0, n.indexOf('@'))); } catch (RuntimeException e) { return 0; }
    }

    @SuppressWarnings("deprecation")
    public static int myTid() { return (int) Thread.currentThread().getId(); }

    public static int myUid() { return FIRST_APPLICATION_UID; }

    public static boolean isApplicationUid(int uid) { return uid >= FIRST_APPLICATION_UID; }

    /** Thread priorities are left to the JVM on the desktop. */
    public static void setThreadPriority(int priority) { }

    public static void setThreadPriority(int tid, int priority) { }
}
