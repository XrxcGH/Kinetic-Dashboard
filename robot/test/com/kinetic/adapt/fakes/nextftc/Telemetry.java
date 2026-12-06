package com.kinetic.adapt.fakes.nextftc;

/** Synthetic stand-in for NextFTC v2's {@code Telemetry} object: a static {@code getRegistry()} (member names only). */
public final class Telemetry {
    private Telemetry() {
    }

    private static TelemetryRegistry registry = new TelemetryRegistry();

    public static TelemetryRegistry getRegistry() {
        return registry;
    }

    /** A fresh registry (tests only). */
    public static void resetForTests() {
        registry = new TelemetryRegistry();
    }
}
