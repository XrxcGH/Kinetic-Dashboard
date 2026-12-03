package com.kinetic.tuning.fakes;

/**
 * A ConfigVar-like holder that validates when read, as some libraries do: {@link #set} stores anything, and
 * {@link #get} throws for a negative number. Synthetic.
 */
public final class ConfigVar<T> {
    private Object value;

    public ConfigVar(T initial) {
        value = initial;
    }

    public void set(Object v) {
        value = v;
    }

    @SuppressWarnings("unchecked")
    public T get() {
        if (value instanceof Number && ((Number) value).doubleValue() < 0) {
            throw new IllegalArgumentException("the value must not be negative");
        }
        return (T) value;
    }
}
