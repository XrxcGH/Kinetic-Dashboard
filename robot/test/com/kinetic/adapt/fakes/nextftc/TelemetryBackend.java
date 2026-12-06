package com.kinetic.adapt.fakes.nextftc;

import java.util.Map;

/** Synthetic stand-in for NextFTC v2's {@code TelemetryBackend} (member names only). */
public interface TelemetryBackend extends AutoCloseable {
    TelemetryEntry entry(String path, TelemetryType type, Map<String, Object> properties);
}
