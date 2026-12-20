package com.kinetic.desktop.sensors;

import com.qualcomm.robotcore.hardware.HardwareDevice;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A minimal device of a requested interface, for a configured device the simulator cannot build with FIRST's own class
 * (Wave 2 answer: an inert stand-in of the requested type that reads zeros). Every method does nothing and returns zero:
 * 0 for numbers, false, an empty string, the first value of an enum, an empty array or collection, a new object for a
 * class with a public no-argument constructor (such as {@code NormalizedRGBA}), and another inert stand-in for an
 * interface. As a {@link HardwareDevice} it names itself "(not simulated)" and reports the "Other" manufacturer.
 */
public final class InertDevice implements InvocationHandler {
    private final String name;
    private final String description;

    private InertDevice(String name, String description) {
        this.name = name;
        this.description = description;
    }

    /** True when an inert stand-in can be made for {@code type} (an interface). */
    public static boolean canStandIn(Class<?> type) {
        return type != null && type.isInterface();
    }

    /**
     * A stand-in of {@code type} (an interface) named {@code name}; {@code description} is its device name, such as the
     * configuration's tag. It is a {@link HardwareDevice} too, so it can go in a hardware map.
     */
    public static <T> T of(Class<T> type, String name, String description) {
        if (!canStandIn(type)) throw new IllegalArgumentException(type + " is not an interface");
        Set<Class<?>> faces = new HashSet<Class<?>>();
        faces.add(type);
        faces.add(HardwareDevice.class);
        ClassLoader loader = type.getClassLoader() != null ? type.getClassLoader() : InertDevice.class.getClassLoader();
        Object p = Proxy.newProxyInstance(loader, faces.toArray(new Class<?>[0]),
                new InertDevice(name == null ? "" : name, description == null || description.isEmpty() ? type.getSimpleName() : description));
        return type.cast(p);
    }

    /** True when {@code device} is an inert stand-in made here. */
    public static boolean is(Object device) {
        return device != null && Proxy.isProxyClass(device.getClass()) && Proxy.getInvocationHandler(device) instanceof InertDevice;
    }

    @Override
    public Object invoke(Object proxy, Method method, Object[] args) {
        String m = method.getName();
        int n = args == null ? 0 : args.length;
        if (m.equals("equals") && n == 1) return proxy == args[0];
        if (m.equals("hashCode") && n == 0) return System.identityHashCode(proxy);
        if (m.equals("toString") && n == 0) return description + " \"" + name + "\" (not simulated)";
        if (n == 0) {
            if (m.equals("getDeviceName")) return description + " (not simulated)";
            if (m.equals("getConnectionInfo")) return "Kinetic simulator: not simulated";
            if (m.equals("getManufacturer")) return HardwareDevice.Manufacturer.Other;
            if (m.equals("getVersion")) return 1;
            if (m.equals("getUserConfiguredName") || m.equals("getName")) return name;
        }
        return zero(method.getReturnType(), name, description);
    }

    /** The "nothing" value of a type. */
    static Object zero(Class<?> t, String name, String description) {
        if (t == void.class) return null;
        if (t == boolean.class || t == Boolean.class) return false;
        if (t == char.class || t == Character.class) return '\0';
        if (t == byte.class || t == Byte.class) return (byte) 0;
        if (t == short.class || t == Short.class) return (short) 0;
        if (t == int.class || t == Integer.class) return 0;
        if (t == long.class || t == Long.class) return 0L;
        if (t == float.class || t == Float.class) return 0f;
        if (t == double.class || t == Double.class) return 0d;
        if (t == String.class || t == CharSequence.class) return "";
        if (t.isArray()) return Array.newInstance(t.getComponentType(), 0);
        if (t.isEnum()) {
            Object[] values = t.getEnumConstants();
            return values == null || values.length == 0 ? null : values[0];
        }
        if (t == List.class || t == Collection.class || t == Iterable.class) return new ArrayList<Object>();
        if (t == Set.class) return new HashSet<Object>();
        if (t == Map.class) return new HashMap<Object, Object>();
        if (t.getName().equals("java.util.Optional")) return optionalEmpty(t);
        if (t.isInterface()) {
            try {
                return of(t, name, t.getSimpleName());
            } catch (IllegalArgumentException e) {
                return null;
            }
        }
        if (Modifier.isAbstract(t.getModifiers())) return null;
        try {
            Constructor<?> c = t.getConstructor();
            return c.newInstance();
        } catch (Exception | LinkageError e) {
            return null;
        }
    }

    private static Object optionalEmpty(Class<?> t) {
        try {
            return t.getMethod("empty").invoke(null);
        } catch (Exception e) {
            return null;
        }
    }
}
