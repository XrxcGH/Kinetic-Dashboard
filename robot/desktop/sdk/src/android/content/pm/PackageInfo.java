package android.content.pm;

/** Desktop stand-in for Android's {@code PackageInfo}. */
public class PackageInfo {
    public String packageName;
    public String versionName;
    public int versionCode;
    public long firstInstallTime;
    public long lastUpdateTime;
    public ApplicationInfo applicationInfo;

    public long getLongVersionCode() { return versionCode; }
}
