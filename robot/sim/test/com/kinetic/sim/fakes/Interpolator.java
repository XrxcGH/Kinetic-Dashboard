// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Pedro Pathing 3's heading Interpolator (synthetic): the heading at path parameter t, given the path's
 * tangent heading there. Static members by Pedro 3's names: tangent, constant(double), linear(double, double), and
 * piecewise().
 */
public interface Interpolator {
    double interpolate(double tangentHeading, double t);

    Interpolator tangent = new Interpolator() {
        @Override
        public double interpolate(double tangentHeading, double t) {
            return tangentHeading;
        }
    };

    static Interpolator constant(final double heading) {
        return new Interpolator() {
            @Override
            public double interpolate(double tangentHeading, double t) {
                return heading;
            }
        };
    }

    static Interpolator linear(final double start, final double end) {
        return new Interpolator() {
            @Override
            public double interpolate(double tangentHeading, double t) {
                return start + (end - start) * t;
            }
        };
    }

    static PiecewiseInterpolator piecewise() {
        return new PiecewiseInterpolator();
    }
}
