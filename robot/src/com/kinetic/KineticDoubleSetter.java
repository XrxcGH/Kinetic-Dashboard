// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Applies a number edited in the app, for {@link Kinetic#tunable(String, KineticDoubleGetter, KineticDoubleSetter)}.
 * A single-method interface: pass a lambda ({@code v -> pid.kP = v}) or an anonymous class. Called only on the thread
 * that calls {@code Kinetic.tunable}, never on a network thread.
 */
public interface KineticDoubleSetter {
    void set(double value);
}
