// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Pedro Pathing 3's static path factory, Paths (synthetic): line(Pose, Pose) and curve(Pose...). */
public final class Paths {
    private Paths() {
    }

    public static Path line(Pose start, Pose end) {
        return new Path(new Pose[]{start, end}, Interpolator.tangent);
    }

    public static Path curve(Pose... points) {
        return new Path(points.clone(), Interpolator.tangent);
    }
}
