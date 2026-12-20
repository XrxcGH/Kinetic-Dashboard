// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * A vertical lift (MECHANISM-TOOLS-SPEC §5.1): a carriage of {@code massKg} on a spool or pulley of radius
 * {@code spoolRadiusM}, constant gravity, hard stops at the bottom and top of travel (state clamped), Coulomb and viscous
 * friction on the slides, and an optional spring (surgical tubing or a constant-force spring) for HOLD PROBE's spring
 * flag. The native unit is radians of the spool shaft (the shaft the encoder counts are per revolution of);
 * {@link #heightM()} is the carriage height. Every fault in {@link SimpleMotorPlant} applies.
 *
 * <p>Truth for fixtures: {@link #gravityHoldVolts(double)} is kG (the volts that hold the carriage still with no
 * friction), {@link #staticFrictionVolts()} is kS. Java 8, SDK-free.
 */
public class ElevatorPlant extends SimpleMotorPlant {
    private final double massKg, radiusM;
    private double springRate, springFreeM;

    /**
     * {@code massKg}: carriage mass plus whatever it lifts (more than zero). {@code spoolRadiusM}: spool or pulley radius
     * (more than zero). {@code minHeightM} and {@code maxHeightM}: the hard stops (bottom below top). Starts at the
     * bottom stop with every encoder at zero.
     */
    public ElevatorPlant(double massKg, double spoolRadiusM, double minHeightM, double maxHeightM, SimMotor... motors) {
        super(inertiaOf(massKg, spoolRadiusM, minHeightM, maxHeightM), motors);
        this.massKg = massKg;
        this.radiusM = spoolRadiusM;
        limits(minHeightM / spoolRadiusM, maxHeightM / spoolRadiusM);
        place(minHeightM / spoolRadiusM);
    }

    /** Validates every parameter before the motors are claimed; returns the inertia at the spool. */
    private static double inertiaOf(double massKg, double radiusM, double minHeightM, double maxHeightM) {
        if (Double.isNaN(minHeightM) || Double.isNaN(maxHeightM) || Double.isInfinite(minHeightM)
                || Double.isInfinite(maxHeightM)) {
            throw new IllegalArgumentException("A lift needs both hard stops (bottom and top of travel, in meters).");
        }
        if (!(minHeightM < maxHeightM)) {
            throw new IllegalArgumentException("The lift's bottom stop (" + minHeightM
                    + " m) must be below its top stop (" + maxHeightM + " m).");
        }
        if (!(massKg > 0) || Double.isInfinite(massKg)) {
            throw new IllegalArgumentException("The lift's moving mass must be more than zero kilograms, got " + massKg + ".");
        }
        if (!(radiusM > 0) || Double.isInfinite(radiusM)) {
            throw new IllegalArgumentException("The lift's spool radius must be more than zero meters, got " + radiusM + ".");
        }
        return massKg * radiusM * radiusM;
    }

    public double massKg() {
        return massKg;
    }

    public double spoolRadiusM() {
        return radiusM;
    }

    /** Slide friction: Coulomb force (N) and viscous friction (N per m/s), both zero or more. */
    public ElevatorPlant friction(double coulombN, double viscousNsPerM) {
        coulomb(nonNegative(coulombN, "dry friction") * radiusM);
        viscous(nonNegative(viscousNsPerM, "viscous friction") * radiusM * radiusM);
        return this;
    }

    /**
     * A spring pulling the carriage toward {@code freeHeightM} with {@code rateNPerM} newtons per meter (zero or more; 0
     * removes it). Tubing that helps the lift up has its free height above the top of travel.
     */
    public ElevatorPlant spring(double rateNPerM, double freeHeightM) {
        if (Double.isNaN(freeHeightM) || Double.isInfinite(freeHeightM)) {
            throw new IllegalArgumentException("The spring's free height must be a number of meters, got " + freeHeightM + ".");
        }
        springRate = nonNegative(rateNPerM, "spring rate");
        springFreeM = freeHeightM;
        return this;
    }

    @Override
    public String units() {
        return "rad (spool)";
    }

    /** Carriage height (m). */
    public double heightM() {
        return position() * radiusM;
    }

    /** Carriage speed (m/s, up is positive). */
    public double velocityMps() {
        return velocity() * radiusM;
    }

    /** Puts the carriage at rest at {@code heightM} (inside the stops) and zeroes every encoder there. */
    public ElevatorPlant placeAt(double heightM) {
        double bottom = lowerStop() * radiusM, top = upperStop() * radiusM;
        if (heightM < bottom - 1e-12) {
            throw new IllegalArgumentException("The lift's starting height (" + heightM + " m) is below its bottom stop ("
                    + bottom + " m).");
        }
        if (heightM > top + 1e-12) {
            throw new IllegalArgumentException("The lift's starting height (" + heightM + " m) is above its top stop ("
                    + top + " m).");
        }
        place(heightM / radiusM);
        return this;
    }

    /** Net vertical force from gravity and the spring at {@code heightM} (N, up is positive). */
    public double loadForceN(double heightM) {
        return -massKg * GRAVITY - springRate * (heightM - springFreeM);
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return loadForceN(position * radiusM) * radiusM;
    }

    /** The truth kG at {@code heightM}: volts on every motor that hold the carriage there with no friction. */
    public double gravityHoldVolts(double heightM) {
        return voltsForTorque(-loadForceN(heightM) * radiusM);
    }

    /** The truth kG at the current height. */
    public double gravityHoldVolts() {
        return gravityHoldVolts(heightM());
    }
}
