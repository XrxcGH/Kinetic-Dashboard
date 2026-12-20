// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * A pivoting arm (MECHANISM-TOOLS-SPEC §5.1): {@code massKg} with its center of mass {@code comM} from the pivot,
 * cosine gravity measured from horizontal-forward (0 rad points forward and level, positive is up), hard stops (state
 * clamped), and optional backlash in the gears or chain ({@link #backlashDeg}). The native unit is radians of arm angle
 * (the mechanism shaft is the pivot; chain or gear reduction after the gearbox is {@link MotorModel#gearing}). Every
 * fault in {@link SimpleMotorPlant} applies.
 *
 * <p>Inertia defaults to a point mass at the center of mass ({@code m·L²}); {@link #setInertia} replaces it. Truth for
 * fixtures: {@link #gravityHoldVolts()} is kG for a cosine feedforward (volts that hold the arm level with no friction).
 * Java 8, SDK-free.
 */
public class ArmPlant extends SimpleMotorPlant {
    private final double massKg, comM;

    /**
     * {@code massKg} (more than zero), {@code comM}: pivot to center of mass (more than zero), the hard stops
     * {@code minAngleRad} below {@code maxAngleRad} (NaN for none on a side), and the starting angle, where every encoder
     * reads zero.
     */
    public ArmPlant(double massKg, double comM, double minAngleRad, double maxAngleRad, double startAngleRad,
                    SimMotor... motors) {
        super(inertiaOf(massKg, comM, minAngleRad, maxAngleRad, startAngleRad), motors);
        this.massKg = massKg;
        this.comM = comM;
        limits(minAngleRad, maxAngleRad);
        place(startAngleRad);
    }

    /** Validates every parameter before the motors are claimed; returns the point-mass inertia. */
    private static double inertiaOf(double massKg, double comM, double min, double max, double start) {
        if (Double.isInfinite(min) || Double.isInfinite(max)) {
            throw new IllegalArgumentException("The arm's hard stops must be finite angles (use NaN for no stop).");
        }
        if (!Double.isNaN(min) && !Double.isNaN(max) && !(min < max)) {
            throw new IllegalArgumentException("The arm's lower hard stop (" + min + " rad) must be below its upper one ("
                    + max + " rad).");
        }
        if (Double.isNaN(start) || Double.isInfinite(start)) {
            throw new IllegalArgumentException("The arm's starting angle must be a number, got " + start + ".");
        }
        if (!Double.isNaN(min) && start < min) {
            throw new IllegalArgumentException("The arm's starting angle (" + start + " rad) is below its lower hard stop ("
                    + min + " rad).");
        }
        if (!Double.isNaN(max) && start > max) {
            throw new IllegalArgumentException("The arm's starting angle (" + start + " rad) is above its upper hard stop ("
                    + max + " rad).");
        }
        if (!(massKg > 0) || Double.isInfinite(massKg)) {
            throw new IllegalArgumentException("The arm's mass must be more than zero kilograms, got " + massKg + ".");
        }
        if (!(comM > 0) || Double.isInfinite(comM)) {
            throw new IllegalArgumentException("The distance from the arm's pivot to its center of mass must be more than"
                    + " zero meters, got " + comM + ".");
        }
        return massKg * comM * comM;
    }

    public double massKg() {
        return massKg;
    }

    public double centerOfMassM() {
        return comM;
    }

    /** Play in the gears or chain, in degrees of arm angle (zero or more). The {@code backlash} fault adds to it. */
    public ArmPlant backlashDeg(double degrees) {
        backlash(Math.toRadians(nonNegative(degrees, "backlash")));
        return this;
    }

    @Override
    public String units() {
        return "rad (arm angle from horizontal-forward)";
    }

    /** Arm angle from horizontal-forward (rad, up is positive). */
    public double angleRad() {
        return position();
    }

    public double angleDeg() {
        return Math.toDegrees(position());
    }

    /** Puts the arm at rest at {@code angleRad} (inside the stops) and zeroes every encoder there. */
    public ArmPlant placeAt(double angleRad) {
        place(angleRad);
        return this;
    }

    /** Gravity torque about the pivot at {@code angleRad} (N·m, up is positive): {@code -m·g·L·cos(angle)}. */
    public double gravityTorqueNm(double angleRad) {
        return -massKg * GRAVITY * comM * Math.cos(angleRad);
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return gravityTorqueNm(position);
    }

    /** The truth kG of a cosine feedforward: volts on every motor that hold the arm level with no friction. */
    public double gravityHoldVolts() {
        return voltsForTorque(massKg * GRAVITY * comM);
    }

    /** Volts that hold the arm at {@code angleRad} with no friction ({@link #gravityHoldVolts()} times the cosine). */
    public double gravityHoldVolts(double angleRad) {
        return voltsForTorque(-gravityTorqueNm(angleRad));
    }
}
