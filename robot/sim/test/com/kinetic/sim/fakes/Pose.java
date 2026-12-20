// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Pedro Pathing's Pose (synthetic): inches and radians. */
public final class Pose {
    public final double x, y, heading;

    public Pose(double x, double y, double heading) {
        this.x = x;
        this.y = y;
        this.heading = heading;
    }

    public Pose(double x, double y) {
        this(x, y, 0);
    }

    @Override
    public String toString() {
        return "Pose(" + x + ", " + y + ", " + heading + ")";
    }
}
