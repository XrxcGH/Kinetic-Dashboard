package dalvik.system;

/**
 * Desktop stand-in for Android's {@code PathClassLoader}, the loader an app's own code runs in. Libraries that load
 * code at run time (Sloth's hot reload) subclass it; see {@link BaseDexClassLoader} for what the path names here.
 */
public class PathClassLoader extends BaseDexClassLoader {
    public PathClassLoader(String dexPath, ClassLoader parent) {
        super(dexPath, null, null, parent);
    }

    public PathClassLoader(String dexPath, String librarySearchPath, ClassLoader parent) {
        super(dexPath, null, librarySearchPath, parent);
    }
}
