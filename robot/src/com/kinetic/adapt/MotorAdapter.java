// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

/** Motors and servos: power, position, velocity, and current. */
final class MotorAdapter {
    private MotorAdapter() {
    }

    private static final class MotorAccess {
        final Method power, currentPosition, position, velocity;
        final Reflect.Call current;
        final String key;

        MotorAccess(Class<?> c) {
            key = "Kinetic.motor: " + c.getName();
            power = Reflect.method(c, "getPower", 0);
            currentPosition = Reflect.method(c, "getCurrentPosition", 0);
            position = currentPosition != null ? null : Reflect.method(c, "getPosition", 0);
            velocity = Reflect.method(c, "getVelocity", 0);
            current = Reflect.enumMethod(c, "getCurrent", "AMPS", "CurrentUnit");
            if (power == null && currentPosition == null && position == null && velocity == null) {
                Reflect.note(key, key + " has no getPower(), getCurrentPosition(), getPosition(), or getVelocity(); "
                        + "nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, MotorAccess> MOTORS = new ConcurrentHashMap<Class<?>, MotorAccess>();

    /** See {@link KineticAdapters#motor(String, Object, boolean)}. */
    static void publish(String name, Object motor, boolean current) {
        if (Reflect.off()) return;
        try {
            if (motor == null || name == null || name.isEmpty()) {
                Reflect.note("motor:null", "Kinetic.motor: the motor or its name is null; nothing published");
                return;
            }
            Class<?> c = motor.getClass();
            MotorAccess a = MOTORS.get(c);
            if (a == null) {
                a = new MotorAccess(c);
                MOTORS.putIfAbsent(c, a);
            }
            Out.Motor o = Out.motor(name);
            if (a.power != null) putIfNumber(o.power, Reflect.invokeDouble(motor, a.power, a.key));
            if (a.currentPosition != null) putIfNumber(o.position, Reflect.invokeDouble(motor, a.currentPosition, a.key));
            else if (a.position != null) putIfNumber(o.servoPosition, Reflect.invokeDouble(motor, a.position, a.key));
            if (a.velocity != null) putIfNumber(o.velocity, Reflect.invokeDouble(motor, a.velocity, a.key));
            if (current && a.current != null) putIfNumber(o.current, Reflect.invokeDouble(motor, a.current, a.key));
        } catch (Throwable t) {
            Reflect.fail("Kinetic.motor", t);
        }
    }

    private static void putIfNumber(Out.Slot s, double v) {
        if (!Double.isNaN(v)) s.put(v);
    }
}
