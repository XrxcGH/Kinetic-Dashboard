package com.kinetic.tuning.fakes.pedro3;

/** Pedro Pathing 3's piecewise heading shape (synthetic): each until(t, interpolator) covers the path up to t. */
public class PiecewiseInterpolator implements Interpolator {
    private final double[] ends = new double[8];
    private final Interpolator[] parts = new Interpolator[8];
    private int count;

    PiecewiseInterpolator() {
    }

    public PiecewiseInterpolator until(double t, Interpolator part) {
        ends[count] = t;
        parts[count] = part;
        count++;
        return this;
    }

    @Override
    public double interpolate(double tangentHeading, double t) {
        for (int i = 0; i < count; i++) if (t <= ends[i]) return parts[i].interpolate(tangentHeading, t);
        return count > 0 ? parts[count - 1].interpolate(tangentHeading, t) : tangentHeading;
    }
}
