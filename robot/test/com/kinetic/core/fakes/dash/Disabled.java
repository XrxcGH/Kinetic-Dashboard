package com.kinetic.core.fakes.dash;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Synthetic stand-in for an annotation named {@code Disabled} (the SDK's is
 * {@code com.qualcomm.robotcore.eventloop.opmode.Disabled}). Written from scratch for TunablesAnnotationsTest.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface Disabled {
}
