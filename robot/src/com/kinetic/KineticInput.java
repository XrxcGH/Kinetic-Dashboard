// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Describes one field of an inputs object for {@link Kinetic#inputs(String, Object)}: a role that lets the app's cards
 * and tuners find the value, and units shown next to it. Both are optional; a field without the annotation is published
 * with no metadata. Read once per class (the first time an object of that class is published); it costs nothing per
 * loop.
 *
 * <pre>
 *   public static class LiftInputs {
 *       &#64;KineticInput(role = KineticRoles.POSITION, units = "in")
 *       public double position;
 *       &#64;KineticInput(role = KineticRoles.VELOCITY, units = "in/s")
 *       public double velocity;
 *       &#64;KineticInput(role = KineticRoles.APPLIED_VOLTS, units = "V")
 *       public double appliedVolts;
 *       public boolean atBottom;
 *   }
 *   ...
 *   io.updateInputs(inputs);
 *   Kinetic.inputs("Lift", inputs);   // Lift/position (role position, in), Lift/velocity, ...
 * </pre>
 *
 * <p>A field with a role also gets {@code meta.group} = the group name ("Lift"), as the structured helpers do, so a
 * card that looks for a role in one group finds it. The annotation is a plain Java 8 runtime annotation (no annotation
 * processor), so it works in Android Studio and in OnBot Java.
 */
@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.FIELD)
public @interface KineticInput {
    /** What the value means (a {@link KineticRoles} constant, or any string); empty = no role. */
    String role() default "";

    /** Units shown next to the value ("in", "ticks/s", "deg", "V"); empty = none. */
    String units() default "";
}
