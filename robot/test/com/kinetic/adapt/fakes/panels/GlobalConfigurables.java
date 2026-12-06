package com.kinetic.adapt.fakes.panels;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Synthetic stand-in for Panels' global configurables object, a Kotlin object (one static {@code INSTANCE}); written
 * for these tests, not copied. Tests fill the list {@link #getJvmFields()} returns (Panels' own filtering, such as an
 * ignored field or a nested class that is not configurable, is modeled by leaving those out) and read back every
 * {@link #refreshClass(Class)} call.
 */
public final class GlobalConfigurables {
    public static final GlobalConfigurables INSTANCE = new GlobalConfigurables();

    private final List<GenericField> jvmFields = new ArrayList<GenericField>();
    private final List<Class<?>> refreshed = Collections.synchronizedList(new ArrayList<Class<?>>());

    public List<GenericField> getJvmFields() {
        return jvmFields;
    }

    public void refreshClass(Class<?> c) {
        refreshed.add(c);
    }

    /** Every class passed to {@link #refreshClass(Class)}, in order (tests). */
    public List<Class<?>> refreshed() {
        return refreshed;
    }

    /** Empties the field list and the refresh record (tests). */
    public void reset() {
        jvmFields.clear();
        refreshed.clear();
    }
}
