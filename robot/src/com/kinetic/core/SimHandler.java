// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Simulator-only hook for the {@code simFault} and {@code simDrag} commands (docs/protocol.md, "Tuning tests"). Only
 * KineticSim registers one; on a robot none is registered and {@link KineticCore} refuses both commands. The hello lists
 * {@code features.simFaults} and {@code features.simDrag} from {@link #faults()} and {@link #drag()}. Internal: not a
 * team API. Java 8, no lambdas; methods throw with a readable message to refuse a command.
 */
public interface SimHandler {
    /** True when {@link #simFault} is supported ({@code hello.features.simFaults}). */
    boolean faults();

    /** True when {@link #simDrag} is supported ({@code hello.features.simDrag}). */
    boolean drag();

    /**
     * Turn one {@code SimFaults} flag on or off. {@code value} is {@code NaN} when the command carried none. Returns
     * the reply data (a Map, or null).
     */
    Object simFault(String flag, boolean on, double value) throws Exception;

    /**
     * Hold mechanism {@code group} at {@code value} (its units) while the student drags it in the app; {@code done} =
     * released. Returns the reply data (a Map, or null).
     */
    Object simDrag(String group, double value, boolean done) throws Exception;
}
