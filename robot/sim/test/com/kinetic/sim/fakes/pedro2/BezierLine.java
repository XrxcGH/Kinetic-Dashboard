// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** A straight line between two poses (synthetic; Pedro 2.x shape). */
public class BezierLine extends BezierCurve {
    public static int built;

    public BezierLine(Pose start, Pose end) {
        super(start, end);
        built++;
    }
}
