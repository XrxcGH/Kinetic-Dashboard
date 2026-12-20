package com.kinetic.desktop.drift;

import com.kinetic.desktop.DesktopEnv;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationTypeManager;
import com.qualcomm.robotcore.robot.RobotState;

import org.firstinspires.ftc.ftccommon.internal.AnnotatedHooksClassFilter;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;
import org.junit.BeforeClass;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Drift test: each desktop replacement must stay a drop-in for the real class it shadows. It compares the desktop
 * class files with the real ones in the SDK and library jars on the class path, so an SDK or library update that
 * adds or changes a member fails here instead of at run time in a team's code.
 *
 * <ul>
 *   <li>shape: same superclass, every real interface, every public and protected member with the same static flag
 *       and no less access, and no field made final that was not;</li>
 *   <li>references: every field and method reference in every jar class that resolves against the real classes also
 *       resolves against the desktop ones (this covers package-private members other classes reach, and members
 *       reached through subclasses, such as Sinister's registry);</li>
 *   <li>reflection: the private and non-final members libraries reach by name are still there.</li>
 * </ul>
 */
public class DriftTest {
    /** The replacements this lane owns; others (FS1a's) are checked the same way when present. */
    private static final String[] EXPECTED = {
            "org/firstinspires/ftc/robotcore/internal/system/AppUtil",
            "org/firstinspires/ftc/robotcore/internal/opmode/RegisteredOpModes",
            "org/firstinspires/ftc/robotcore/internal/network/NetworkConnectionHandler",
            "org/firstinspires/ftc/robotcore/internal/network/DeviceNameManagerFactory",
            "com/qualcomm/ftccommon/FtcEventLoopBase",
            "com/qualcomm/ftccommon/FtcEventLoop",
            "org/firstinspires/ftc/vision/VisionPortalImpl",
            "org/firstinspires/ftc/vision/apriltag/AprilTagProcessorImpl",
            "com/qualcomm/hardware/limelightvision/Limelight3A",
    };
    /**
     * Replacements of library classes, checked when the library is on the class path (the build adds the jars named
     * by KINETIC_DESKTOP_LIB_JARS; a team's simulator run always has them).
     */
    private static final String[] EXPECTED_FROM_LIBRARIES = {
            "dev/frozenmilk/sinister/util/PreLoadEOCV",
    };

    private static ClassPathIndex index;
    private static Set<String> replaced;

    @BeforeClass public static void index() throws Exception {
        File desktop = new File(DesktopEnv.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        index = new ClassPathIndex(desktop, ClassPathIndex.jvmClassPath());
        replaced = new TreeSet<>(index.replacedClasses());
    }

    @Test public void replacementsAreFoundInTheRealJars() {
        assertFalse("no SDK jars on the class path", index.jars.isEmpty());
        for (String n : EXPECTED) assertTrue(n + " is not a replacement of a jar class", replaced.contains(n));
        for (String n : EXPECTED_FROM_LIBRARIES) {
            if (index.jarClasses.containsKey(n)) assertTrue(n + " is not a replacement of a jar class", replaced.contains(n));
            else System.out.println("drift: " + n + " not checked (its library is not on the class path)");
        }
    }

    @Test public void replacementsKeepTheRealShape() throws IOException {
        List<String> problems = new ArrayList<>();
        for (String n : replaced) {
            if (isAnonymous(n)) continue; // reached only from its own outer class, which is the desktop one
            ClassFile d = index.desktop(n);
            ClassFile r = index.real(n);
            if (!eq(d.superName, r.superName)) problems.add(n + ": superclass " + d.superName + " is not " + r.superName);
            for (String i : r.interfaces) if (!d.interfaces.contains(i)) problems.add(n + ": does not implement " + i);
            if (visibility(d.access) < visibility(r.access)) problems.add(n + ": class is less visible than the real one");
            compare(n, "field", r.fields, d.fields, problems, true);
            compare(n, "method", r.methods, d.methods, problems, false);
        }
        assertTrue(String.join("\n", problems), problems.isEmpty());
    }

    @Test public void everyReferenceFromTheJarsStillResolves() throws IOException {
        Resolver real = new Resolver(false);
        Resolver desktop = new Resolver(true);
        // a real nested class of a replaced class is live only if something other than its (replaced) outer names it
        Set<String> live = new TreeSet<>();
        for (String d : index.desktopClasses.keySet()) {
            for (String x : index.desktop(d).classRefs) if (nestedInReplaced(x) && !index.desktopClasses.containsKey(x)) live.add(x);
        }
        for (File jar : index.jars) {
            for (ClassFile c : ClassPathIndex.classesOf(jar)) {
                if (index.jarClasses.get(c.name) != jar) continue;
                for (String x : c.classRefs) if (nestedInReplaced(x) && !outerOf(x).equals(outerOf(c.name))) live.add(x);
            }
        }
        Set<String> problems = new TreeSet<>();
        for (File jar : index.jars) {
            for (ClassFile c : ClassPathIndex.classesOf(jar)) {
                if (replaced.contains(c.name) || index.jarClasses.get(c.name) != jar) continue;
                if (nestedInReplaced(c.name) && !live.contains(c.name)) continue;
                for (ClassFile.Ref ref : c.memberRefs) {
                    if (!desktop.touchesReplacement(ref.owner)) continue;
                    if (real.resolves(ref) && !desktop.resolves(ref)) {
                        problems.add(ref + " (from " + c.name + " in " + jar.getName() + ")");
                    }
                }
            }
        }
        assertTrue(problems.size() + " references no longer resolve:\n" + String.join("\n", problems), problems.isEmpty());
    }

    @Test public void membersLibrariesReachByReflectionAreThere() throws Exception {
        // Sinister swaps FIRST's registry: it rewrites TAG and InstanceHolder.theInstance by reflection
        Class<?> reg = RegisteredOpModes.class;
        Field tag = reg.getDeclaredField("TAG");
        assertTrue(Modifier.isStatic(tag.getModifiers()));
        assertFalse("TAG must not be final", Modifier.isFinal(tag.getModifiers()));
        Class<?> holder = RegisteredOpModes.class.getDeclaredClasses()[0];
        assertEquals("InstanceHolder", holder.getSimpleName());
        Field instance = holder.getDeclaredField("theInstance");
        assertTrue(Modifier.isStatic(instance.getModifiers()));
        assertFalse("theInstance must not be final", Modifier.isFinal(instance.getModifiers()));
        for (String f : Arrays.asList("opModeClasses", "opModeInstances", "opModesAreLocked", "opmodesAreRegistered",
                "DEFAULT_OP_MODE_METADATA")) {
            assertNotNull(f, RegisteredOpModes.class.getDeclaredField(f));
        }
        // the device-tag table and the robot state are read and set by the desktop host
        Field table = ConfigurationTypeManager.class.getDeclaredField("mapTagToConfigurationType");
        assertTrue(Map.class.isAssignableFrom(table.getType()));
        Method changeState = EventLoopManager.class.getDeclaredMethod("changeState", RobotState.class);
        assertNotNull(changeState);
        // hooks are opened by walking the filter's method sets
        boolean sets = false;
        for (Field f : AnnotatedHooksClassFilter.class.getDeclaredFields()) sets |= Iterable.class.isAssignableFrom(f.getType());
        assertTrue(sets);
    }

    private static void compare(String owner, String kind, Map<String, ClassFile.Member> real,
                                Map<String, ClassFile.Member> desktop, List<String> problems, boolean fields) {
        for (ClassFile.Member m : real.values()) {
            if (m.isSynthetic() || !(m.isPublic() || m.isProtected())) continue;
            ClassFile.Member d = desktop.get(m.key());
            if (d == null) {
                problems.add(owner + ": missing " + kind + " " + m);
                continue;
            }
            if (d.isStatic() != m.isStatic()) problems.add(owner + ": " + kind + " " + m + " static differs");
            if (d.visibility() < m.visibility()) problems.add(owner + ": " + kind + " " + m + " is less visible");
            if (fields && d.isFinal() && !m.isFinal()) problems.add(owner + ": field " + m + " became final");
        }
    }

    private static String outerOf(String name) {
        int d = name.indexOf('$');
        return d < 0 ? name : name.substring(0, d);
    }

    private static boolean nestedInReplaced(String name) {
        return name.indexOf('$') > 0 && replaced.contains(outerOf(name));
    }

    private static boolean isAnonymous(String name) {
        String last = name.substring(name.lastIndexOf('$') + 1);
        return name.indexOf('$') > 0 && !last.isEmpty() && last.chars().allMatch(Character::isDigit);
    }

    private static int visibility(int access) {
        return (access & ClassFile.ACC_PUBLIC) != 0 ? 3 : (access & ClassFile.ACC_PROTECTED) != 0 ? 2 : 1;
    }

    private static boolean eq(Object a, Object b) { return a == null ? b == null : a.equals(b); }

    /** Resolves member references through superclasses and interfaces, preferring desktop or real class files. */
    private static final class Resolver {
        private final boolean preferDesktop;
        private final Map<String, ClassFile> cache = new HashMap<>();
        private final Map<String, Boolean> touches = new HashMap<>();

        Resolver(boolean preferDesktop) { this.preferDesktop = preferDesktop; }

        ClassFile load(String name) {
            if (cache.containsKey(name)) return cache.get(name);
            ClassFile c = null;
            try {
                c = preferDesktop && index.desktopClasses.containsKey(name) ? index.desktop(name) : index.real(name);
                if (c == null && index.desktopClasses.containsKey(name)) c = index.desktop(name);
            } catch (IOException e) {
                c = null;
            }
            cache.put(name, c);
            return c;
        }

        /** Whether the owner, or a class or interface above it, is a replacement. */
        boolean touchesReplacement(String owner) {
            if (owner == null || owner.startsWith("[")) return false;
            Boolean t = touches.get(owner);
            if (t != null) return t;
            touches.put(owner, false);
            boolean r = replaced.contains(owner);
            ClassFile c = load(owner);
            if (!r && c != null) {
                r = touchesReplacement(c.superName);
                for (String i : c.interfaces) r |= touchesReplacement(i);
            }
            touches.put(owner, r);
            return r;
        }

        boolean resolves(ClassFile.Ref ref) {
            return find(ref.owner, ref, new TreeSet<>());
        }

        private boolean find(String owner, ClassFile.Ref ref, Set<String> seen) {
            if (owner == null || !seen.add(owner)) return false;
            ClassFile c = load(owner);
            if (c == null) return false;
            Map<String, ClassFile.Member> members = ref.field ? c.fields : c.methods;
            if (members.containsKey(ref.name + ref.descriptor)) return true;
            if (find(c.superName, ref, seen)) return true;
            for (String i : c.interfaces) if (find(i, ref, seen)) return true;
            return false;
        }
    }
}
