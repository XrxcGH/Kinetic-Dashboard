package com.kinetic.core;

import com.kinetic.KineticRoles;
import com.kinetic.KineticTunable;

/** @KineticTunable fixture for TunableAnnotationTest. */
@KineticTunable(label = "Shooter constants", description = "Flywheel settings.")
public class TunAnnFixture {
    @KineticTunable(label = "Flywheel kP", units = "power per tps", min = 0, max = 2, step = 0.001,
            description = "Proportional gain.", role = KineticRoles.GAIN)
    public static double KP = 0.1;

    @KineticTunable(units = "in", whileRunning = false)
    public static double WHEEL = 4.0;

    @KineticTunable(min = 5, max = 1)
    public static double BAD_RANGE = 3;

    @KineticTunable(min = 0, max = 2)
    public static double OUTSIDE = 3;

    @KineticTunable(step = -1)
    public static double BAD_STEP = 1;

    @KineticTunable(min = 0, max = 1)
    public static String NOT_NUMBER = "x";

    @KineticTunable(min = 0, max = 100)
    public static int[] TABLE = {10, 20};

    @KineticTunable(min = 0)
    public static int COUNT = 3;

    @KineticTunable(exclude = true)
    public static double HIDDEN = 1;

    public static double PLAIN = 1;

    @KineticTunable(exclude = true)
    public static class Secret {
        public static double S = 1;
    }

    public static class Inner {
        @KineticTunable(max = 10)
        public static double LIMIT = 5;
    }

    static void reset() {
        KP = 0.1;
        WHEEL = 4.0;
        BAD_RANGE = 3;
        OUTSIDE = 3;
        BAD_STEP = 1;
        NOT_NUMBER = "x";
        TABLE = new int[]{10, 20};
        COUNT = 3;
        HIDDEN = 1;
        PLAIN = 1;
        Secret.S = 1;
        Inner.LIMIT = 5;
    }
}
