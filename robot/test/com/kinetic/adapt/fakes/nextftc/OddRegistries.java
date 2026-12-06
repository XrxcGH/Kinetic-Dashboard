package com.kinetic.adapt.fakes.nextftc;

/** Registries of shapes Kinetic cannot use, for the "never throws" tests (synthetic). */
public final class OddRegistries {
    private OddRegistries() {
    }

    /** A register method that takes no backend interface. */
    public static class NoInterface {
        public int calls;

        public void register(Object backend, String... prefixes) {
            calls++;
        }
    }

    /** A register method that throws. */
    public static class Throwing {
        public void register(TelemetryBackend backend, String... prefixes) {
            throw new IllegalStateException("synthetic failure");
        }
    }

    /** A backend interface whose entry method returns a class, not an interface. */
    public interface ClassEntryBackend extends AutoCloseable {
        Object entry(String path, TelemetryType type, java.util.Map<String, Object> properties);
    }

    /** A registry for {@link ClassEntryBackend}. */
    public static class ClassEntry {
        public int calls;

        public void register(ClassEntryBackend backend, String... prefixes) {
            calls++;
        }
    }

    /** A telemetry object without a registry getter. */
    public static final class NoGetter {
        private NoGetter() {
        }
    }
}
