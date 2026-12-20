// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.Kinetic;

/**
 * The simulator's nested-tunables part of {@code --interop-demo} (INTEROP-SPEC §4.5, item 10 S6): a generic
 * {@code PARAMS}-style object, the way path-follower drive classes hold their constants, registered with
 * {@link Kinetic#tunables(Class[])}. The Tunables page then shows the group {@code DemoParams.PARAMS} with its fields
 * ({@code DemoParams.PARAMS.trackWidth}, ...) and the nested groups {@code DemoParams.PARAMS.feedforward} and
 * {@code DemoParams.PARAMS.follower}. One more field, on an object that is not static, is added with
 * {@link Kinetic#tunableField(String, Object, java.lang.reflect.Field)} as {@code DemoParams.Lift.kG}.
 *
 * <p>Each loop publishes a target speed limited by the tuned maximum speed, and the feedforward voltage for it from the
 * tuned gains, so a change on the Tunables page shows at once on {@code DemoParams/Target speed} and
 * {@code DemoParams/Feedforward}. Loaded by name by {@code InteropDemo}. Generic for any team: no team, robot, or season
 * names.
 */
public final class DemoParams {
    private DemoParams() {
    }

    /** Feedforward gains (volts, volts per in/s, volts per in/s²). */
    public static class Feedforward {
        public double kS = 0.8;
        public double kV = 0.12;
        public double kA = 0.02;
    }

    /** Path-following gains. */
    public static class Follower {
        public double axialGain = 4;
        public double lateralGain = 4;
        public double headingGain = 3;
    }

    /** The drive constants, one object, as a path follower's drive class holds them. */
    public static class Params {
        public double trackWidth = 14.5;
        public double maxWheelVel = 50;
        public double maxAccel = 40;
        public boolean reversed = false;
        public Feedforward feedforward = new Feedforward();
        public Follower follower = new Follower();
    }

    /** A lift whose gravity gain is a field on an object, registered one field at a time. */
    public static class Lift {
        public double kG = 0.15;
    }

    /** The tunable drive constants (walked as nested groups). */
    public static Params PARAMS = new Params();

    /** The topic group. */
    static final String GROUP = "DemoParams";
    static final String SPEED = GROUP + "/Target speed", FEEDFORWARD = GROUP + "/Feedforward",
            LIFT_HOLD = GROUP + "/Lift hold";
    /** The speed wave's period (s). */
    static final double PERIOD_S = 6;
    private static final Lift LIFT = new Lift();

    /** Registers {@link #PARAMS} (through the class) and the lift's {@code kG} field. */
    public static void start() {
        Kinetic.tunables(DemoParams.class);
        try {
            Kinetic.tunableField(GROUP + ".Lift", LIFT, Lift.class.getField("kG"));
        } catch (NoSuchFieldException e) {
            // not possible: the field is declared above
        }
    }

    /**
     * Publishes the target speed and its feedforward voltage at sim time {@code tS}, from the current {@link #PARAMS}.
     *
     * @param tS seconds since the sim started
     */
    public static void loop(double tS) {
        Params p = PARAMS;
        if (p == null) return;
        double v = targetSpeed(p, tS);
        double w = 2 * Math.PI / PERIOD_S;
        double a = p.maxWheelVel * w * Math.cos(w * tS);
        Kinetic.put(SPEED, v, "in/s");
        Kinetic.put(FEEDFORWARD, feedforward(p, v, a), "V");
        Kinetic.put(LIFT_HOLD, LIFT.kG, "V");
    }

    /** A speed wave between plus and minus {@code maxWheelVel} (in/s). */
    static double targetSpeed(Params p, double tS) {
        return p.maxWheelVel * Math.sin(2 * Math.PI * tS / PERIOD_S);
    }

    /** {@code kS·sign(v) + kV·v + kA·a} from the tuned gains (V). */
    static double feedforward(Params p, double v, double a) {
        Feedforward f = p.feedforward;
        if (f == null) return 0;
        return f.kS * Math.signum(v) + f.kV * v + f.kA * a;
    }
}
