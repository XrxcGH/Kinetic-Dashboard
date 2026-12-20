package com.kinetic.desktop;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Where the desktop SDK finds what a Robot Controller keeps on its phone or Control Hub: the storage root (the robot's
 * {@code /sdcard}), the app assets, the active robot configuration, and the compiled code that a dex scan would walk.
 * The host sets these as system properties before it loads any SDK class (AppUtil reads the root once).
 *
 * <ul>
 *   <li>{@code kinetic.desktop.root}: storage root; default {@code build/sdcard} under the working folder</li>
 *   <li>{@code kinetic.desktop.assets}: the app's assets folder (TeamCode/src/main/assets); default none</li>
 *   <li>{@code kinetic.desktop.config}: the active configuration XML file; default none</li>
 *   <li>{@code kinetic.desktop.codePath}: class folders and jars a dex scan walks, separated by the path separator;
 *   default none</li>
 *   <li>{@code kinetic.desktop.values}: Android resources (library AARs, {@code res} folders, or {@code values.xml}
 *   files), separated by the path separator, so strings and XML resources read as on a robot; default none</li>
 * </ul>
 */
public final class DesktopEnv {
    public static final String ROOT = "kinetic.desktop.root";
    public static final String ASSETS = "kinetic.desktop.assets";
    public static final String CONFIG = "kinetic.desktop.config";
    public static final String CODE_PATH = "kinetic.desktop.codePath";
    public static final String VALUES = "kinetic.desktop.values";

    /** The Robot Controller app's package name, as on a robot. */
    public static final String PACKAGE_NAME = "com.qualcomm.ftcrobotcontroller";
    /** Version name the desktop reports where the RC app reports its own. */
    public static final String APP_VERSION = "desktop-sim";

    private DesktopEnv() { }

    public static File root() {
        return new File(System.getProperty(ROOT, "build" + File.separator + "sdcard"));
    }

    /** The assets folder, or null when the host gave none. */
    public static File assets() {
        String a = System.getProperty(ASSETS);
        return a == null || a.isEmpty() ? null : new File(a);
    }

    /** The active configuration XML, or null when the host gave none. */
    public static File config() {
        String c = System.getProperty(CONFIG);
        return c == null || c.isEmpty() ? null : new File(c);
    }

    /** The code path as the host gave it (entries joined with the path separator). */
    public static String codePath() {
        return System.getProperty(CODE_PATH, "");
    }

    /** Suffix of the file that lists the code path, one entry per line (see {@link #packageCodePath()}). */
    public static final String CODE_PATH_LIST_SUFFIX = ".classpath";

    /**
     * The one file that stands for the app's APK, for {@code Context.getPackageCodePath()}. Libraries treat that path
     * as a single file (Sloth hashes it to notice a new app, and compares its uploads with the app's update time), so
     * when the code path has more than one entry, or a folder, this is a list file under the storage root naming every
     * entry, followed by a {@code #} line that fingerprints what the entries hold (each file's size and time, and each
     * folder's file count, total size, and newest time). A TeamCode rebuild changes the fingerprint, so the file's
     * contents and time change as an APK's do on a new install; {@code DexFile} reads the entries back. Empty when the
     * host gave no code path.
     */
    public static String packageCodePath() {
        List<File> entries = codePathEntries();
        if (entries.isEmpty()) return "";
        if (entries.size() == 1 && entries.get(0).isFile()) return entries.get(0).getPath();
        File list = new File(root(), "kinetic-code-path" + CODE_PATH_LIST_SUFFIX);
        StringBuilder b = new StringBuilder();
        for (File f : entries) b.append(f.getAbsolutePath()).append('\n');
        b.append(FINGERPRINT_PREFIX).append(fingerprint(entries)).append('\n');
        try {
            String want = b.toString();
            byte[] have = list.isFile() ? java.nio.file.Files.readAllBytes(list.toPath()) : null;
            if (have == null || !new String(have, java.nio.charset.StandardCharsets.UTF_8).equals(want)) {
                File parent = list.getAbsoluteFile().getParentFile();
                if (parent != null) parent.mkdirs();
                java.nio.file.Files.write(list.toPath(), want.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            }
        } catch (java.io.IOException e) {
            throw new IllegalStateException("could not write the code path list " + list, e);
        }
        return list.getPath();
    }

    /** Starts the list file's fingerprint line; {@link #entriesOf} skips it. */
    static final String FINGERPRINT_PREFIX = "# build ";

    /**
     * When the app was last "installed", for {@code PackageInfo.lastUpdateTime}: the time of the file that stands for
     * the APK ({@link #packageCodePath()}), which changes when the code does; 0 when the host gave no code path.
     */
    public static long packageUpdateTime() {
        String p = packageCodePath();
        return p.isEmpty() ? 0L : new File(p).lastModified();
    }

    /** What the code path entries hold, as one hex number: a rebuild of any class folder or jar changes it. */
    static String fingerprint(List<File> entries) {
        long h = 1125899906842597L;
        for (File f : entries) {
            long[] s = new long[3]; // files, bytes, newest time
            stat(f, s, 0);
            h = 31 * h + f.getAbsolutePath().hashCode();
            for (long v : s) h = 31 * h + v;
        }
        return Long.toHexString(h);
    }

    private static void stat(File f, long[] s, int depth) {
        if (f.isFile()) {
            s[0]++;
            s[1] += f.length();
            s[2] = Math.max(s[2], f.lastModified());
            return;
        }
        File[] kids = depth < 64 ? f.listFiles() : null;
        if (kids == null) return;
        for (File k : kids) stat(k, s, depth + 1);
    }

    /**
     * The entries a code path names: the lines of a {@link #CODE_PATH_LIST_SUFFIX} list file (but its {@code #}
     * fingerprint line), or the path split on the path separator.
     */
    public static List<File> entriesOf(String path) throws java.io.IOException {
        if (path == null || path.isEmpty()) return Collections.emptyList();
        if (path.endsWith(CODE_PATH_LIST_SUFFIX)) {
            List<File> l = new ArrayList<>();
            for (String line : java.nio.file.Files.readAllLines(new File(path).toPath(), java.nio.charset.StandardCharsets.UTF_8)) {
                if (!line.trim().isEmpty() && !line.startsWith("#")) l.add(new File(line.trim()));
            }
            return l;
        }
        return split(path);
    }

    /** The code path split into its entries (class folders and jars). */
    public static List<File> codePathEntries() {
        return split(codePath());
    }

    /** The resource value sources (AARs and values.xml files), in priority order: the first definition of a name wins. */
    public static List<File> valuesEntries() {
        return split(System.getProperty(VALUES, ""));
    }

    private static List<File> split(String p) {
        if (p.isEmpty()) return Collections.emptyList();
        List<File> l = new ArrayList<>();
        for (String s : p.split(File.pathSeparator)) if (!s.isEmpty()) l.add(new File(s));
        return l;
    }
}
