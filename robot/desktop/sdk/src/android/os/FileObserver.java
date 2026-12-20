package android.os;

/**
 * Desktop stand-in for Android's {@code FileObserver}. Watching starts and stops as asked but reports no events: on a
 * robot these watch for code uploaded over Wi-Fi (Sloth's hot reload, OnBot Java), which the simulator does not
 * receive. A restart of the simulated robot picks up new code instead.
 */
public abstract class FileObserver {
    public static final int ACCESS = 0x00000001;
    public static final int MODIFY = 0x00000002;
    public static final int ATTRIB = 0x00000004;
    public static final int CLOSE_WRITE = 0x00000008;
    public static final int CLOSE_NOWRITE = 0x00000010;
    public static final int OPEN = 0x00000020;
    public static final int MOVED_FROM = 0x00000040;
    public static final int MOVED_TO = 0x00000080;
    public static final int CREATE = 0x00000100;
    public static final int DELETE = 0x00000200;
    public static final int DELETE_SELF = 0x00000400;
    public static final int MOVE_SELF = 0x00000800;
    public static final int ALL_EVENTS = ACCESS | MODIFY | ATTRIB | CLOSE_WRITE | CLOSE_NOWRITE | OPEN
            | MOVED_FROM | MOVED_TO | DELETE | CREATE | DELETE_SELF | MOVE_SELF;

    private final String path;
    private final int mask;
    private volatile boolean watching;

    public FileObserver(String path) { this(path, ALL_EVENTS); }

    public FileObserver(String path, int mask) {
        this.path = path;
        this.mask = mask;
    }

    @Override protected void finalize() { stopWatching(); }

    public void startWatching() { watching = true; }

    public void stopWatching() { watching = false; }

    /** Whether watching is on (desktop only, for tests). */
    public boolean isWatching() { return watching; }

    public abstract void onEvent(int event, String path);
}
