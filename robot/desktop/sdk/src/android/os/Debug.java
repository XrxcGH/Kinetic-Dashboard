package android.os;

import java.lang.management.ManagementFactory;

/** Desktop stand-in for Android's {@code Debug}: a debugger is connected when the JVM runs with a JDWP agent. */
public final class Debug {
    private static final boolean JDWP = detect();

    private Debug() { }

    private static boolean detect() {
        try {
            for (String a : ManagementFactory.getRuntimeMXBean().getInputArguments()) {
                if (a.contains("jdwp")) return true;
            }
        } catch (RuntimeException | LinkageError e) {
            // no management support: assume no debugger
        }
        return false;
    }

    public static boolean isDebuggerConnected() { return JDWP; }

    public static boolean waitingForDebugger() { return false; }

    /** The JVM's used heap stands in for the native heap. */
    public static long getNativeHeapAllocatedSize() {
        Runtime r = Runtime.getRuntime();
        return r.totalMemory() - r.freeMemory();
    }
}
