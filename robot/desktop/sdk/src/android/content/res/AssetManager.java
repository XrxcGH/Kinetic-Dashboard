package android.content.res;

import com.kinetic.desktop.DesktopEnv;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;

/** Desktop stand-in for Android's {@code AssetManager}: assets come from the folder in {@link DesktopEnv#assets()}. */
public final class AssetManager {
    public static final int ACCESS_UNKNOWN = 0;
    public static final int ACCESS_RANDOM = 1;
    public static final int ACCESS_STREAMING = 2;
    public static final int ACCESS_BUFFER = 3;

    public String[] list(String path) throws IOException {
        File r = DesktopEnv.assets();
        if (r == null) return new String[0];
        String[] l = new File(r, path).list();
        if (l == null) return new String[0];
        java.util.Arrays.sort(l);
        return l;
    }

    public InputStream open(String fileName) throws IOException {
        File r = DesktopEnv.assets();
        File f = r == null ? null : new File(r, fileName);
        if (f == null || !f.isFile()) throw new FileNotFoundException(fileName);
        return new FileInputStream(f);
    }

    public InputStream open(String fileName, int accessMode) throws IOException { return open(fileName); }

    public void close() { }
}
