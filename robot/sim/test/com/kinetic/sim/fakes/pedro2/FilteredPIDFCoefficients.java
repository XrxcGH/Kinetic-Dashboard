// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** Filtered PIDF gains (P, I, D, T, F) shaped like Pedro Pathing 2.x's drive gains (synthetic). */
public class FilteredPIDFCoefficients {
    public double P, I, D, T, F;

    public FilteredPIDFCoefficients(double p, double i, double d, double t, double f) {
        P = p;
        I = i;
        D = d;
        T = t;
        F = f;
    }
}
