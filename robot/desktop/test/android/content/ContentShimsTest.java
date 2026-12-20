package android.content;

import android.app.Activity;
import android.app.Service;
import android.os.IBinder;

import org.firstinspires.ftc.robotcore.internal.system.AppUtil;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Intents, components, broadcasts, services, and the launch activity FTC Dashboard asks about. */
public class ContentShimsTest {
    @Test public void intentsCarryComponentAndFlags() {
        Context c = AppUtil.getDefContext();
        Intent i = new Intent(c, Activity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        assertEquals(Activity.class.getName(), i.getComponent().getClassName());
        assertEquals(c.getPackageName(), i.getComponent().getPackageName());
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, i.getFlags());
        c.startActivity(i); // ignored on the desktop, must not throw
    }

    @Test public void launchActivityIsTheDesktopActivity() {
        Context c = AppUtil.getDefContext();
        Intent launch = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        assertEquals(Activity.class.getName(), launch.getComponent().getClassName());
    }

    @Test public void broadcastsAreDropped() {
        Context c = AppUtil.getDefContext();
        assertNull(c.registerReceiver(new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { }
        }, new IntentFilter(Intent.ACTION_BATTERY_CHANGED)));
    }

    @Test public void servicesConstruct() {
        Service s = new Service() {
            @Override public IBinder onBind(Intent intent) { return null; }
        };
        s.onCreate();
        assertEquals(Service.START_STICKY, s.onStartCommand(null, 0, 1));
        s.onDestroy();
        assertTrue(true);
    }
}
