// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/**
 * Follower constants with a builder chain shaped like Pedro Pathing 2.x's public one (synthetic: member names only).
 * Each builder sets a public field and returns this object; the secondary and predictive builders also set their
 * switch, as the 2.x builders do.
 */
public class FollowerConstants {
    public double mass = 10.65, forwardZeroPowerAcceleration = -41.28, lateralZeroPowerAcceleration = -59.79;
    public PIDFCoefficients coefficientsTranslationalPIDF = new PIDFCoefficients(0.1, 0, 0.01, 0);
    public PIDFCoefficients coefficientsSecondaryTranslationalPIDF = new PIDFCoefficients(0.3, 0, 0.01, 0.0005);
    public PIDFCoefficients coefficientsHeadingPIDF = new PIDFCoefficients(1, 0, 0, 0.01);
    public PIDFCoefficients coefficientsSecondaryHeadingPIDF = new PIDFCoefficients(2, 0, 0.1, 0.0005);
    public FilteredPIDFCoefficients coefficientsDrivePIDF = new FilteredPIDFCoefficients(0.025, 0, 0.00001, 0.6, 0.01);
    public FilteredPIDFCoefficients coefficientsSecondaryDrivePIDF =
            new FilteredPIDFCoefficients(0.02, 0, 0.000005, 0.6, 0.01);
    public boolean useSecondaryTranslationalPIDF, useSecondaryHeadingPIDF, useSecondaryDrivePIDF, usePredictiveBraking;
    public double centripetalScaling = 0.0005;
    public PredictiveBrakingCoefficients predictiveBrakingCoefficients;

    public FollowerConstants mass(double kg) {
        mass = kg;
        return this;
    }

    public FollowerConstants forwardZeroPowerAcceleration(double a) {
        forwardZeroPowerAcceleration = a;
        return this;
    }

    public FollowerConstants lateralZeroPowerAcceleration(double a) {
        lateralZeroPowerAcceleration = a;
        return this;
    }

    public FollowerConstants translationalPIDFCoefficients(PIDFCoefficients c) {
        coefficientsTranslationalPIDF = c;
        return this;
    }

    public FollowerConstants secondaryTranslationalPIDFCoefficients(PIDFCoefficients c) {
        coefficientsSecondaryTranslationalPIDF = c;
        useSecondaryTranslationalPIDF = true;
        return this;
    }

    public FollowerConstants headingPIDFCoefficients(PIDFCoefficients c) {
        coefficientsHeadingPIDF = c;
        return this;
    }

    public FollowerConstants secondaryHeadingPIDFCoefficients(PIDFCoefficients c) {
        coefficientsSecondaryHeadingPIDF = c;
        useSecondaryHeadingPIDF = true;
        return this;
    }

    public FollowerConstants drivePIDFCoefficients(FilteredPIDFCoefficients c) {
        coefficientsDrivePIDF = c;
        return this;
    }

    public FollowerConstants secondaryDrivePIDFCoefficients(FilteredPIDFCoefficients c) {
        coefficientsSecondaryDrivePIDF = c;
        useSecondaryDrivePIDF = true;
        return this;
    }

    public FollowerConstants centripetalScaling(double s) {
        centripetalScaling = s;
        return this;
    }

    public FollowerConstants predictiveBrakingCoefficients(PredictiveBrakingCoefficients c) {
        predictiveBrakingCoefficients = c;
        usePredictiveBraking = true;
        return this;
    }
}
