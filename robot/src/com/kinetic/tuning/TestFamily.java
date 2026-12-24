// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.TestHandler;

import java.util.List;
import java.util.Map;

/**
 * One target kind's tests: the drive tests ({@link DriveFamily}) or the mechanism tests ({@link MechanismFamily}).
 * Implementations never throw from the methods that return maps or {@code void}.
 */
interface TestFamily extends KineticTestRunner.Clock {
    /** {@link TestHandler#KIND_DRIVE} or {@link TestHandler#KIND_MECHANISM}. */
    String kind();

    /** A new procedure; throws with a readable message for an unknown or reserved kind. */
    TestProcedure create(String test) throws Exception;

    /** {@code testApply}: {@code {target, before, after, readBack, applies, error}}. */
    Map<String, Object> apply(Map<String, Object> target, Object value);

    /** {@code testRead}: like {@link #apply}, with before = after = readBack. */
    Map<String, Object> read(Map<String, Object> target);

    /** True when {@code testRebuild} applies to this kind (drive only). */
    boolean canRebuild();

    /** {@code testRebuild}: {@code {factory, ok, className, error}}. */
    Map<String, Object> rebuild(String factory);

    /** Zero every output directly (never only through a team follower). */
    void stopDirect();

    /** Names of the motors the test drives, from its params (for the current check). */
    void drivenMotors(Map<String, Object> params, List<String> out);

    /** Battery volts, or NaN when unknown. */
    double batteryVolts();

    /** The time cap (s) when the params give none; the procedure's own default is at most this. */
    double defaultTimeCapS();

    /** A message when a non-finite output was replaced by zero since the last call (then cleared), else null. */
    String takeNonFinite();
}
