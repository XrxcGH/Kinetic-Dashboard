package com.kinetic.core.fakes.dash;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Synthetic stand-in for FTC Dashboard's {@code @Config}, shaped from its public API (a class annotation with an
 * optional group name). Written from scratch for TunablesAnnotationsTest; no FTC Dashboard code.
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.TYPE)
public @interface Config {
    String value() default "";
}
