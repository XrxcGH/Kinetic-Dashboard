// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.publicNumberField;

/** Reads the FTC SDK's {@code Pose3D} for the Limelight and AprilTag adapters. */
final class AdapterPose3d {
    private AdapterPose3d() {
    }

    /**
     * SDK {@code Pose3D}: {@code getPosition()} → {@code Position} (public {@code x}, {@code y}, {@code z},
     * {@code unit}); {@code getOrientation()} → {@code YawPitchRollAngles} with {@code getYaw(AngleUnit)}.
     */
    private static final class Pose3dAccess {
        final Method position, orientation;
        final String key;

        Pose3dAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            position = Reflect.method(c, "getPosition", 0);
            orientation = Reflect.method(c, "getOrientation", 0);
        }
    }

    private static final class PositionAccess {
        final Field x, y, z, unit;
        final String key;

        PositionAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
            Field u = null;
            try {
                u = c.getField("unit");
            } catch (Throwable ignored) {
            }
            unit = u;
        }

        /** Inches per unit of this position (its {@code unit} field; meters when absent, the Limelight's unit). */
        double inchesPer(Object p, double def) {
            double k = Reflect.inchesPer(Reflect.enumName(Reflect.get(p, unit, key)));
            return Double.isNaN(k) ? def : k;
        }
    }

    /** YawPitchRollAngles: {@code getYaw(AngleUnit.RADIANS)} and {@code getYaw(AngleUnit.DEGREES)}. */
    private static final class YawAccess {
        final Reflect.Call rad, deg;
        final String key;

        YawAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            rad = Reflect.enumMethod(c, "getYaw", "RADIANS", "AngleUnit");
            deg = Reflect.enumMethod(c, "getYaw", "DEGREES", "AngleUnit");
        }
    }

    private static final ConcurrentHashMap<Class<?>, Pose3dAccess> POSE3D = new ConcurrentHashMap<Class<?>, Pose3dAccess>();
    private static final ConcurrentHashMap<Class<?>, PositionAccess> POSITIONS = new ConcurrentHashMap<Class<?>, PositionAccess>();
    private static final ConcurrentHashMap<Class<?>, YawAccess> YAWS = new ConcurrentHashMap<Class<?>, YawAccess>();

    private static Pose3dAccess pose3d(Class<?> c) {
        Pose3dAccess a = POSE3D.get(c);
        if (a == null) {
            a = new Pose3dAccess(c);
            POSE3D.putIfAbsent(c, a);
        }
        return a;
    }

    private static PositionAccess position(Class<?> c) {
        PositionAccess a = POSITIONS.get(c);
        if (a == null) {
            a = new PositionAccess(c);
            POSITIONS.putIfAbsent(c, a);
        }
        return a;
    }

    private static YawAccess yaw(Class<?> c) {
        YawAccess a = YAWS.get(c);
        if (a == null) {
            a = new YawAccess(c);
            YAWS.putIfAbsent(c, a);
        }
        return a;
    }

    /** Scratch for one Pose3D read: x, y, z in inches, yaw in radians. */
    static final class P3 {
        double x, y, z, yawRad, yawDeg;
    }

    /** Scratch Pose3D reads, one per thread-owned call (the adapters run on one thread per source). */
    static final ThreadLocal<P3[]> P3S = new ThreadLocal<P3[]>() {
        @Override
        protected P3[] initialValue() {
            return new P3[]{new P3(), new P3()};
        }
    };

    /**
     * Reads a Pose3D into {@code out} (inches, radians and degrees). {@code defInchesPer} is used when the position has
     * no readable unit. Returns false when the pose or its position cannot be read.
     */
    static boolean readPose3d(Object pose, P3 out, double defInchesPer) {
        if (pose == null) return false;
        Pose3dAccess a = pose3d(pose.getClass());
        Object pos = Reflect.invoke(pose, a.position, Reflect.NO_ARGS, a.key);
        if (pos == null) return false;
        PositionAccess pa = position(pos.getClass());
        double k = pa.inchesPer(pos, defInchesPer);
        out.x = Reflect.getDouble(pos, pa.x, pa.key) * k;
        out.y = Reflect.getDouble(pos, pa.y, pa.key) * k;
        out.z = Reflect.getDouble(pos, pa.z, pa.key) * k;
        Object o = Reflect.invoke(pose, a.orientation, Reflect.NO_ARGS, a.key);
        if (o != null) {
            YawAccess ya = yaw(o.getClass());
            out.yawRad = Reflect.invokeDouble(o, ya.rad, ya.key);
            out.yawDeg = Reflect.invokeDouble(o, ya.deg, ya.key);
            if (Double.isNaN(out.yawDeg) && !Double.isNaN(out.yawRad)) out.yawDeg = Math.toDegrees(out.yawRad);
        } else {
            out.yawRad = Double.NaN;
            out.yawDeg = Double.NaN;
        }
        return !Double.isNaN(out.x) && !Double.isNaN(out.y);
    }
}
