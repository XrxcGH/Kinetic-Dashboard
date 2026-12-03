package com.kinetic.tuning.fakes;

/** Team-shaped constants: static fields, a nested instance holder, a nested class, and config objects (synthetic). */
public final class TeamConstants {
    public static double kV = 0.01;
    public static int ticks = 5;
    public static final double FIXED = 2;
    public static Direction direction = Direction.FORWARD;
    public static Params PARAMS = new Params();
    public static final TeamConfig config = new TeamConfig();
    public static Controller translational = Controller.proportional(0.1);

    /** A nested instance holder, as Road Runner's drive classes keep their parameters. */
    public static class Params {
        public double inPerTick = 1;
        public double trackWidthTicks = 100;
    }

    /** A nested class with its own static field. */
    public static final class Inner {
        public static double gain = 0.5;
    }

    private TeamConstants() {
    }
}
