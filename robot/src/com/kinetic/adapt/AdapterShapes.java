// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.KineticVision;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

/**
 * What the adapters share: reading small value objects (points, poses, velocities) by field or method, public-field
 * lookups, and the {@code Kinetic.vision} handle the camera adapters stage their extra leaves on.
 */
final class AdapterShapes {
    private AdapterShapes() {
    }

    /**
     * Reads x, y, and a third value (heading or omega) from a small value object, by public field first (no boxing),
     * then by method. One instance per (shape, class), built once.
     */
    static final class Triple {
        final Field fx, fy, fh;
        final Method mx, my, mh;
        final String key;

        Triple(Class<?> c, String key, String[] xNames, String[] yNames, String[] hNames) {
            this.key = key;
            fx = publicNumberField(c, xNames);
            fy = publicNumberField(c, yNames);
            fh = publicNumberField(c, hNames);
            mx = fx != null ? null : Reflect.method(c, 0, xNames);
            my = fy != null ? null : Reflect.method(c, 0, yNames);
            mh = fh != null ? null : Reflect.method(c, 0, hNames);
        }

        boolean hasXY() {
            return (fx != null || mx != null) && (fy != null || my != null);
        }

        boolean hasH() {
            return fh != null || mh != null;
        }

        double x(Object o) {
            return fx != null ? Reflect.getDouble(o, fx, key) : Reflect.invokeDouble(o, mx, key);
        }

        double y(Object o) {
            return fy != null ? Reflect.getDouble(o, fy, key) : Reflect.invokeDouble(o, my, key);
        }

        double h(Object o) {
            if (fh != null) return Reflect.getDouble(o, fh, key);
            return mh != null ? Reflect.invokeDouble(o, mh, key) : Double.NaN;
        }
    }

    static Field publicNumberField(Class<?> c, String[] names) {
        for (String n : names) {
            try {
                Field f = c.getField(n);
                Class<?> t = f.getType();
                if (t == double.class || t == float.class || t == int.class || t == long.class) {
                    try {
                        f.setAccessible(true);
                    } catch (Throwable ignored) {
                    }
                    return f;
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    static final String[] X = {"x", "getX"};
    static final String[] Y = {"y", "getY"};
    static final String[] HEADING = {"heading", "getHeading", "h"};
    private static final String[] VX = {"vx", "getXComponent", "getX", "x"};
    private static final String[] VY = {"vy", "getYComponent", "getY", "y"};
    private static final String[] OMEGA = {"omega", "getOmega"};

    /** Marker in a per-class method cache for "this class has no such method" (a cache cannot hold null). */
    static final Method NO_METHOD = Reflect.method(Object.class, "toString", 0);

    /** Pose-like objects: Pedro 3 {@code x()/y()/heading()}, Pedro 1/2 {@code getX()/getY()/getHeading()}, points. */
    private static final ConcurrentHashMap<Class<?>, Triple> POSES = new ConcurrentHashMap<Class<?>, Triple>();
    /** Velocity-like objects: Pedro 3 {@code Velocity} fields {@code vx/vy/omega}, Pedro 1/2 {@code Vector}. */
    private static final ConcurrentHashMap<Class<?>, Triple> VELOCITIES = new ConcurrentHashMap<Class<?>, Triple>();

    static Triple pose(Class<?> c) {
        Triple t = POSES.get(c);
        if (t == null) {
            t = new Triple(c, "Kinetic adapter: reading " + c.getName(), X, Y, HEADING);
            POSES.putIfAbsent(c, t);
        }
        return t;
    }

    static Triple velocity(Class<?> c) {
        Triple t = VELOCITIES.get(c);
        if (t == null) {
            t = new Triple(c, "Kinetic adapter: reading " + c.getName(), VX, VY, OMEGA);
            VELOCITIES.putIfAbsent(c, t);
        }
        return t;
    }

    static String nameOr(String name, String def) {
        return name == null || name.isEmpty() ? def : name;
    }

    /** {@code c.getField(name)} made accessible, or null. */
    static Field publicField(Class<?> c, String name) {
        try {
            Field f = c.getField(name);
            try {
                f.setAccessible(true);
            } catch (Throwable ignored) {
            }
            return f;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * The {@code Kinetic.vision(name)} handle an adapter stages its extra leaves on, set to the units the adapters pass:
     * inches, radian pose headings, and frame {@code ftc} (each setter is a no-op when nothing changed).
     */
    static KineticVision visionHandle(String name) {
        return Kinetic.vision(name).inInches().poseDegrees(false).frame("ftc");
    }
}
