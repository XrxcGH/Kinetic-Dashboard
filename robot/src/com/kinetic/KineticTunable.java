// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Describes a live-tunable constant for the Kinetic app: a label, units, a range the ROBOT enforces, a step, a sentence of
 * help, and a role that lets tuner widgets find it. Read only by {@link Kinetic#tunables(Class[])}; it costs nothing at
 * run time otherwise.
 *
 * <pre>
 *   public static class Shooter {
 *       &#64;KineticTunable(label = "Flywheel kP", min = 0, max = 2, step = 0.001, role = KineticRoles.GAIN,
 *               description = "Proportional gain of the flywheel velocity loop.")
 *       public static double kP = 0.1;
 *
 *       &#64;KineticTunable(units = "in", whileRunning = false)
 *       public static double WHEEL_DIAMETER = 4.09;
 *   }
 * </pre>
 *
 * <p>On a field: every element is used. On a class: only {@link #label()}, {@link #description()}, and
 * {@link #exclude()} are used (the group's label and description shown in the app, or leaving the class and its nested
 * classes out of tuning).
 *
 * <p>Robot-side rules (the app is never trusted to enforce them):
 * <ul>
 *   <li>A value outside {@code [min, max]} is refused with a readable message (every element of an array is checked),
 *       and a saved value outside the range is ignored at start with a warning.</li>
 *   <li>{@code whileRunning = false}: changing, saving, or reverting the field is refused while an OpMode is RUNNING
 *       (INIT is allowed). Use it for values that must not change under a moving robot: a gear ratio, a limit, a zero.</li>
 *   <li>An invalid annotation (min &gt; max, a non-finite or negative step, a range on a field that is not a number, or a
 *       code value outside the range) never throws: it is logged once and the field is published as undeclared
 *       ({@code declared: false}) without a range.</li>
 * </ul>
 *
 * <p>The annotation is a plain Java 8 runtime annotation (no annotation processor), so it works in Android Studio and in
 * OnBot Java. A class that uses it needs the {@code com.kinetic} package in the project.
 */
@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target({ElementType.FIELD, ElementType.TYPE})
public @interface KineticTunable {
    /** Short display name; empty = the field name. */
    String label() default "";

    /** Units shown next to the value ("in", "ticks/s", "deg"); empty = none. */
    String units() default "";

    /** Lowest value the robot accepts; negative infinity = no lower bound. */
    double min() default Double.NEGATIVE_INFINITY;

    /** Highest value the robot accepts; positive infinity = no upper bound. */
    double max() default Double.POSITIVE_INFINITY;

    /** Increment for the app's slider and arrows; 0 = the app decides (1 for whole-number fields). */
    double step() default 0;

    /** One sentence shown as help in the app. */
    String description() default "";

    /** What the value means, for tuner widgets (a {@link KineticRoles} constant such as "gain" or "setpoint"). */
    String role() default "";

    /** false: the robot refuses a change (and a save or revert) while an OpMode is RUNNING. */
    boolean whileRunning() default true;

    /** true: this field (or this class and its nested classes) is not tunable at all. */
    boolean exclude() default false;
}
