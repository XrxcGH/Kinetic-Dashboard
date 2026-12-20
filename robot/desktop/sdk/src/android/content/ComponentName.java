package android.content;

/** Desktop stand-in for Android's {@code ComponentName}: a package and a class name. */
public final class ComponentName {
    private final String packageName;
    private final String className;

    public ComponentName(String pkg, String cls) {
        this.packageName = pkg;
        this.className = cls;
    }

    public ComponentName(Context pkg, Class<?> cls) { this(pkg.getPackageName(), cls.getName()); }

    public String getPackageName() { return packageName; }

    public String getClassName() { return className; }

    @Override public boolean equals(Object o) {
        return o instanceof ComponentName && ((ComponentName) o).packageName.equals(packageName)
                && ((ComponentName) o).className.equals(className);
    }

    @Override public int hashCode() { return packageName.hashCode() * 31 + className.hashCode(); }

    @Override public String toString() { return "ComponentInfo{" + packageName + "/" + className + "}"; }
}
