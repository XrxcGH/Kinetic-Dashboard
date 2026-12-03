package com.kinetic.tuning;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

/**
 * Reflective access to the team's follower or drive (DRIVE-TUNING-SPEC §4.3): builds it through the team's own factory,
 * calls its methods, and stops the drive directly. No library class is named here (Pedro, Road Runner, and the SDK are
 * reached by reflection from names the target map gives). Never throws. Internal: not a team API. Java 8, no lambdas.
 */
public final class FollowerBridge {
    private FollowerBridge() {
    }

    /** {@link #create(String, Object, String[])} without the error text. */
    public static Object create(String factory, Object hardwareMap) {
        return create(factory, hardwareMap, null);
    }

    /**
     * Builds the team's follower or drive. {@code factory} is {@code "pkg.Class#method"} (a static method taking the
     * HardwareMap, or nothing; for example the Pedro quickstart's {@code Constants#createFollower}) or
     * {@code "new pkg.Class"} (a constructor taking the HardwareMap, or the HardwareMap and a start pose, which is
     * built at zero; for example a Road Runner {@code MecanumDrive}). Returns null on failure and puts one readable
     * sentence into {@code error[0]} when {@code error} is given.
     */
    public static Object create(String factory, Object hardwareMap, String[] error) {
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
    static Object zeroPose(Class<?> type) {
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

    /**
     * Calls a public method of the team's object by name with these arguments (matched by count). Returns
     * {@code {value}} or null with the reason in {@code error[0]}. Never throws.
     */
    public static Object[] call(Object target, String method, Object[] args, String[] error) {
        try {
            if (target == null) {
                fail(error, "There is no follower or drive to call " + method + " on.");
                return null;
            }
            Object[] a = args == null ? new Object[0] : args;
            for (Method m : target.getClass().getMethods()) {
                if (!m.getName().equals(method) || m.getParameterTypes().length != a.length) continue;
                Class<?>[] types = m.getParameterTypes();
                Object[] conv = new Object[a.length];
                for (int i = 0; i < a.length; i++) conv[i] = TargetAccess.convert(a[i], types[i], null, method);
                return new Object[]{m.invoke(target, conv)};
            }
            fail(error, target.getClass().getSimpleName() + " has no public " + method + " with " + a.length
                    + " arguments.");
            return null;
        } catch (Throwable e) {
            fail(error, method + " failed: " + describe(e));
            return null;
        }
    }

    /**
     * Zeroes the drive motors directly through {@code io}, never only through a team follower (STOP and heartbeat
     * loss). Never throws.
     */
    public static void stopDirect(DriveIO io) {
        if (io == null) return;
        try {
            int n = io.motorCount();
            io.setPowers(new double[n < 0 ? 0 : n]);
        } catch (Throwable ignored) {
            // DriveIO never throws; nothing else can be done here
        }
    }

    private static Object fail(String[] error, String msg) {
        if (error != null && error.length > 0) error[0] = msg;
        return null;
    }

    private static String describe(Throwable e) {
        Throwable c = e;
        while (c.getCause() != null && c.getCause() != c) c = c.getCause();
        String m = c.getMessage();
        return m == null || m.length() == 0 ? c.getClass().getSimpleName() : m;
    }
}
