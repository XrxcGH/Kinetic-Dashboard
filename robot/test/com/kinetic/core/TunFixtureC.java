package com.kinetic.core;

/** Tunables test fixture registered before the server starts. */
public class TunFixtureC {
    public enum Mode {
        SLOW, FAST
    }

    public static double GAIN = 1.0;
    public static Mode MODE = Mode.SLOW;
    public static final int LIMIT = 5;
}
