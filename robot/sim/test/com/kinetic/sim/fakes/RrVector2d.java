// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Road Runner 1.0's Vector2d (synthetic): public x and y fields. Named apart from Pedro Pathing 3's
 * {@link Vector2D} stand-in, which a case-insensitive file system would otherwise put in the same file.
 */
public final class RrVector2d {
    public final double x, y;

    public RrVector2d(double x, double y) {
        this.x = x;
        this.y = y;
    }
}
