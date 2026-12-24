// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

import static com.kinetic.tuning.FollowerReflection.describe;
import static com.kinetic.tuning.FollowerReflection.fail;

/** Builds the team's follower or drive through the team's own factory. Package-private. */
final class FollowerFactory {
    private FollowerFactory() {
    }

    /** See {@link FollowerBridge#create(String, Object, String[])}. */
    static Object create(String factory, Object hardwareMap, String[] error) {
        try {
            if (factory == null || factory.trim().length() == 0) return fail(error, "No factory was named.");
            String f = factory.trim();
            if (f.startsWith("new ")) return construct(f.substring(4).trim(), hardwareMap, error);
            int hash = f.indexOf('#');
            if (hash <= 0 || hash == f.length() - 1) {
                return fail(error, "The factory \"" + f + "\" must look like pkg.Class#method or new pkg.Class.");
            }
            String clsName = f.substring(0, hash);
            String name = f.substring(hash + 1);
            Class<?> cls = TargetAccess.classNamed(clsName);
            if (cls == null) return fail(error, "The class " + clsName + " was not found on the robot.");
            Method best = null;
            for (Method m : cls.getMethods()) {
                if (!m.getName().equals(name) || !Modifier.isStatic(m.getModifiers())) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length == 1 && accepts(p[0], hardwareMap)) {
                    best = m;
                    break;
                }
                if (p.length == 0 && best == null) best = m;
            }
            if (best == null) {
                return fail(error, cls.getSimpleName() + " has no public static " + name + "(HardwareMap) or " + name
                        + "().");
            }
            Object made = best.getParameterTypes().length == 1 ? best.invoke(null, hardwareMap) : best.invoke(null);
            if (made == null) return fail(error, clsName + "." + name + " returned null.");
            return made;
        } catch (Throwable e) {
            return fail(error, "Building " + factory + " failed: " + describe(e));
        }
    }

    private static Object construct(String clsName, Object hardwareMap, String[] error) throws Exception {
        Class<?> cls = TargetAccess.classNamed(clsName);
        if (cls == null) return fail(error, "The class " + clsName + " was not found on the robot.");
        Constructor<?> one = null, two = null;
        for (Constructor<?> c : cls.getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 1 && accepts(p[0], hardwareMap)) one = c;
            if (p.length == 2 && accepts(p[0], hardwareMap)) two = c;
        }
        if (one != null) return one.newInstance(hardwareMap);
        if (two != null) {
            Object pose = zeroPose(two.getParameterTypes()[1]);
            if (pose == null) {
                return fail(error, "Could not build a start pose of type " + two.getParameterTypes()[1].getSimpleName()
                        + " for " + cls.getSimpleName() + ".");
            }
            return two.newInstance(hardwareMap, pose);
        }
        return fail(error, cls.getSimpleName() + " has no public constructor taking the HardwareMap (and a pose).");
    }

    /** A pose at (0, 0, 0): a no-argument constructor, else one taking only numbers, all zero. */
    private static Object zeroPose(Class<?> type) {
        try {
            Constructor<?> numbers = null;
            for (Constructor<?> c : type.getConstructors()) {
                Class<?>[] p = c.getParameterTypes();
                if (p.length == 0) return c.newInstance();
                boolean allNumbers = p.length > 0;
                for (Class<?> k : p) if (k != double.class && k != float.class && k != int.class) allNumbers = false;
                if (allNumbers && (numbers == null || p.length > numbers.getParameterTypes().length)) numbers = c;
            }
            if (numbers == null) return null;
            Class<?>[] p = numbers.getParameterTypes();
            Object[] zeros = new Object[p.length];
            for (int i = 0; i < p.length; i++) {
                zeros[i] = p[i] == double.class ? (Object) 0.0 : p[i] == float.class ? (Object) 0f : (Object) 0;
            }
            return numbers.newInstance(zeros);
        } catch (Throwable e) {
            return null;
        }
    }

    /** True when a parameter of type {@code p} can take {@code hardwareMap} (a null map fits any object type). */
    private static boolean accepts(Class<?> p, Object hardwareMap) {
        if (p.isPrimitive()) return false;
        return hardwareMap == null || p.isInstance(hardwareMap);
    }
}
