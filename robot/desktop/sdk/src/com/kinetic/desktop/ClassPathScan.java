package com.kinetic.desktop;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Lists class names (dotted, nested classes included) in class folders and jars, without loading them. */
public final class ClassPathScan {
    private ClassPathScan() { }

    /** Class names in each entry of a path-separator-joined list of folders and jars; missing entries are skipped. */
    public static List<String> classNames(String path) throws IOException {
        List<String> out = new ArrayList<>();
        for (File f : DesktopEnv.entriesOf(path)) out.addAll(classNames(f));
        return out;
    }

    public static List<String> classNames(File entry) throws IOException {
        List<String> out = new ArrayList<>();
        if (entry.isDirectory()) {
            Path root = entry.toPath();
            try (Stream<Path> s = Files.walk(root)) {
                s.filter(f -> f.toString().endsWith(".class")).sorted().forEach(f -> out.add(toName(root.relativize(f).toString())));
            }
        } else if (entry.isFile()) {
            try (ZipFile z = new ZipFile(entry)) {
                for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements(); ) {
                    String n = e.nextElement().getName();
                    if (n.endsWith(".class") && !n.startsWith("META-INF/") && !n.endsWith("module-info.class")) out.add(toName(n));
                }
            }
        }
        out.removeIf(n -> n.endsWith("package-info"));
        return out;
    }

    private static String toName(String relative) {
        String n = relative.replace(File.separatorChar, '/');
        return n.substring(0, n.length() - ".class".length()).replace('/', '.');
    }
}
