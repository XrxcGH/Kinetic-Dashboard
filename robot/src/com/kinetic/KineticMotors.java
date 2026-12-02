package com.kinetic;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Backs {@link Kinetic#motor(String, Object, boolean)}: reads a DcMotor, DcMotorEx, Servo, or CRServo through reflection
 * (no SDK type in this package), with the methods looked up once per class. Read-only getters only: nothing here ever
 * changes the device.
 */
final class KineticMotors {
    private KineticMotors() {
    }

    private static final Object[] NO_ARGS = new Object[0];

    /** The getters a class has (null = absent). */
    static final class Access {
        Method power, currentPosition, velocity, position, current;
        Object amps; // the AMPS constant of getCurrent's parameter type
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
        a.currentPosition = getter(c, "getCurrentPosition");
        a.velocity = getter(c, "getVelocity");
        a.position = a.currentPosition == null ? getter(c, "getPosition") : null;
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
            Access a = access(motor.getClass());
            if (a.power == null && a.currentPosition == null && a.velocity == null && a.position == null) {
                Kinetic.logOnce("motor:" + name + ":" + motor.getClass().getName(), "warn", "Kinetic.motor(" + name
                        + "): " + motor.getClass().getName() + " has no getPower(), getCurrentPosition(), getVelocity(),"
                        + " or getPosition(); nothing published");
                return;
            }
            Slot s = slot(name);
            if (a.power != null) s.power.put(call(a.power, motor));
            if (a.currentPosition != null) s.position.put(call(a.currentPosition, motor));
            if (a.position != null) s.servoPosition.units("0..1").put(call(a.position, motor));
            if (a.velocity != null) s.velocity.put(call(a.velocity, motor));
            if (current && a.current != null) {
                Object v = a.current.invoke(motor, a.amps);
                s.current.put(v instanceof Number ? ((Number) v).doubleValue() : Double.NaN);
            }
        } catch (Throwable t) {
            Kinetic.failOnce("motor", name, t);
        }
    }
}
