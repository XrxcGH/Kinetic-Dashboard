// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Pedro Pathing 3's Controller and its static factories (synthetic). */
public final class Controller {
    public final String kind;
    public final double[] gains;
    public Controller secondary, primary;
    public double switchAt = Double.NaN;

    private Controller(String kind, double... gains) {
        this.kind = kind;
        this.gains = gains.clone();
    }

    public static Controller proportional(double kP) {
        return new Controller("proportional", kP);
    }

    public static Controller proportionalFeedforward(double kV) {
        return new Controller("proportionalFeedforward", kV);
    }

    /** {@code piecewise(secondary, primary)}: secondary below {@link #at}'s distance, primary from it. */
    public static Controller piecewise(Controller secondary, Controller primary) {
        Controller c = new Controller("piecewise");
        c.secondary = secondary;
        c.primary = primary;
        return c;
    }

    public Controller at(double inches) {
        switchAt = inches;
        return this;
    }

    @Override
    public String toString() {
        if ("piecewise".equals(kind)) return "piecewise(" + secondary + ", " + primary + ")";
        return kind + "(" + gains[0] + ")";
    }
}
