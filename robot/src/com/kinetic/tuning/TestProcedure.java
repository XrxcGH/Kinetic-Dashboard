// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

/**
 * One test kind as a per-loop state machine. The runner ({@code KineticTestRunner}) owns the guards (STOP, heartbeat,
 * time cap, power guard, NaN guard) and calls {@link #step} once per OpMode loop; a procedure only drives, measures,
 * and fills its sample row ({@link #row}). Package-private: the drive ({@code DriveTests}) and mechanism
 * ({@code MechanismTests}) test families implement it. Java 8, no lambdas, no default methods.
 */
interface TestProcedure {
    /** {@link #step} result: keep running. */
    int RUNNING = 0;
    /** {@link #step} result: finished normally; {@link #result()} holds the outcome. */
    int DONE = 1;
    /** {@link #step} result: stopped by the procedure's own check; {@link #result()} says why. */
    int FAULT = 2;

    /** Sample column names, the first being the time (up to 32), declared at start (testSamples.columns). */
    String[] columns();

    /** Begin with the testStart params; {@code nowNanos} from the IO clock. Throws with a readable message to refuse. */
    void start(Map<String, Object> params, long nowNanos) throws Exception;

    /** One loop: {@link #RUNNING}, {@link #DONE}, or {@link #FAULT}. Never throws. */
    int step(long nowNanos);

    /** Zero every output this procedure drives, right now. Never throws. */
    void stopOutputs();

    /** The testResult values (numbers, strings, lists), or a message on FAULT. Never null after DONE or FAULT. */
    Map<String, Object> result();

    /**
     * Copies the newest sample row (the {@link #columns()} in order) into {@code dst}; returns the column count, or 0
     * when no new row is ready since the last call. The runner calls it once per step. Never throws.
     */
    int row(double[] dst);

    /**
     * Live readouts for {@code testProgress}: {@code message} (the phase, one phrase) and numbers for {@code values}
     * (anything else is ignored). May be null. Never throws.
     */
    Map<String, Object> progress();

    /**
     * True when the test drives outputs, so the runner requires hold-to-run ({@code testHeartbeat.held}) and refuses a
     * battery below 12.0 V; false for hand tests that keep every output at zero (pushes, SWEEP). Read after
     * {@link #start}.
     */
    boolean powered();
}
