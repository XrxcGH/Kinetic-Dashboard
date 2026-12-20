// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** PIDF gains shaped like Pedro Pathing 2.x's (synthetic). */
public class PIDFCoefficients {
    public double P, I, D, F;

    public PIDFCoefficients(double p, double i, double d, double f) {
        P = p;
        I = i;
        D = d;
        F = f;
    }
}
