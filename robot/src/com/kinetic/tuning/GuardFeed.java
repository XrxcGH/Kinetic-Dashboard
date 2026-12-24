// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticTestGuard;

/**
 * A procedure that reports what the solo guard checks every step. Without it the guard checks only the keys, competition
 * mode, and the time.
 */
interface GuardFeed {
    /** The largest |power| the procedure commanded in its last step (after its cap), or 0. */
    double guardPower();

    /** The measured speed: in/s for drive tests, encoder ticks/s for mechanism tests; NaN when unknown. */
    double guardSpeed();

    /**
     * Drive tests: the measured turn rate in rad/s (either sign; NaN when unknown or for mechanism tests), so a
     * turn in place counts as moving ({@link KineticTestGuard#mustStop(Object, Object, double, double, double)}).
     */
    double guardTurnRate();

    /**
     * Mechanism tests: the top encoder speed for the 2% stall rule (ticks/s), above 0: the measured top speed, or,
     * before one is measured (MAX_SPEED), the motor's rated maximum. A mechanism test that reports 0 or less is
     * refused in a solo run. Drive tests: ignored (the guard form follows {@link TestFamily#kind()}).
     */
    double guardTopSpeed();

    /**
     * True for a test whose power rises slowly from 0 (the ramps): the stall rule starts after the first motion
     * ({@link KineticTestGuard#stallAfterMotion(boolean)}). Read once at the start.
     */
    boolean guardStallAfterMotion();
}
