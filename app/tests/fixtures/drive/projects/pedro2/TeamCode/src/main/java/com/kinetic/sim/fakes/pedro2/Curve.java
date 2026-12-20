// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** The curve type a path is built from, shaped like Pedro Pathing 2.x's (synthetic). */
public interface Curve {
    /** The control points (two for a line, three for a quadratic curve). */
    Pose[] points();
}
