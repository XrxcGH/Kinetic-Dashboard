package dalvik.system;

/** Desktop stand-in for Android's {@code DexClassLoader}; see {@link BaseDexClassLoader}. */
public class DexClassLoader extends BaseDexClassLoader {
    public DexClassLoader(String dexPath, String optimizedDirectory, String librarySearchPath, ClassLoader parent) {
        super(dexPath, null, librarySearchPath, parent);
    }
}
