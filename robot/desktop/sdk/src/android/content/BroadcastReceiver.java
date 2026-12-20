package android.content;

/** Desktop stand-in for Android's {@code BroadcastReceiver}; the desktop sends no system broadcasts. */
public abstract class BroadcastReceiver {
    public BroadcastReceiver() { }

    public abstract void onReceive(Context context, Intent intent);
}
