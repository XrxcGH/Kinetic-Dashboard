package com.kinetic.core;

/** Test-only access to InputsPublisher's class cache (tests in other packages use it). */
public final class InputsTestAccess {
    private InputsTestAccess() {
    }

    /** Forgets every cached class and binding. */
    public static void clear() {
        InputsPublisher.clear();
    }

    /** How many classes were scanned by reflection since the last clear. */
    public static int scans() {
        return InputsPublisher.SCANS.get();
    }
}
