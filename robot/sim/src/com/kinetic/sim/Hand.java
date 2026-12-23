// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import static com.kinetic.sim.SimMath.clamp;

/**
 * A hand on a simulated mechanism (simDrag): while it holds, it carries the load and pulls the mechanism to its
 * target with a stiff, well-damped spring (natural frequency {@link MechanismRig#HAND_WN}), never harder than its
 * limit, so the motors (braked or floating) still resist as they would a person's hand.
 */
final class Hand {
    double target = Double.NaN, k, d, max;
    double anchorRaw, anchorValue;

    /** Spring and damping for a mechanism of {@code inertia} (native units), at most {@code maxTorque}. */
    void tune(double inertia, double maxTorque) {
        double wn = MechanismRig.HAND_WN;
        k = inertia * wn * wn;
        d = 2 * inertia * wn;
        max = maxTorque;
    }

    boolean holding() {
        return !Double.isNaN(target);
    }

    void hold(double t) {
        target = t;
    }

    void anchor(double raw, double value) {
        anchorRaw = raw;
        anchorValue = value;
    }

    void release() {
        target = Double.NaN;
    }

    /** The external torque: {@code load} when not holding, else the hand's pull (it carries the load). */
    double torque(double load, double position, double velocity) {
        if (Double.isNaN(target)) return load;
        return clamp(k * (target - position) - d * velocity, -max, max);
    }
}
