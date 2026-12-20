// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

import java.util.List;

/** A Bezier curve through a list of control points (synthetic; Pedro 2.x shape). */
public class BezierCurve implements Curve {
    private final Pose[] points;

    public BezierCurve(List<Pose> controlPoints) {
        points = controlPoints.toArray(new Pose[0]);
    }

    BezierCurve(Pose a, Pose b) {
        points = new Pose[]{a, b};
    }

    @Override
    public Pose[] points() {
        return points;
    }
}
