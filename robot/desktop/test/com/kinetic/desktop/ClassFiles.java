package com.kinetic.desktop;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * A small class-file reader for the signature-drift test: classes, their members (name, descriptor, access), nested
 * classes, their run-time class annotations, and the member references in their constant pool. Reads bytes only and never loads a class, so FIRST's
 * Android-bound classes can be read on a laptop. (Idea from the FS0 spike's SplitPackageScan.)
 */
final class ClassFiles {
    static final int PUBLIC = 0x0001, PRIVATE = 0x0002, PROTECTED = 0x0004, STATIC = 0x0008, FINAL = 0x0010,
            INTERFACE = 0x0200, ABSTRACT = 0x0400, SYNTHETIC = 0x1000, ENUM = 0x4000, BRIDGE = 0x0040;

    static final class Member {
        final String name, desc;
        final int access;
        final boolean method;

        Member(String name, String desc, int access, boolean method) {
            this.name = name;
            this.desc = desc;
            this.access = access;
            this.method = method;
        }

        String key() {
            return name + (method ? "" : ":") + desc;
        }

        boolean isPrivate() {
            return (access & PRIVATE) != 0;
        }

        boolean isPublicOrProtected() {
            return (access & (PUBLIC | PROTECTED)) != 0;
        }
    }

    static final class Ref {
        final String owner, name, desc;
        final boolean method;

        Ref(String owner, String name, String desc, boolean method) {
            this.owner = owner;
            this.name = name;
            this.desc = desc;
            this.method = method;
        }
    }

    static final class Cls {
        String name, superName;
        int access;
        final List<String> interfaces = new ArrayList<String>();
        final Map<String, Member> members = new LinkedHashMap<String, Member>();
        final List<Ref> refs = new ArrayList<Ref>();
        /** Nested classes this class declares (from InnerClasses where it is the outer class): name to access. */
        final Map<String, Integer> nested = new LinkedHashMap<String, Integer>();
        /** This class's own access as a nested class (InnerClasses), or -1. */
        int nestedAccess = -1;
        /** Class annotations a scan sees at run time (RuntimeVisibleAnnotations), each as type(name=value, ...). */
        final Set<String> annotations = new java.util.TreeSet<String>();
        String source;

        String pkg() {
            int i = name.lastIndexOf('/');
            return i < 0 ? "" : name.substring(0, i);
        }

        /** Anonymous or local (name segment after the last '$' starts with a digit). */
        boolean isAnonymousOrLocal() {
            int i = name.lastIndexOf('$');
            return i >= 0 && i + 1 < name.length() && Character.isDigit(name.charAt(i + 1));
        }

        String outerName() {
            int i = name.lastIndexOf('$');
            return i < 0 ? null : name.substring(0, i);
        }
    }

    private ClassFiles() {
    }

    /** Every class in these jars (first one wins, as on a class path). */
    static Map<String, Cls> readJars(List<File> jars) throws IOException {
        Map<String, Cls> out = new LinkedHashMap<String, Cls>();
        for (File jar : jars) {
            if (!jar.isFile()) continue;
            try (ZipFile zip = new ZipFile(jar)) {
                for (Enumeration<? extends ZipEntry> e = zip.entries(); e.hasMoreElements(); ) {
                    ZipEntry entry = e.nextElement();
                    String n = entry.getName();
                    if (!n.endsWith(".class") || n.startsWith("META-INF/") || n.endsWith("module-info.class")) continue;
                    try (InputStream in = zip.getInputStream(entry)) {
                        Cls c = parse(in);
                        c.source = jar.getName();
                        if (!out.containsKey(c.name)) out.put(c.name, c);
                    }
                }
            }
        }
        return out;
    }

    /** Every class under a class folder. */
    static Map<String, Cls> readFolder(File folder) throws IOException {
        Map<String, Cls> out = new LinkedHashMap<String, Cls>();
        List<File> files = new ArrayList<File>();
        collect(folder, files);
        for (File f : files) {
            try (InputStream in = new FileInputStream(f)) {
                Cls c = parse(in);
                c.source = folder.getName();
                out.put(c.name, c);
            }
        }
        return out;
    }

    private static void collect(File dir, List<File> out) {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) collect(f, out);
            else if (f.getName().endsWith(".class")) out.add(f);
        }
    }

    static Cls parse(InputStream raw) throws IOException {
        DataInputStream in = new DataInputStream(new BufferedInputStream(raw));
        if (in.readInt() != 0xCAFEBABE) throw new IOException("not a class file");
        in.readUnsignedShort();
        in.readUnsignedShort();
        int n = in.readUnsignedShort();
        Object[] cp = new Object[n];
        int[] tag = new int[n];
        for (int i = 1; i < n; i++) {
            int t = in.readUnsignedByte();
            tag[i] = t;
            switch (t) {
                case 1: cp[i] = in.readUTF(); break;
                case 3: cp[i] = in.readInt(); break;
                case 4: cp[i] = in.readFloat(); break;
                case 5: cp[i] = in.readLong(); i++; break;
                case 6: cp[i] = in.readDouble(); i++; break;
                case 7: case 8: case 16: case 19: case 20: cp[i] = new int[]{in.readUnsignedShort()}; break;
                case 9: case 10: case 11: case 12: case 17: case 18:
                    cp[i] = new int[]{in.readUnsignedShort(), in.readUnsignedShort()};
                    break;
                case 15: in.readUnsignedByte(); cp[i] = new int[]{in.readUnsignedShort()}; break;
                default: throw new IOException("constant pool tag " + t);
            }
        }
        Cls c = new Cls();
        c.access = in.readUnsignedShort();
        c.name = className(cp, in.readUnsignedShort());
        int sup = in.readUnsignedShort();
        c.superName = sup == 0 ? null : className(cp, sup);
        int ni = in.readUnsignedShort();
        for (int i = 0; i < ni; i++) c.interfaces.add(className(cp, in.readUnsignedShort()));
        for (int k = 0; k < 2; k++) {
            int count = in.readUnsignedShort();
            for (int i = 0; i < count; i++) {
                int access = in.readUnsignedShort();
                String name = (String) cp[in.readUnsignedShort()];
                String desc = (String) cp[in.readUnsignedShort()];
                skipAttributes(in);
                Member m = new Member(name, desc, access, k == 1);
                c.members.put(m.key(), m);
            }
        }
        int attributes = in.readUnsignedShort();
        for (int a = 0; a < attributes; a++) {
            String attr = (String) cp[in.readUnsignedShort()];
            int len = in.readInt();
            if ("InnerClasses".equals(attr)) {
                int classes = in.readUnsignedShort();
                for (int i = 0; i < classes; i++) {
                    int inner = in.readUnsignedShort();
                    int outer = in.readUnsignedShort();
                    in.readUnsignedShort();
                    int access = in.readUnsignedShort();
                    String innerName = inner == 0 ? null : className(cp, inner);
                    String outerName = outer == 0 ? null : className(cp, outer);
                    if (innerName == null) continue;
                    if (c.name.equals(outerName)) c.nested.put(innerName, access);
                    if (c.name.equals(innerName)) c.nestedAccess = access;
                }
            } else if ("RuntimeVisibleAnnotations".equals(attr)) {
                int count = in.readUnsignedShort();
                for (int i = 0; i < count; i++) c.annotations.add(annotation(in, cp));
            } else {
                in.skipBytes(len);
            }
        }
        for (int i = 1; i < n; i++) {
            if (tag[i] == 9 || tag[i] == 10 || tag[i] == 11) {
                int[] r = (int[]) cp[i];
                String owner = className(cp, r[0]);
                int[] nt = (int[]) cp[r[1]];
                c.refs.add(new Ref(owner, (String) cp[nt[0]], (String) cp[nt[1]], tag[i] != 9));
            }
        }
        return c;
    }

    /** One annotation as text: its type, then its elements in class-file order. */
    private static String annotation(DataInputStream in, Object[] cp) throws IOException {
        StringBuilder b = new StringBuilder((String) cp[in.readUnsignedShort()]).append('(');
        int pairs = in.readUnsignedShort();
        for (int i = 0; i < pairs; i++) {
            if (i > 0) b.append(", ");
            b.append((String) cp[in.readUnsignedShort()]).append('=').append(elementValue(in, cp));
        }
        return b.append(')').toString();
    }

    private static String elementValue(DataInputStream in, Object[] cp) throws IOException {
        int t = in.readUnsignedByte();
        switch (t) {
            case 'e': return cp[in.readUnsignedShort()] + "." + cp[in.readUnsignedShort()];
            case 'c': return cp[in.readUnsignedShort()] + ".class";
            case '@': return "@" + annotation(in, cp);
            case '[': {
                StringBuilder b = new StringBuilder("{");
                int n = in.readUnsignedShort();
                for (int i = 0; i < n; i++) b.append(i > 0 ? ", " : "").append(elementValue(in, cp));
                return b.append('}').toString();
            }
            case 's': return "\"" + cp[in.readUnsignedShort()] + "\"";
            default: return (char) t + ":" + cp[in.readUnsignedShort()]; // B C D F I J S Z constants
        }
    }

    private static String className(Object[] cp, int index) {
        return (String) cp[((int[]) cp[index])[0]];
    }

    private static void skipAttributes(DataInputStream in) throws IOException {
        int count = in.readUnsignedShort();
        for (int j = 0; j < count; j++) {
            in.readUnsignedShort();
            in.skipBytes(in.readInt());
        }
    }

    static Set<String> names(Map<String, Cls> classes) {
        return new HashSet<String>(classes.keySet());
    }
}
