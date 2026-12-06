package com.kinetic.tuning.fakes.pedro3;

/** Pedro Pathing 3's static path factory shape (synthetic): line(Pose, Pose) and curve(Pose...). */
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
