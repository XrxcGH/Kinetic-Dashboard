// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Pedro Pathing 3's ConfigVar (synthetic): {@link #set} stores without a check, and the check runs on
 * every {@link #get}, which throws for a value the library would refuse. Drive Tuning's live apply relies on exactly
 * this (set, then get in a guard, then set back on a refusal).
 */
public final class ConfigVar<T> {
    /** The library's check on a value; null = any value. */
    public interface Check<T> {
        /** Null when {@code value} is fine, else why not (one sentence). */
        String problem(T value);
    }

    private T value;
    private final Check<T> check;

    public ConfigVar(T value, Check<T> check) {
        this.value = value;
        this.check = check;
    }

    public ConfigVar(T value) {
        this(value, null);
    }

    public void set(T value) {
        this.value = value;
    }

    public T get() {
        String p = check == null ? null : check.problem(value);
        if (p != null) throw new IllegalStateException(p);
        return value;
    }

    /** A check that the value is a number above zero. */
    public static <N extends Number> Check<N> positive(final String name) {
        return new Check<N>() {
            @Override
            public String problem(N v) {
                return v != null && v.doubleValue() > 0 ? null : name + " must be above zero.";
            }
        };
    }

    @Override
    public String toString() {
        return String.valueOf(value);
    }
}
