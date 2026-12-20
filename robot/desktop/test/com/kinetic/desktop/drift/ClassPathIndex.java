package com.kinetic.desktop.drift;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Where each class on the test class path comes from: the desktop SDK's class folder, or the real jars. A class
 * found in both is a replacement; the drift test compares the two copies.
 */
public final class ClassPathIndex {
    /** Class name (internal form) to the jar that holds it, first jar wins as on the class path. */
    public final Map<String, File> jarClasses = new LinkedHashMap<>();
    /** Class name to its file in the desktop SDK folder. */
    public final Map<String, File> desktopClasses = new LinkedHashMap<>();
    public final List<File> jars = new ArrayList<>();

    public ClassPathIndex(File desktopDir, List<File> classPath) throws IOException {
        Path root = desktopDir.toPath();
        try (Stream<Path> s = Files.walk(root)) {
            s.filter(p -> p.toString().endsWith(".class")).forEach(p -> {
                String rel = root.relativize(p).toString().replace(File.separatorChar, '/');
                desktopClasses.put(rel.substring(0, rel.length() - 6), p.toFile());
            });
        }
        for (File f : classPath) {
            if (!f.isFile() || !f.getName().endsWith(".jar")) continue;
            jars.add(f);
            try (ZipFile z = new ZipFile(f)) {
                Enumeration<? extends ZipEntry> e = z.entries();
                while (e.hasMoreElements()) {
                    String n = e.nextElement().getName();
                    if (n.endsWith(".class") && !n.startsWith("META-INF/")) jarClasses.putIfAbsent(n.substring(0, n.length() - 6), f);
                }
            }
        }
    }

    /** The class path of this JVM, split. */
    public static List<File> jvmClassPath() {
        List<File> out = new ArrayList<>();
        for (String p : System.getProperty("java.class.path").split(File.pathSeparator)) {
            if (!p.isEmpty()) out.add(new File(p));
        }
        return out;
    }

    /** Desktop classes that also exist in a real jar. */
    public List<String> replacedClasses() {
        List<String> out = new ArrayList<>();
        for (String n : desktopClasses.keySet()) if (jarClasses.containsKey(n)) out.add(n);
        return out;
    }

    public ClassFile desktop(String name) throws IOException {
        File f = desktopClasses.get(name);
        return f == null ? null : ClassFile.parse(Files.readAllBytes(f.toPath()));
    }

    public ClassFile real(String name) throws IOException {
        File jar = jarClasses.get(name);
        if (jar == null) return null;
        try (ZipFile z = new ZipFile(jar)) {
            return ClassFile.parse(read(z, z.getEntry(name + ".class")));
        }
    }

    /** Every class file of one jar, parsed. */
    public static List<ClassFile> classesOf(File jar) throws IOException {
        List<ClassFile> out = new ArrayList<>();
        try (ZipFile z = new ZipFile(jar)) {
            Enumeration<? extends ZipEntry> e = z.entries();
            while (e.hasMoreElements()) {
                ZipEntry ze = e.nextElement();
                if (!ze.getName().endsWith(".class") || ze.getName().startsWith("META-INF/")) continue;
                try {
                    out.add(ClassFile.parse(read(z, ze)));
                } catch (IOException bad) {
                    // not a class file this reader knows (none in the SDK jars today)
                }
            }
        }
        return out;
    }

    private static byte[] read(ZipFile z, ZipEntry e) throws IOException {
        try (InputStream in = z.getInputStream(e)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }
}
