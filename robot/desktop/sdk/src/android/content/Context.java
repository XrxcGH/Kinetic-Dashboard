package android.content;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.content.res.Resources;
import android.os.Looper;

import com.kinetic.desktop.DesktopEnv;
import com.kinetic.desktop.DesktopPreferences;

import java.io.File;

/**
 * Desktop stand-in for Android's {@code Context}: the members FIRST's SDK, the Kinetic library, and common FTC
 * libraries call. Every method has a desktop body; services Android would return are absent ({@code null}).
 */
public abstract class Context {
    public static final int MODE_PRIVATE = 0;
    public static final int MODE_APPEND = 0x8000;
    public static final String WIFI_SERVICE = "wifi";
    public static final String USB_SERVICE = "usb";
    public static final String SENSOR_SERVICE = "sensor";
    public static final String AUDIO_SERVICE = "audio";
    public static final String CONNECTIVITY_SERVICE = "connectivity";
    public static final String INPUT_METHOD_SERVICE = "input_method";
    public static final String LAYOUT_INFLATER_SERVICE = "layout_inflater";
    public static final String POWER_SERVICE = "power";
    public static final String ACTIVITY_SERVICE = "activity";

    private static final PackageManager PACKAGE_MANAGER = new PackageManager();
    private static final Resources RESOURCES = new Resources();
    private static final AssetManager ASSETS = new AssetManager();

    public Context getApplicationContext() { return this; }

    public PackageManager getPackageManager() { return PACKAGE_MANAGER; }

    public String getPackageName() { return DesktopEnv.PACKAGE_NAME; }

    /** On Android the APK path; on the desktop the class folders and jars a dex scan walks ({@link DesktopEnv}). */
    public String getPackageCodePath() { return DesktopEnv.packageCodePath(); }

    public ApplicationInfo getApplicationInfo() {
        ApplicationInfo i = new ApplicationInfo();
        i.packageName = getPackageName();
        i.sourceDir = getPackageCodePath();
        i.dataDir = getFilesDir().getParent();
        return i;
    }

    public AssetManager getAssets() { return ASSETS; }

    public Resources getResources() { return RESOURCES; }

    public final String getString(int resId) { return getResources().getString(resId); }

    public final String getString(int resId, Object... formatArgs) { return getResources().getString(resId, formatArgs); }

    public final CharSequence getText(int resId) { return getResources().getText(resId); }

    public SharedPreferences getSharedPreferences(String name, int mode) { return DesktopPreferences.named(name); }

    /** Android system services are not simulated. */
    public Object getSystemService(String name) { return null; }

    public Looper getMainLooper() { return Looper.getMainLooper(); }

    /** No system broadcasts on the desktop: the receiver is never called and there is no sticky intent. */
    public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter) { return null; }

    public void unregisterReceiver(BroadcastReceiver receiver) { }

    /** Broadcasts are dropped on the desktop. */
    public void sendBroadcast(Intent intent) { }

    /** The desktop has no activity stack: starting an activity is logged and ignored. */
    public void startActivity(Intent intent) {
        android.util.Log.i("Context", "startActivity ignored on the desktop: " + (intent == null ? null : intent.getComponent()));
    }

    public File getFilesDir() { return dir("files"); }

    public File getCacheDir() { return dir("cache"); }

    public File getExternalFilesDir(String type) { return type == null ? dir("external") : new File(dir("external"), type); }

    public File getDir(String name, int mode) { return dir("app_" + name); }

    private static File dir(String name) {
        File f = new File(new File(DesktopEnv.root(), "Android/data/" + DesktopEnv.PACKAGE_NAME), name);
        f.mkdirs();
        return f;
    }
}
