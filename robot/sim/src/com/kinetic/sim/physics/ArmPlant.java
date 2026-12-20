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
 *
 * <p>A wrist on an arm (MECHANISM-TOOLS-SPEC §1.6, item 11 S46): {@link #parentAngleRad(double)} gives the angle of the
 * arm it rides on, and gravity then pulls at the sum of the two angles ({@code -m·g·L·cos(angle + parent)}), the truth a
 * {@code KineticGains.gravityAngleOffset} feedforward matches. Off by default, so an arm on the robot is unchanged.
 * Java 8, SDK-free.
 */
public class ArmPlant extends SimpleMotorPlant {
    private final double massKg, comM;
    /** The parent arm's angle (rad) while this is a wrist on an arm; off (false) by default. */
    private double parentRad;
    private boolean hasParent;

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

    /**
     * A wrist on an arm: the parent arm's angle from horizontal-forward (rad, positive turns the same way as this arm's
     * angle), set every step while the parent moves. One field write, no allocation. NaN or infinite turns the input
     * off (gravity from this arm's own angle again), as does {@link #clearParent()}.
     */
    public ArmPlant parentAngleRad(double radians) {
        hasParent = !Double.isNaN(radians) && !Double.isInfinite(radians);
        parentRad = hasParent ? radians : 0;
        return this;
    }

    /** Turns the parent-angle input off: gravity from this arm's own angle (the default). */
    public ArmPlant clearParent() {
        hasParent = false;
        parentRad = 0;
        return this;
    }

    /** True while the parent-angle input is on. */
    public boolean hasParent() {
        return hasParent;
    }

    /** The parent arm's angle (rad), or 0 while the input is off. */
    public double parentAngleRad() {
        return parentRad;
    }

    /** The angle gravity acts at (rad from horizontal-forward): this arm's angle, plus the parent's while it is on. */
    public double absoluteAngleRad() {
        return hasParent ? position() + parentRad : position();
    }

    /**
     * Gravity torque about the pivot at {@code angleRad} (N·m, up is positive): {@code -m·g·L·cos(angle)}, and with the
     * parent-angle input on, {@code -m·g·L·cos(angle + parent)}.
     */
    public double gravityTorqueNm(double angleRad) {
        if (hasParent) return -massKg * GRAVITY * comM * Math.cos(angleRad + parentRad);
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
