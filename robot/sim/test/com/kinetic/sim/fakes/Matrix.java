// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Pedro Pathing 3's Matrix (synthetic): only the diagonal factory Drive Tuning writes. */
public final class Matrix {
    public final double[] diagonal;

    private Matrix(double[] diagonal) {
        this.diagonal = diagonal;
    }

    public static Matrix diag(double forward, double strafe) {
        return new Matrix(new double[]{forward, strafe});
    }

    @Override
    public String toString() {
        return "Matrix.diag(" + diagonal[0] + ", " + diagonal[1] + ")";
    }
}
