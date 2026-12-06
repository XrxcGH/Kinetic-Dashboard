package com.kinetic.adapt.fakes.panels;

import java.lang.reflect.Field;

/**
 * Synthetic stand-in for one entry of Panels' configurables list (written for these tests, not copied): it holds the
 * Java field it stands for, read through {@link #getReference()}.
 */
public final class GenericField {
    private final Field reference;

    public GenericField(Field reference) {
        this.reference = reference;
    }

    public Field getReference() {
        return reference;
    }
}
