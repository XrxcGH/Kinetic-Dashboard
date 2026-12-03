package org.firstinspires.ftc.teamcode;

// Synthetic test fixture: two localizers in one file, each with its own Params and the same field names.
public final class Localizers {
    public static final class TwoDeadWheel {
        public static class Params {
            public double parYTicks = 0.0; // y position of the parallel encoder (in tick units)
            public double perpXTicks = 0.0; // x position of the perpendicular encoder (in tick units)
        }

        public static Params PARAMS = new Params();
    }

    public static final class ThreeDeadWheel {
        public static class Params {
            public double par0YTicks = 0.0;
            public double par1YTicks = 1.0;
            public double perpXTicks = 0.0;
        }

        public static Params PARAMS = new Params();
    }
}
