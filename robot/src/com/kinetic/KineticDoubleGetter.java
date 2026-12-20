// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Reads a number the robot code owns, for {@link Kinetic#tunable(String, KineticDoubleGetter, KineticDoubleSetter)}.
 * A single-method interface: pass a lambda ({@code () -> pid.kP}) or an anonymous class. Called on the thread that calls
 * {@code Kinetic.tunable}.
 */
public interface KineticDoubleGetter {
    double get();
}
