package android.app;

import android.content.ContextWrapper;
import android.content.Intent;
import android.os.IBinder;

/**
 * Desktop stand-in for Android's {@code Service}, present so that SDK service classes load (FTC Dashboard asks the
 * Robot Controller's watchdog service which activity launches the app). The desktop starts no services.
 */
public abstract class Service extends ContextWrapper {
    public static final int START_STICKY = 1;
    public static final int START_NOT_STICKY = 2;
    public static final int START_REDELIVER_INTENT = 3;

    public Service() { super(null); }

    public void onCreate() { }

    public int onStartCommand(Intent intent, int flags, int startId) { return START_STICKY; }

    public abstract IBinder onBind(Intent intent);

    public boolean onUnbind(Intent intent) { return false; }

    public void onDestroy() { }

    public final void stopSelf() { }

    public final Application getApplication() { return null; }
}
