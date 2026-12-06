package com.kinetic.adapt.fakes.nextftc;

import java.util.List;

/**
 * Synthetic stand-in for NextFTC v2's {@code TelemetryEntry} (member names only): every log method takes a timestamp in
 * microseconds, then the value.
 */
public interface TelemetryEntry {
    void logBoolean(long timestampMicros, boolean value);

    void logInteger(long timestampMicros, long value);

    void logFloat(long timestampMicros, float value);

    void logDouble(long timestampMicros, double value);

    void logString(long timestampMicros, String value);

    void logDoubleArray(long timestampMicros, double[] value);

    void logFloatArray(long timestampMicros, float[] value);

    void logIntegerArray(long timestampMicros, long[] value);

    void logStringArray(long timestampMicros, List<String> value);

    void logStruct(long timestampMicros, Object schema, Object value);
}
