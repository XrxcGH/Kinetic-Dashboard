package com.kinetic.desktop;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.BeforeClass;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Signature drift: every desktop SDK class that shadows one of FIRST's (same name) must look like FIRST's class to the
 * code that runs against it. Compared from class-file bytes (nothing is loaded), against the SDK jars the build took
 * from the Gradle cache:
 * <ul>
 * <li>the same kind of class, superclass, and interfaces, and every public or protected named nested class;</li>
 * <li>the same run-time class annotations (FIRST's scans read them: {@code @DeviceProperties}, {@code @I2cDeviceType},
 * and the like);</li>
 * <li>every public and protected member, with the same descriptor, static-ness, and no narrower access; a method or
 * field the SDK leaves overridable or writable must stay so;</li>
 * <li>every non-public member that a kept SDK class (or a library jar from {@code KINETIC_DESKTOP_LIB_JARS}) reaches by
 * bytecode, plus the reflection-only members listed in {@code drift-rules.txt};</li>
 * <li>no public or protected member the SDK lacks (a team's OpMode could collide with it), unless listed.</li>
 * </ul>
 * Run through robot/desktop/build.ps1 or build.sh, which pass the class folder and jars as system properties.
 */
public class SignatureDriftTest {
    private static Map<String, ClassFiles.Cls> sdk;
    private static Map<String, ClassFiles.Cls> desktop;
    private static Map<String, ClassFiles.Cls> libs;
    private static final Set<String> skipRefsFrom = new TreeSet<String>();
    private static final Map<String, Set<String>> reachRules = new TreeMap<String, Set<String>>();
    private static final Map<String, Set<String>> extraRules = new TreeMap<String, Set<String>>();

    @BeforeClass
    public static void read() throws IOException {
        String classes = System.getProperty("kinetic.desktop.sdkClasses");
        String jars = System.getProperty("kinetic.desktop.sdkJars");
        if (classes == null || jars == null) {
            fail("Run this through robot/desktop/build.ps1 or build.sh (they pass the desktop SDK classes and FTC SDK jars)");
        }
        sdk = ClassFiles.readJars(files(jars));
        desktop = ClassFiles.readFolder(new File(classes));
        String libJars = System.getProperty("kinetic.desktop.libJars", "");
        libs = libJars.trim().isEmpty() ? new LinkedHashMap<String, ClassFiles.Cls>() : ClassFiles.readJars(files(libJars));
        File rules = new File(System.getProperty("kinetic.desktop.testDir", "."), "com/kinetic/desktop/drift-rules.txt");
        if (rules.isFile()) {
            for (String line : Files.readAllLines(rules.toPath(), StandardCharsets.UTF_8)) {
                line = line.trim();
                if (line.isEmpty() || line.startsWith("#")) continue;
                String[] f = line.split("\\s+");
                if (f[0].equals("skip-refs") && f.length == 2) skipRefsFrom.add(f[1].replace('.', '/'));
                else if (f[0].equals("reach") && f.length == 3) rule(reachRules, f[1], f[2]);
                else if (f[0].equals("extra") && f.length == 3) rule(extraRules, f[1], f[2]);
                else fail("drift-rules.txt: cannot read \"" + line + "\"");
            }
        }
    }

    private static void rule(Map<String, Set<String>> rules, String cls, String member) {
        String k = cls.replace('.', '/');
        if (!rules.containsKey(k)) rules.put(k, new TreeSet<String>());
        rules.get(k).add(member);
    }

    private static List<File> files(String pathList) {
        List<File> out = new ArrayList<File>();
        for (String p : pathList.split(File.pathSeparator)) if (!p.trim().isEmpty()) out.add(new File(p.trim()));
        return out;
    }

    /** The stand-ins: desktop classes that shadow an SDK class (anonymous and local classes aside). */
    private static Map<String, ClassFiles.Cls> standIns() {
        Map<String, ClassFiles.Cls> out = new TreeMap<String, ClassFiles.Cls>();
        for (ClassFiles.Cls c : desktop.values()) {
            if (c.isAnonymousOrLocal()) continue;
            if (sdk.containsKey(c.name)) out.put(c.name, c);
        }
        return out;
    }

    @Test
    public void standInsMatchTheSdk() {
        Map<String, ClassFiles.Cls> standIns = standIns();
        assertTrue("no desktop SDK class shadows an FTC SDK class; is the build passing the right folder?", !standIns.isEmpty());
        Map<String, Map<String, String>> reached = reachedNonPublic(standIns.keySet());
        List<String> problems = new ArrayList<String>();
        int members = 0, reachedCount = 0;
        for (ClassFiles.Cls r : standIns.values()) {
            ClassFiles.Cls s = sdk.get(r.name);
            String where = r.name.replace('/', '.');
            compareClass(where, s, r, problems);
            Map<String, String> required = new LinkedHashMap<String, String>();
            for (ClassFiles.Member m : s.members.values()) {
                if (m.name.equals("<clinit>") || (m.access & ClassFiles.SYNTHETIC) != 0) continue;
                if (m.isPublicOrProtected()) required.put(m.key(), "SDK API");
            }
            Map<String, String> r2 = reached.get(r.name);
            if (r2 != null) {
                for (Map.Entry<String, String> e : r2.entrySet()) {
                    if (!required.containsKey(e.getKey())) reachedCount++;
                    if (!required.containsKey(e.getKey())) required.put(e.getKey(), "reached by " + e.getValue());
                }
            }
            Set<String> reachRule = reachRules.get(r.name);
            if (reachRule != null) {
                for (String spec : reachRule) {
                    boolean any = false;
                    for (ClassFiles.Member m : s.members.values()) {
                        if (m.name.equals(spec) || m.key().equals(spec)) {
                            any = true;
                            if (!required.containsKey(m.key())) reachedCount++;
                            required.put(m.key(), "reached by reflection (drift-rules.txt)");
                        }
                    }
                    if (!any) problems.add(where + ": drift-rules.txt names " + spec + ", which FTC SDK's class does not have");
                }
            }
            for (Map.Entry<String, String> e : required.entrySet()) {
                members++;
                ClassFiles.Member sm = s.members.get(e.getKey());
                ClassFiles.Member rm = r.members.get(e.getKey());
                if (rm == null) {
                    problems.add(where + ": missing " + describe(sm) + " (" + e.getValue() + ")");
                    continue;
                }
                compareMember(where, s, sm, rm, problems);
            }
            Set<String> extras = extraRules.get(r.name);
            for (ClassFiles.Member m : r.members.values()) {
                if (!m.isPublicOrProtected() || (m.access & ClassFiles.SYNTHETIC) != 0 || m.name.equals("<clinit>")) continue;
                if (s.members.containsKey(m.key())) continue;
                if (extras != null && (extras.contains(m.name) || extras.contains(m.key()))) continue;
                problems.add(where + ": adds " + describe(m) + ", which FTC SDK's class does not have");
            }
        }
        System.out.println("drift: " + standIns.size() + " stand-ins checked against FTC SDK "
                + System.getProperty("kinetic.desktop.sdkVersion", "?") + " (" + members + " members, " + reachedCount
                + " reached non-public), " + problems.size() + " problems");
        if (!problems.isEmpty()) {
            StringBuilder b = new StringBuilder("Desktop SDK drifts from the FTC SDK:");
            for (String p : problems) b.append("\n  ").append(p);
            fail(b.toString());
        }
    }

    private static void compareClass(String where, ClassFiles.Cls s, ClassFiles.Cls r, List<String> problems) {
        int kinds = ClassFiles.INTERFACE | ClassFiles.ABSTRACT | ClassFiles.ENUM | 0x2000;
        if ((s.access & kinds) != (r.access & kinds)) {
            problems.add(where + ": class kind differs (SDK " + Integer.toHexString(s.access & kinds) + ", desktop "
                    + Integer.toHexString(r.access & kinds) + ")");
        }
        int sAccess = s.nestedAccess >= 0 ? s.nestedAccess : s.access;
        int rAccess = r.nestedAccess >= 0 ? r.nestedAccess : r.access;
        if (narrower(sAccess, rAccess)) problems.add(where + ": class access is narrower than the SDK's");
        if ((sAccess & ClassFiles.STATIC) != (rAccess & ClassFiles.STATIC)) {
            problems.add(where + ": nested class must be " + ((sAccess & ClassFiles.STATIC) != 0 ? "static" : "an inner (non-static) class"));
        }
        if ((r.access & ClassFiles.FINAL) != 0 && (s.access & ClassFiles.FINAL) == 0) {
            problems.add(where + ": class is final but the SDK's is not");
        }
        if (s.superName != null && !s.superName.equals(r.superName)) {
            problems.add(where + ": superclass " + dots(r.superName) + " should be " + dots(s.superName));
        }
        for (String i : s.interfaces) {
            if (!r.interfaces.contains(i)) problems.add(where + ": does not implement " + dots(i));
        }
        for (String a : s.annotations) {
            if (!r.annotations.contains(a)) problems.add(where + ": missing class annotation " + a);
        }
        for (String a : r.annotations) {
            if (!s.annotations.contains(a)) problems.add(where + ": adds class annotation " + a + ", which the SDK's class does not have");
        }
        for (Map.Entry<String, Integer> n : s.nested.entrySet()) {
            String nested = n.getKey();
            if (!nested.startsWith(s.name + "$")) continue;
            ClassFiles.Cls probe = new ClassFiles.Cls();
            probe.name = nested;
            if (probe.isAnonymousOrLocal()) continue;
            if ((n.getValue() & (ClassFiles.PUBLIC | ClassFiles.PROTECTED)) == 0) continue;
            if (!r.nested.containsKey(nested)) {
                problems.add(where + ": does not declare nested class " + dots(nested.substring(nested.lastIndexOf('/') + 1))
                        + " (code compiled against the desktop SDK could not name it)");
            }
        }
    }

    private static void compareMember(String where, ClassFiles.Cls s, ClassFiles.Member sm, ClassFiles.Member rm,
                                      List<String> problems) {
        String what = describe(sm);
        if ((sm.access & ClassFiles.STATIC) != (rm.access & ClassFiles.STATIC)) problems.add(where + ": " + what + " static-ness differs");
        if (narrower(sm.access, rm.access)) problems.add(where + ": " + what + " has narrower access than the SDK's");
        boolean classFinal = (s.access & ClassFiles.FINAL) != 0;
        if (sm.method) {
            if (!classFinal && (rm.access & ClassFiles.FINAL) != 0 && (sm.access & ClassFiles.FINAL) == 0
                    && (sm.access & ClassFiles.STATIC) == 0 && !sm.name.equals("<init>")) {
                problems.add(where + ": " + what + " is final but the SDK's can be overridden");
            }
            if ((rm.access & ClassFiles.ABSTRACT) != 0 && (sm.access & ClassFiles.ABSTRACT) == 0) {
                problems.add(where + ": " + what + " is abstract but the SDK's has a body");
            }
        } else if ((rm.access & ClassFiles.FINAL) != 0 && (sm.access & ClassFiles.FINAL) == 0) {
            problems.add(where + ": " + what + " is final but the SDK's can be assigned");
        }
    }

    /** public 3 > protected 2 > package 1 > private 0. */
    private static int level(int access) {
        if ((access & ClassFiles.PUBLIC) != 0) return 3;
        if ((access & ClassFiles.PROTECTED) != 0) return 2;
        if ((access & ClassFiles.PRIVATE) != 0) return 0;
        return 1;
    }

    private static boolean narrower(int sdkAccess, int desktopAccess) {
        return level(desktopAccess) < level(sdkAccess);
    }

    /**
     * Non-public members of the stand-ins (by declaring class) that a class which still loads from FIRST's jars, or a
     * library, reaches by bytecode. Classes nested inside a stand-in that the desktop SDK does not redeclare are left
     * out: anonymous, local, and private or package nested classes are reachable only from the replaced class's own
     * code, and a public or protected one that is not redeclared is reported on its own.
     */
    private static Map<String, Map<String, String>> reachedNonPublic(Set<String> standIns) {
        Map<String, Map<String, String>> out = new TreeMap<String, Map<String, String>>();
        List<ClassFiles.Cls> kept = new ArrayList<ClassFiles.Cls>();
        for (ClassFiles.Cls k : sdk.values()) if (!desktop.containsKey(k.name)) kept.add(k);
        kept.addAll(libs.values());
        Set<String> seen = new HashSet<String>();
        for (ClassFiles.Cls k : kept) {
            if (skipped(k.name) || insideStandIn(k, standIns)) continue;
            for (ClassFiles.Ref ref : k.refs) {
                if (!standIns.contains(ref.owner)) continue;
                String key = ref.name + (ref.method ? "" : ":") + ref.desc;
                String declaring = declaring(ref.owner, key, standIns);
                if (declaring == null) continue;
                ClassFiles.Member m = sdk.get(declaring).members.get(key);
                if (m == null || m.isPublicOrProtected() && (m.access & ClassFiles.SYNTHETIC) == 0) continue;
                if (!seen.add(declaring + "#" + key)) continue;
                if (!out.containsKey(declaring)) out.put(declaring, new LinkedHashMap<String, String>());
                out.get(declaring).put(key, dots(k.name));
            }
        }
        return out;
    }

    private static boolean skipped(String cls) {
        for (String p : skipRefsFrom) if (cls.startsWith(p)) return true;
        return false;
    }

    private static boolean insideStandIn(ClassFiles.Cls k, Set<String> standIns) {
        for (String outer = k.outerName(); outer != null; ) {
            if (standIns.contains(outer)) return true;
            int i = outer.lastIndexOf('$');
            outer = i < 0 ? null : outer.substring(0, i);
        }
        return false;
    }

    /** The stand-in that declares this member (walking up through stand-in superclasses), or null. */
    private static String declaring(String owner, String key, Set<String> standIns) {
        for (String c = owner; c != null && standIns.contains(c); ) {
            ClassFiles.Cls s = sdk.get(c);
            if (s.members.containsKey(key)) return c;
            c = s.superName;
        }
        return null;
    }

    private static String describe(ClassFiles.Member m) {
        if (m == null) return "?";
        String access = (m.access & ClassFiles.PUBLIC) != 0 ? "public " : (m.access & ClassFiles.PROTECTED) != 0 ? "protected "
                : (m.access & ClassFiles.PRIVATE) != 0 ? "private " : "package-private ";
        return access + ((m.access & ClassFiles.STATIC) != 0 ? "static " : "") + (m.method ? "method " : "field ")
                + m.name + (m.method ? m.desc : " " + m.desc);
    }

    private static String dots(String internal) {
        return internal == null ? "null" : internal.replace('/', '.');
    }
}
