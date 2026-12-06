package com.kinetic.adapt.fakes.nextftc;

/**
 * Synthetic stand-in for NextFTC v2's {@code OpModeHook} (member names only): a call after the OpMode is built, then
 * before and after the INIT loop, START, each loop, and the end.
 */
public interface OpModeHook {
    void afterConstruction(Object opMode);

    void beforeDisabled();

    void afterDisabled();

    void beforeStart();

    void afterStart();

    void beforePeriodic();

    void afterPeriodic();

    void beforeEnd();

    void afterEnd();
}
