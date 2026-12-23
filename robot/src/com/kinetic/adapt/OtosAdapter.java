// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.adapt.AdapterShapes.Triple;

import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.nameOr;

/** The SparkFun OTOS: pose and velocity in the sensor's own units. */
final class OtosAdapter {
    private OtosAdapter() {
    }

    /** Members of one OTOS class: {@code getPosVelAcc(Pose2D, Pose2D, Pose2D)}, else getPosition()/getVelocity(). */
    private static final class OtosAccess {
        final Method posVelAcc, getPosition, getVelocity, linearUnit, angularUnit;
        final Class<?> bufferType;
        final Triple buffer;
        final String key;

        OtosAccess(Class<?> c) {
            key = "Kinetic.otos: " + c.getName();
            Method pva = null;
            Class<?> bt = null;
            try {
                for (Method m : c.getMethods()) {
                    Class<?>[] p = m.getParameterTypes();
                    if (m.getName().equals("getPosVelAcc") && p.length == 3 && p[0] == p[1] && p[1] == p[2]
                            && !p[0].isPrimitive()) {
                        try {
                            m.setAccessible(true);
                        } catch (Throwable ignored) {
                        }
                        pva = m;
                        bt = p[0];
                        break;
                    }
                }
            } catch (Throwable ignored) {
            }
            Triple t = bt == null ? null : new Triple(bt, key, new String[]{"x"}, new String[]{"y"}, new String[]{"h"});
            if (t != null && (!t.hasXY() || !t.hasH())) {
                pva = null;
                bt = null;
                t = null;
            }
            posVelAcc = pva;
            bufferType = bt;
            buffer = t;
            getPosition = Reflect.method(c, "getPosition", 0);
            getVelocity = Reflect.method(c, "getVelocity", 0);
            linearUnit = Reflect.method(c, "getLinearUnit", 0);
            angularUnit = Reflect.method(c, "getAngularUnit", 0);
            if (posVelAcc == null && getPosition == null) {
                Reflect.note(key, key + " has no getPosVelAcc(...) or getPosition(); nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, OtosAccess> OTOS = new ConcurrentHashMap<Class<?>, OtosAccess>();

    /** See {@link KineticAdapters#otos(Object, String)}. */
    static void publish(Object sensor, String poseName) {
        if (Reflect.off()) return;
        try {
            if (sensor == null) {
                Reflect.note("otos:null", "Kinetic.otos: the sensor is null; nothing published");
                return;
            }
            Class<?> c = sensor.getClass();
            OtosAccess a = OTOS.get(c);
            if (a == null) {
                a = new OtosAccess(c);
                OTOS.putIfAbsent(c, a);
            }
            if (a.posVelAcc == null && a.getPosition == null) return;
            Out.Odom o = Out.odom(nameOr(poseName, "OTOS"));
            if (Double.isNaN(o.otosInchesPer)) {
                double lin = a.linearUnit == null ? Double.NaN
                        : Reflect.inchesPer(Reflect.enumName(
                                Reflect.invoke(sensor, a.linearUnit, Reflect.NO_ARGS, a.key)));
                double ang = a.angularUnit == null ? Double.NaN
                        : Reflect.radiansPer(Reflect.enumName(
                                Reflect.invoke(sensor, a.angularUnit, Reflect.NO_ARGS, a.key)));
                o.otosRadiansPer = Double.isNaN(ang) ? Math.PI / 180.0 : ang;
                o.otosInchesPer = Double.isNaN(lin) ? 1.0 : lin;
            }
            double k = o.otosInchesPer, r = o.otosRadiansPer;

            if (a.posVelAcc != null) {
                if (o.otosBuffers == null || o.otosBufferType != a.bufferType) {
                    Object p = Reflect.newInstance(a.bufferType), v = Reflect.newInstance(a.bufferType),
                            acc = Reflect.newInstance(a.bufferType);
                    o.otosBuffers = p != null && v != null && acc != null ? new Object[]{p, v, acc} : null;
                    o.otosBufferType = a.bufferType;
                }
                Object[] b = o.otosBuffers;
                if (b != null) {
                    Reflect.invoke(sensor, a.posVelAcc, b, a.key);
                    Triple t = a.buffer;
                    o.pose(t.x(b[0]) * k, t.y(b[0]) * k, t.h(b[0]) * r, -1, null, true);
                    o.velocity(t.x(b[1]) * k, t.y(b[1]) * k, t.h(b[1]) * r, true);
                    return;
                }
            }
            Object p = Reflect.invoke(sensor, a.getPosition, Reflect.NO_ARGS, a.key);
            if (p != null) {
                Triple t = otosPose(p.getClass(), a.key);
                o.pose(t.x(p) * k, t.y(p) * k, t.h(p) * r, -1, null, true);
            }
            Object v = Reflect.invoke(sensor, a.getVelocity, Reflect.NO_ARGS, a.key);
            if (v != null) {
                Triple t = otosPose(v.getClass(), a.key);
                o.velocity(t.x(v) * k, t.y(v) * k, t.h(v) * r, true);
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.otos", t);
        }
    }

    private static final ConcurrentHashMap<Class<?>, Triple> OTOS_POSES = new ConcurrentHashMap<Class<?>, Triple>();

    private static Triple otosPose(Class<?> c, String key) {
        Triple t = OTOS_POSES.get(c);
        if (t == null) {
            t = new Triple(c, key, new String[]{"x"}, new String[]{"y"}, new String[]{"h"});
            OTOS_POSES.putIfAbsent(c, t);
        }
        return t;
    }
}
