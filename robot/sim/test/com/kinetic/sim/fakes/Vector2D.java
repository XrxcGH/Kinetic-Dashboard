// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Pedro Pathing 3's Vector2D (synthetic). */
public final class Vector2D {
    public final double x, y;

    private Vector2D(double x, double y) {
        this.x = x;
        this.y = y;
    }

    public static Vector2D cartesian(double x, double y) {
        return new Vector2D(x, y);
    }

    @Override
    public String toString() {
        return "Vector2D.cartesian(" + x + ", " + y + ")";
    }
}
