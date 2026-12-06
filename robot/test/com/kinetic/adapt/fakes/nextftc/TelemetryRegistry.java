package com.kinetic.adapt.fakes.nextftc;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Synthetic stand-in for NextFTC v2's {@code TelemetryRegistry} (member names only): {@code register(backend,
 * prefixes...)}, {@code unregister}, and {@code reset()} (closes every backend). The {@code log} helpers fan a value
 * out to every backend the way a registry would: one {@code entry(path, ...)} per backend and path, then the typed log
 * call.
 */
public class TelemetryRegistry {
    public final List<TelemetryBackend> backends = new ArrayList<TelemetryBackend>();
    public final List<String[]> prefixes = new ArrayList<String[]>();
    private final Map<TelemetryBackend, Map<String, TelemetryEntry>> entries =
            new HashMap<TelemetryBackend, Map<String, TelemetryEntry>>();
    public int entryCalls;

    public void register(TelemetryBackend backend, String... prefixes) {
        backends.add(backend);
        this.prefixes.add(prefixes);
    }

    public boolean unregister(TelemetryBackend backend) {
        entries.remove(backend);
        return backends.remove(backend);
    }

    public void reset() throws Exception {
        for (TelemetryBackend b : new ArrayList<TelemetryBackend>(backends)) b.close();
        backends.clear();
        entries.clear();
    }

    /** The entry of {@code backend} for {@code path}, made once. */
    public TelemetryEntry entry(TelemetryBackend backend, String path, TelemetryType type) {
        Map<String, TelemetryEntry> m = entries.get(backend);
        if (m == null) {
            m = new HashMap<String, TelemetryEntry>();
            entries.put(backend, m);
        }
        TelemetryEntry e = m.get(path);
        if (e == null) {
            entryCalls++;
            e = backend.entry(path, type, new HashMap<String, Object>());
            m.put(path, e);
        }
        return e;
    }

    public void logDouble(String path, double v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.DOUBLE).logDouble(1L, v);
    }

    public void logInteger(String path, long v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.INTEGER).logInteger(1L, v);
    }

    public void logFloat(String path, float v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.FLOAT).logFloat(1L, v);
    }

    public void logBoolean(String path, boolean v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.BOOLEAN).logBoolean(1L, v);
    }

    public void logString(String path, String v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.STRING).logString(1L, v);
    }

    public void logDoubleArray(String path, double[] v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.DOUBLE_ARRAY).logDoubleArray(1L, v);
    }

    public void logIntegerArray(String path, long[] v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.DOUBLE_ARRAY).logIntegerArray(1L, v);
    }

    public void logStringArray(String path, List<String> v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.STRING_ARRAY).logStringArray(1L, v);
    }

    public void logStruct(String path, Object schema, Object v) {
        for (TelemetryBackend b : backends) entry(b, path, TelemetryType.STRUCT).logStruct(1L, schema, v);
    }
}
