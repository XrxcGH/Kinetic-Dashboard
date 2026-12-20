package com.kinetic.desktop.hardware;

import com.qualcomm.robotcore.hardware.HardwareMap;

/**
 * The hook the desktop SDK's {@code HardwareMap} calls when the code asks for a device the robot's configuration does
 * not have ("config file, then auto"). A resolver may add a simulated device under that name (and say so to the user);
 * the map then looks again. Only {@code get} calls it: {@code tryGet} returns null as on a robot, since code uses it to
 * test for optional devices.
 */
public final class MissingDevices {
    /** Adds a device named {@code name} of a type assignable to {@code type} to {@code map}, or returns false. */
    public interface Resolver {
        boolean resolve(HardwareMap map, Class<?> type, String name);
    }

    private static volatile Resolver resolver;

    private MissingDevices() {
    }

    public static void install(Resolver r) {
        resolver = r;
    }

    public static Resolver resolver() {
        return resolver;
    }

    /** Called by the desktop SDK's HardwareMap; true when the resolver added the device. */
    public static boolean resolve(HardwareMap map, Class<?> type, String name) {
        Resolver r = resolver;
        if (r == null) return false;
        try {
            return r.resolve(map, type, name);
        } catch (RuntimeException e) {
            com.qualcomm.robotcore.util.RobotLog.ee("Kinetic", e, "could not create the missing device \"%s\"", name);
            return false;
        }
    }
}
