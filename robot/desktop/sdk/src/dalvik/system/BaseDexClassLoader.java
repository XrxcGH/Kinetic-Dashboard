package dalvik.system;

import com.kinetic.desktop.DesktopEnv;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.jar.JarFile;
import java.util.zip.ZipEntry;

/**
 * Desktop stand-in for Android's {@code BaseDexClassLoader}. On a robot the path names dex files; on the desktop it
 * names class folders and jars (a code path list file, one entry, or entries joined with the path separator), and
 * classes are defined from them by this loader. Parent-first, as on Android.
 */
public class BaseDexClassLoader extends ClassLoader {
    private final String dexPath;
    private final List<File> entries;

    public BaseDexClassLoader(String dexPath, File optimizedDirectory, String librarySearchPath, ClassLoader parent) {
        super(parent);
        this.dexPath = dexPath;
        List<File> e;
        try {
            e = DesktopEnv.entriesOf(dexPath);
        } catch (IOException ex) {
            e = Collections.emptyList();
        }
        this.entries = e;
    }

    @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
        byte[] bytes = read(name.replace('.', '/') + ".class");
        if (bytes == null) throw new ClassNotFoundException("Didn't find class \"" + name + "\" on path: " + dexPath);
        return defineClass(name, bytes, 0, bytes.length);
    }

    @Override protected URL findResource(String name) {
        for (File f : entries) {
            URL u = url(f, name);
            if (u != null) return u;
        }
        return null;
    }

    @Override protected Enumeration<URL> findResources(String name) {
        List<URL> out = new ArrayList<>();
        for (File f : entries) {
            URL u = url(f, name);
            if (u != null) out.add(u);
        }
        return Collections.enumeration(out);
    }

    /** The desktop loads no native libraries this way. */
    public String findLibrary(String name) { return null; }

    @Override public String toString() { return getClass().getName() + "[" + dexPath + "]"; }

    private byte[] read(String path) {
        for (File f : entries) {
            try {
                if (f.isDirectory()) {
                    File c = new File(f, path);
                    if (c.isFile()) return Files.readAllBytes(c.toPath());
                } else if (f.isFile()) {
                    try (JarFile jar = new JarFile(f)) {
                        ZipEntry e = jar.getEntry(path);
                        if (e != null) {
                            try (InputStream in = jar.getInputStream(e)) {
                                ByteArrayOutputStream b = new ByteArrayOutputStream();
                                byte[] buf = new byte[8192];
                                for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
                                return b.toByteArray();
                            }
                        }
                    }
                }
            } catch (IOException ignored) {
                // an unreadable entry is skipped, as a bad dex file is on a robot
            }
        }
        return null;
    }

    private static URL url(File f, String name) {
        try {
            if (f.isDirectory()) {
                File c = new File(f, name);
                return c.exists() ? c.toURI().toURL() : null;
            }
            if (f.isFile()) {
                try (JarFile jar = new JarFile(f)) {
                    return jar.getEntry(name) == null ? null : new URL("jar:" + f.toURI().toURL() + "!/" + name);
                }
            }
        } catch (MalformedURLException e) {
            return null;
        } catch (IOException e) {
            return null;
        }
        return null;
    }
}
