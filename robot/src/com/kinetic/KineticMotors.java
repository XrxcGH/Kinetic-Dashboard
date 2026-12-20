// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Iterator;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Backs {@link Kinetic#motor(String, Object, boolean)}: reads a DcMotor, DcMotorEx, Servo, or CRServo through reflection
 * (no SDK type in this package), with the methods looked up once per class. Read-only getters only: nothing here ever
 * changes the device.
 *
 * <p>Motor wrappers (FTCLib, SolversLib, and similar) are read by member name, with fallbacks: power from
 * {@code getPower()}, else {@code getRawPower()}, else the inner SDK motor (the public field {@code motorEx}, else
 * {@code motor}); velocity from a public {@code getVelocity()}, else {@code getCorrectedVelocity()}, else the inner
 * motor; position from {@code getCurrentPosition()}, else the inner motor. A motor group (an {@link Iterable} whose
 * inner motor field is null) publishes its first motor (the leader). {@code get()} is never looked up or called: its
 * meaning differs between libraries.
 */
final class KineticMotors {
    private KineticMotors() {
    }

    private static final Object[] NO_ARGS = new Object[0];

    /** Wrappers inside wrappers (a group of groups) stop here. */
    private static final int MAX_DEPTH = 3;

    /** The getters a class has (null = absent). */
    static final class Access {
        Method power, currentPosition, velocity, position, current;
        Object amps; // the AMPS constant of getCurrent's parameter type
        Method rawPower; // getRawPower(), looked up only when getPower() is missing
        Method correctedVelocity; // getCorrectedVelocity(), looked up only when a public getVelocity() is missing
        Field inner; // the public field motorEx, else motor (a wrapper's SDK motor; its value is read per call)
        boolean iterable; // with a null inner motor: a motor group

        /** True when the object itself has something to publish. */
        boolean readable() {
            return power != null || rawPower != null || currentPosition != null || velocity != null
                    || correctedVelocity != null || position != null;
        }
    }

    /** The topics of one motor name. */
    static final class Slot {
        final KineticTopic power, position, servoPosition, velocity, current;

        Slot(String name) {
            power = Kinetic.topic(name + "/power").role(KineticRoles.OUTPUT).group(name).units("power");
            position = Kinetic.topic(name + "/position").role(KineticRoles.POSITION).group(name).units("ticks");
            servoPosition = position; // same topic; units set when used
            velocity = Kinetic.topic(name + "/velocity").role(KineticRoles.VELOCITY).group(name).units("ticks/s");
            current = Kinetic.topic(name + "/current").role(KineticRoles.CURRENT).group(name).units("A");
        }
    }

    private static final ConcurrentHashMap<Class<?>, Access> ACCESS = new ConcurrentHashMap<Class<?>, Access>();
    private static final ConcurrentHashMap<String, Slot> SLOTS = new ConcurrentHashMap<String, Slot>();

    static Access access(Class<?> c) {
        Access a = ACCESS.get(c);
        if (a != null) return a;
        a = new Access();
        a.power = getter(c, "getPower");
        if (a.power == null) a.rawPower = getter(c, "getRawPower");
        a.currentPosition = getter(c, "getCurrentPosition");
        a.velocity = getter(c, "getVelocity");
        if (a.velocity == null) a.correctedVelocity = getter(c, "getCorrectedVelocity");
        a.position = a.currentPosition == null ? getter(c, "getPosition") : null;
        a.inner = innerField(c, "motorEx");
        if (a.inner == null) a.inner = innerField(c, "motor");
        a.iterable = Iterable.class.isAssignableFrom(c);
        for (Method m : c.getMethods()) {
            if (!"getCurrent".equals(m.getName()) || m.getParameterTypes().length != 1) continue;
            Class<?> p = m.getParameterTypes()[0];
            if (!p.isEnum() || !isNumber(m.getReturnType())) continue;
            for (Object k : p.getEnumConstants()) {
                if ("AMPS".equals(((Enum<?>) k).name())) {
                    a.current = accessible(m);
                    a.amps = k;
                }
            }
        }
        ACCESS.putIfAbsent(c, a);
        return a;
    }

    private static Method getter(Class<?> c, String name) {
        try {
            Method m = c.getMethod(name);
            return isNumber(m.getReturnType()) ? accessible(m) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** A public, non-primitive instance field (a wrapper's inner SDK motor), or null. */
    private static Field innerField(Class<?> c, String name) {
        try {
            Field f = c.getField(name);
            if (f.getType().isPrimitive() || Modifier.isStatic(f.getModifiers())) return null;
            if (!Modifier.isPublic(f.getDeclaringClass().getModifiers())) {
                try {
                    f.setAccessible(true);
                } catch (Throwable ignored) {
                }
            }
            return f;
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean isNumber(Class<?> t) {
        return t == double.class || t == float.class || t == int.class || t == long.class || t == short.class
                || Number.class.isAssignableFrom(t);
    }

    /** Public methods of a non-public class (an anonymous or private test fake) need setAccessible. */
    private static Method accessible(Method m) {
        if (!Modifier.isPublic(m.getDeclaringClass().getModifiers())) {
            try {
                m.setAccessible(true);
            } catch (Throwable ignored) {
            }
        }
        return m;
    }

    private static Slot slot(String name) {
        Slot s = SLOTS.get(name);
        if (s == null) {
            Slot n = new Slot(name);
            s = SLOTS.putIfAbsent(name, n);
            if (s == null) s = n;
        }
        return s;
    }

    private static double call(Method m, Object target) throws Exception {
        Object v = m.invoke(target, NO_ARGS);
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    static void publish(String name, Object motor, boolean current) {
        try {
            publish(name, motor, current, 0);
        } catch (Throwable t) {
            Kinetic.failOnce("motor", name, t);
        }
    }

    private static void publish(String name, Object motor, boolean current, int depth) throws Exception {
        Access a = access(motor.getClass());
        Object inner = a.inner == null ? null : a.inner.get(motor);
        if (inner == motor) inner = null;
        if (inner == null && a.inner != null && a.iterable) {
            // a motor group (its own motor field is null): publish the leader, never the group's own getters
            Object leader = leader((Iterable<?>) motor);
            if (leader == null || leader == motor || depth >= MAX_DEPTH) {
                Kinetic.logOnce("motor:" + name + ":" + motor.getClass().getName(), "warn", "Kinetic.motor(" + name
                        + "): " + motor.getClass().getName() + " is a motor group with no first motor to read;"
                        + " nothing published");
                return;
            }
            Kinetic.logOnce("motor-group:" + name, "info", "Kinetic.motor(" + name + "): "
                    + motor.getClass().getSimpleName() + " is a motor group; its first motor (the leader) is"
                    + " published, and followers are not shown");
            publish(name, leader, current, depth + 1);
            return;
        }
        Access ia = inner == null ? null : access(inner.getClass());
        if (!a.readable() && (ia == null || !ia.readable())) {
            String what = motor.getClass().getName();
            String why = a.inner != null && inner == null
                    ? " has no getter of its own, and its " + a.inner.getName() + " field is null"
                    : " has no getPower(), getRawPower(), getCurrentPosition(), getVelocity(), getCorrectedVelocity(),"
                    + " or getPosition(), and no inner motorEx or motor field with them";
            Kinetic.logOnce("motor:" + name + ":" + what, "warn", "Kinetic.motor(" + name + "): " + what + why
                    + "; nothing published");
            return;
        }
        Slot s = slot(name);
        // power: getPower, else getRawPower, else the inner motor's
        Method m = a.power != null ? a.power : a.rawPower;
        if (m != null) {
            s.power.put(call(m, motor));
        } else if (ia != null && (ia.power != null || ia.rawPower != null)) {
            s.power.put(call(ia.power != null ? ia.power : ia.rawPower, inner));
        }
        // position: the wrapper's getCurrentPosition, else the inner motor's; a servo's getPosition (0..1)
        if (a.currentPosition != null) {
            s.position.put(call(a.currentPosition, motor));
        } else if (ia != null && ia.currentPosition != null) {
            s.position.put(call(ia.currentPosition, inner));
        } else if (a.position != null) {
            s.servoPosition.units("0..1").put(call(a.position, motor));
        } else if (ia != null && ia.position != null) {
            s.servoPosition.units("0..1").put(call(ia.position, inner));
        }
        // velocity: a public getVelocity, else getCorrectedVelocity, else the inner motor's
        m = a.velocity != null ? a.velocity : a.correctedVelocity;
        if (m != null) {
            s.velocity.put(call(m, motor));
        } else if (ia != null && (ia.velocity != null || ia.correctedVelocity != null)) {
            s.velocity.put(call(ia.velocity != null ? ia.velocity : ia.correctedVelocity, inner));
        }
        if (current) {
            if (a.current != null) {
                putCurrent(s, a.current.invoke(motor, a.amps));
            } else if (ia != null && ia.current != null) {
                putCurrent(s, ia.current.invoke(inner, ia.amps));
            }
        }
    }

    private static void putCurrent(Slot s, Object v) {
        s.current.put(v instanceof Number ? ((Number) v).doubleValue() : Double.NaN);
    }

    /** The first element of a motor group, or null. */
    private static Object leader(Iterable<?> group) {
        Iterator<?> it = group.iterator();
        return it != null && it.hasNext() ? it.next() : null;
    }
}
