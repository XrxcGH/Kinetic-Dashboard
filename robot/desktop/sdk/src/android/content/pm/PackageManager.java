package android.content.pm;

import com.kinetic.desktop.DesktopEnv;

/** Desktop stand-in for Android's {@code PackageManager}: only the Robot Controller app is installed. */
public class PackageManager {
    public static final int GET_META_DATA = 0x80;
    public static final int GET_ACTIVITIES = 0x1;

    public static class NameNotFoundException extends Exception {
        public NameNotFoundException() { }

        public NameNotFoundException(String name) { super(name); }
    }

    public PackageInfo getPackageInfo(String packageName, int flags) throws NameNotFoundException {
        if (!DesktopEnv.PACKAGE_NAME.equals(packageName)) throw new NameNotFoundException(packageName);
        PackageInfo p = new PackageInfo();
        p.packageName = packageName;
        p.versionName = DesktopEnv.APP_VERSION;
        p.applicationInfo = getApplicationInfo(packageName, flags);
        // the code path's time stands for the install time, so a TeamCode rebuild is a new install (Sloth reads it)
        p.firstInstallTime = p.lastUpdateTime = DesktopEnv.packageUpdateTime();
        return p;
    }

    public ApplicationInfo getApplicationInfo(String packageName, int flags) throws NameNotFoundException {
        if (!DesktopEnv.PACKAGE_NAME.equals(packageName)) throw new NameNotFoundException(packageName);
        ApplicationInfo i = new ApplicationInfo();
        i.packageName = packageName;
        i.sourceDir = DesktopEnv.packageCodePath();
        return i;
    }

    /**
     * The intent that launches the app: on the desktop the launch activity is the simulator's root activity
     * ({@code android.app.Activity}), so FIRST's "is this the launch activity" checks pass for it.
     */
    public android.content.Intent getLaunchIntentForPackage(String packageName) {
        return new android.content.Intent(android.content.Intent.ACTION_MAIN)
                .setComponent(new android.content.ComponentName(packageName, android.app.Activity.class.getName()));
    }
}
