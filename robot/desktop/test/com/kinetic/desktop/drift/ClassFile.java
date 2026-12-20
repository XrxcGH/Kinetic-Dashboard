package com.kinetic.desktop.drift;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A minimal class-file reader for the drift test: names, access flags, superclass, interfaces, fields, methods, and
 * the classes and members the constant pool refers to. It reads bytes only, so classes whose Android dependencies
 * are missing on the desktop can still be compared.
 */
public final class ClassFile {
    public static final int ACC_PUBLIC = 0x0001;
    public static final int ACC_PRIVATE = 0x0002;
    public static final int ACC_PROTECTED = 0x0004;
    public static final int ACC_STATIC = 0x0008;
    public static final int ACC_FINAL = 0x0010;
    public static final int ACC_SYNTHETIC = 0x1000;

    /** A field or method: owner-relative name and descriptor plus access flags. */
    public static final class Member {
        public final String name;
        public final String descriptor;
        public final int access;

        Member(String name, String descriptor, int access) {
            this.name = name;
            this.descriptor = descriptor;
            this.access = access;
        }

        public String key() { return name + descriptor; }

        public boolean isPublic() { return (access & ACC_PUBLIC) != 0; }

        public boolean isProtected() { return (access & ACC_PROTECTED) != 0; }

        public boolean isPrivate() { return (access & ACC_PRIVATE) != 0; }

        public boolean isStatic() { return (access & ACC_STATIC) != 0; }

        public boolean isFinal() { return (access & ACC_FINAL) != 0; }

        public boolean isSynthetic() { return (access & ACC_SYNTHETIC) != 0; }

        /** 3 public, 2 protected, 1 package, 0 private. */
        public int visibility() { return isPublic() ? 3 : isProtected() ? 2 : isPrivate() ? 0 : 1; }

        @Override public String toString() { return name + descriptor; }
    }

    /** A member the constant pool refers to: owner class, name, and descriptor. */
    public static final class Ref {
        public final String owner;
        public final String name;
        public final String descriptor;
        public final boolean field;

        Ref(String owner, String name, String descriptor, boolean field) {
            this.owner = owner;
            this.name = name;
            this.descriptor = descriptor;
            this.field = field;
        }

        @Override public String toString() { return owner + "." + name + descriptor; }
    }

    public final String name;
    public final int access;
    public final String superName;
    public final List<String> interfaces;
    public final Map<String, Member> fields;
    public final Map<String, Member> methods;
    public final Set<String> classRefs;
    public final List<Ref> memberRefs;

    private ClassFile(String name, int access, String superName, List<String> interfaces, Map<String, Member> fields,
                      Map<String, Member> methods, Set<String> classRefs, List<Ref> memberRefs) {
        this.name = name;
        this.access = access;
        this.superName = superName;
        this.interfaces = interfaces;
        this.fields = fields;
        this.methods = methods;
        this.classRefs = classRefs;
        this.memberRefs = memberRefs;
    }

    public static ClassFile parse(byte[] bytes) throws IOException {
        DataInputStream in = new DataInputStream(new ByteArrayInputStream(bytes));
        if (in.readInt() != 0xCAFEBABE) throw new IOException("not a class file");
        in.readUnsignedShort();
        in.readUnsignedShort();
        int n = in.readUnsignedShort();
        Object[] pool = new Object[n];
        int[] tags = new int[n];
        for (int i = 1; i < n; i++) {
            int tag = in.readUnsignedByte();
            tags[i] = tag;
            switch (tag) {
                case 1: pool[i] = in.readUTF(); break;
                case 3: case 4: in.readInt(); break;
                case 5: case 6: in.readLong(); i++; break;
                case 7: case 8: case 16: case 19: case 20: pool[i] = in.readUnsignedShort(); break;
                case 9: case 10: case 11: case 12: case 17: case 18:
                    pool[i] = new int[] { in.readUnsignedShort(), in.readUnsignedShort() };
                    break;
                case 15: in.readUnsignedByte(); in.readUnsignedShort(); break;
                default: throw new IOException("bad constant pool tag " + tag);
            }
        }
        int access = in.readUnsignedShort();
        String name = className(pool, in.readUnsignedShort());
        int superIndex = in.readUnsignedShort();
        String superName = superIndex == 0 ? null : className(pool, superIndex);
        List<String> interfaces = new ArrayList<>();
        for (int i = in.readUnsignedShort(); i > 0; i--) interfaces.add(className(pool, in.readUnsignedShort()));
        Map<String, Member> fields = members(in, pool);
        Map<String, Member> methods = members(in, pool);

        Set<String> classRefs = new LinkedHashSet<>();
        List<Ref> memberRefs = new ArrayList<>();
        for (int i = 1; i < n; i++) {
            if (tags[i] == 7) {
                classRefs.add((String) pool[(Integer) pool[i]]);
            } else if (tags[i] == 9 || tags[i] == 10 || tags[i] == 11) {
                int[] r = (int[]) pool[i];
                int[] nt = (int[]) pool[r[1]];
                memberRefs.add(new Ref(className(pool, r[0]), (String) pool[nt[0]], (String) pool[nt[1]], tags[i] == 9));
            }
        }
        return new ClassFile(name, access, superName, Collections.unmodifiableList(interfaces), fields, methods,
                classRefs, memberRefs);
    }

    private static String className(Object[] pool, int index) {
        return (String) pool[(Integer) pool[index]];
    }

    private static Map<String, Member> members(DataInputStream in, Object[] pool) throws IOException {
        Map<String, Member> out = new LinkedHashMap<>();
        for (int i = in.readUnsignedShort(); i > 0; i--) {
            int access = in.readUnsignedShort();
            String name = (String) pool[in.readUnsignedShort()];
            String desc = (String) pool[in.readUnsignedShort()];
            for (int a = in.readUnsignedShort(); a > 0; a--) {
                in.readUnsignedShort();
                int len = in.readInt();
                in.skipBytes(len);
            }
            Member m = new Member(name, desc, access);
            out.put(m.key(), m);
        }
        return out;
    }
}
