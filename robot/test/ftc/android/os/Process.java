package android.os;

/** Stands in for android.jar's class, whose methods only throw: the SDK's ThreadPool notes the id of each thread. */
public final class Process {
    public static int myTid() {
        return (int) Thread.currentThread().getId();
    }

    private Process() {
    }
}