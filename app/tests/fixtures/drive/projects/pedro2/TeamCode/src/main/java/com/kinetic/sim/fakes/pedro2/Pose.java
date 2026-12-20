// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** A pose shaped like Pedro Pathing 2.x's (synthetic): x and y in inches, heading in radians. */
public class Pose {
    private final double x, y, heading;

    public Pose(double x, double y, double heading) {
        this.x = x;
        this.y = y;
        this.heading = heading;
    }

    public Pose(double x, double y) {
        this(x, y, 0);
    }

    public Pose() {
        this(0, 0, 0);
    }

    public double getX() {
        return x;
    }

    public double getY() {
        return y;
    }

    public double getHeading() {
        return heading;
    }
}
