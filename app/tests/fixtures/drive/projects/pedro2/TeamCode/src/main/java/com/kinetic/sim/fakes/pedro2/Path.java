// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** A path over one curve with a heading mode (synthetic; Pedro 2.x shape). */
public class Path {
    public static final int CONSTANT = 0, TANGENT = 1, LINEAR = 2;
    public final Curve curve;
    public int headingMode = TANGENT;
    public boolean reversed;
    public double h0, h1;

    public Path(Curve curve) {
        this.curve = curve;
    }

    public void setConstantHeadingInterpolation(double heading) {
        headingMode = CONSTANT;
        h0 = heading;
        h1 = heading;
    }

    public void setTangentHeadingInterpolation() {
        headingMode = TANGENT;
    }

    public void reverseHeadingInterpolation() {
        reversed = !reversed;
    }

    public void setLinearHeadingInterpolation(double start, double end) {
        headingMode = LINEAR;
        h0 = start;
        h1 = end;
    }
}
