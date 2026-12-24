package com.kinetic.ftc;

/** The hub's wall clock, which a check can set. compile-ftc.ps1 puts it in place of System.currentTimeMillis(). */
public final class WallClock {
    static volatile long shiftMs;

    public static long now() {
        return System.currentTimeMillis() + shiftMs;
    }

    private WallClock() {
    }
}
