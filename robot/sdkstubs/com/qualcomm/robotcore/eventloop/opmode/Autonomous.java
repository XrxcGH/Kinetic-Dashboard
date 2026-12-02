// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API).
// Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
package com.qualcomm.robotcore.eventloop.opmode;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
public @interface Autonomous {
    String name() default "";

    String group() default "";

    String preselectTeleOp() default "";
}
