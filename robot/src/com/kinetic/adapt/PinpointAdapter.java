// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;

import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.nameOr;

/** The goBILDA Pinpoint: pose, velocity, and device status. */
final class PinpointAdapter {
    private PinpointAdapter() {
    }

    /** Members of one Pinpoint driver class: SDK 10+ unit-argument getters, else the older no-argument (mm) getters. */
    private static final class PinpointAccess {
        final Reflect.Call posX, posY, heading, velX, velY, headingVel;
        final Method lPosX, lPosY, lHeading, lVelX, lVelY, lHeadingVel, status;
        final boolean modern, legacy;
        final String key;

        PinpointAccess(Class<?> c) {
            key = "Kinetic.pinpoint: " + c.getName();
            posX = Reflect.enumMethod(c, "getPosX", "INCH", "DistanceUnit");
            posY = Reflect.enumMethod(c, "getPosY", "INCH", "DistanceUnit");
            heading = Reflect.enumMethod(c, "getHeading", "RADIANS", "AngleUnit");
            velX = Reflect.enumMethod(c, "getVelX", "INCH", "DistanceUnit");
            velY = Reflect.enumMethod(c, "getVelY", "INCH", "DistanceUnit");
            headingVel = Reflect.enumMethod(c, "getHeadingVelocity", "RADIANS", "UnnormalizedAngleUnit");
            lPosX = Reflect.method(c, "getPosX", 0);
            lPosY = Reflect.method(c, "getPosY", 0);
            lHeading = Reflect.method(c, "getHeading", 0);
            lVelX = Reflect.method(c, "getVelX", 0);
            lVelY = Reflect.method(c, "getVelY", 0);
            lHeadingVel = Reflect.method(c, "getHeadingVelocity", 0);
            status = Reflect.method(c, "getDeviceStatus", 0);
            modern = posX != null && posY != null && heading != null;
            legacy = !modern && lPosX != null && lPosY != null && lHeading != null;
            if (!modern && !legacy) {
                Reflect.note(key, key + " has no getPosX(DistanceUnit) or getPosX(); nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, PinpointAccess> PINPOINT = new ConcurrentHashMap<Class<?>, PinpointAccess>();

    /** See {@link KineticAdapters#pinpoint(Object, String)}. */
    static void publish(Object driver, String poseName) {
        if (Reflect.off()) return;
        try {
            if (driver == null) {
                Reflect.note("pinpoint:null", "Kinetic.pinpoint: the driver is null; nothing published");
                return;
            }
            Class<?> c = driver.getClass();
            PinpointAccess a = PINPOINT.get(c);
            if (a == null) {
                a = new PinpointAccess(c);
                PINPOINT.putIfAbsent(c, a);
            }
            if (!a.modern && !a.legacy) return;
            Out.Odom o = Out.odom(nameOr(poseName, "Pinpoint"));
            double x, y, h, vx, vy, w;
            if (a.modern) {
                x = Reflect.invokeDouble(driver, a.posX, a.key);
                y = Reflect.invokeDouble(driver, a.posY, a.key);
                h = Reflect.invokeDouble(driver, a.heading, a.key);
                vx = Reflect.invokeDouble(driver, a.velX, a.key);
                vy = Reflect.invokeDouble(driver, a.velY, a.key);
                w = Reflect.invokeDouble(driver, a.headingVel, a.key);
            } else {
                x = Reflect.invokeDouble(driver, a.lPosX, a.key) * Kinetic.Units.IN_PER_MM;
                y = Reflect.invokeDouble(driver, a.lPosY, a.key) * Kinetic.Units.IN_PER_MM;
                h = Reflect.invokeDouble(driver, a.lHeading, a.key);
                vx = Reflect.invokeDouble(driver, a.lVelX, a.key) * Kinetic.Units.IN_PER_MM;
                vy = Reflect.invokeDouble(driver, a.lVelY, a.key) * Kinetic.Units.IN_PER_MM;
                w = Reflect.invokeDouble(driver, a.lHeadingVel, a.key);
            }
            o.pose(x, y, h, -1, null, true);
            o.velocity(vx, vy, w, true);
            if (a.status != null) o.status(Reflect.enumName(Reflect.invoke(driver, a.status, Reflect.NO_ARGS, a.key)));
        } catch (Throwable t) {
            Reflect.fail("Kinetic.pinpoint", t);
        }
    }
}
