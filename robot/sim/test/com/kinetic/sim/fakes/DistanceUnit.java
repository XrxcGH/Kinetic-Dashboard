// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for the SDK's DistanceUnit (synthetic). */
public enum DistanceUnit {
    INCH(1), MM(1 / 25.4), CM(1 / 2.54);

    public final double inches;

    DistanceUnit(double inches) {
        this.inches = inches;
    }

    public double toInches(double v) {
        return v * inches;
    }
}
