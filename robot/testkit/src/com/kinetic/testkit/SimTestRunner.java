package com.kinetic.testkit;

import java.util.function.BooleanSupplier;

/**
 * What a simulation test drives: one call per robot loop. Each loop runs the test's loop body (team code reads its
 * sensors and sets its outputs), then the simulation advances one loop period with those outputs. {@link SteppedRunner}
 * is the testkit's own runner (fixed steps on a {@link KineticSimHardware}); a later Kinetic simulator runner can take
 * its place behind this interface, so tests written against it keep working.
 *
 * <p>Java 8, SDK-free.
 */
public interface SimTestRunner {
    /** The loop period (s). */
    double loopS();

    /** Simulated time (s). */
    double timeS();

    /** One loop: {@code loop} runs, then the simulation advances {@link #loopS()}. */
    void step(Runnable loop);

    /** Runs {@code loop} every period for {@code seconds} of simulated time (rounded up to whole loops). */
    void run(double seconds, Runnable loop);

    /**
     * Runs {@code loop} every period until {@code done} reads true (checked before each loop) or {@code timeoutS} of
     * simulated time passes. Returns true when {@code done} read true.
     */
    boolean runUntil(BooleanSupplier done, double timeoutS, Runnable loop);
}
