// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** Predictive braking coefficients (kP, kLinear, kQuadratic) shaped like Pedro Pathing 2.1's (synthetic). */
public class PredictiveBrakingCoefficients {
    public double kP, kLinear, kQuadratic;

    public PredictiveBrakingCoefficients(double kP, double kLinear, double kQuadratic) {
        this.kP = kP;
        this.kLinear = kLinear;
        this.kQuadratic = kQuadratic;
    }
}
