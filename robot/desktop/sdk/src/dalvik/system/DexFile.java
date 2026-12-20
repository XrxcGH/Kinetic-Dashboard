package dalvik.system;

import com.kinetic.desktop.ClassPathScan;

import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;

/**
 * Desktop stand-in for Android's {@code DexFile}. On a robot, code that finds annotated classes (FTC Dashboard's
 * {@code @Config}, FIRST's class filters) opens the APK named by {@code Context.getPackageCodePath()} and lists its
 * classes. On the desktop that path is a list of the host's class folders and jars (see
 * {@code DesktopEnv.packageCodePath()}), a single jar or folder, or entries joined with the path separator, and
 * {@link #entries()} lists the classes in all of them.
 */
public final class DexFile {
    private final String fileName;
    private final List<String> classNames;

    public DexFile(String fileName) throws IOException {
        this.fileName = fileName;
        this.classNames = ClassPathScan.classNames(fileName);
    }

    public DexFile(File file) throws IOException { this(file.getPath()); }

    public Enumeration<String> entries() { return Collections.enumeration(classNames); }

    public String getName() { return fileName; }

    public Class<?> loadClass(String name, ClassLoader loader) {
        try {
            return Class.forName(name.replace('/', '.'), false, loader);
        } catch (ClassNotFoundException | LinkageError e) {
            return null;
        }
    }

    public void close() throws IOException { }
}
