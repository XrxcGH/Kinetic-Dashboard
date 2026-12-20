// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * A mechanism defined by its feedforward gains (MECHANISM-TOOLS-SPEC §5.1): the fixture truth for characterization, and
 * also how a fitted model is replayed. With volts {@code V} on the motors (power times the simulated battery volts):
 * <pre>
 *   kA·a = V - kS·sign(v) - kV·v - kG·g(x)
 * </pre>
 * where {@code g} is 0 ({@link Gravity#NONE}), 1 ({@link Gravity#STATIC}, a lift), or {@code cos((x - horizontal) /
 * unitsPerRadian)} ({@link Gravity#COSINE}, an arm), and {@code kS} is static as well as kinetic friction (from rest the
 * mechanism moves only when {@code |V - kG·g(x)| > kS}). The units match {@code KineticGains} (MECHANISM-TOOLS-SPEC
 * §3.1): kS and kG in V, kV in V per (unit/s), kA in V per (unit/s²); the native unit is the mechanism unit, and each
 * encoder reads {@code countsPerUnit} counts per unit.
 *
 * <p>With several motors, each contributes its share: the mechanism sees the average of their volts (so the gains are
 * the whole mechanism's). Current, for the battery, is {@code (V - kV·v) / R} per motor with {@link #ohms} (default:
 * the motor model's winding resistance). The motor models set only the encoder and the battery draw. BRAKE at zero
 * power is {@code V = 0} (back-EMF braking through kV); FLOAT is no motor torque. Every fault in
 * {@link SimpleMotorPlant} applies ({@code binding} uses the motors' nominal volts as their stall "torque"; the
 * {@code backlash} fault's degrees are at the encoder's shaft). Java 8, SDK-free.
 */
public class KvKaPlant extends SimpleMotorPlant {
    /** The gravity term, as in {@code KineticGains.Gravity}. */
    public enum Gravity { NONE, STATIC, COSINE }

    private final Gravity gravity;
    private final double kS, kV, kA, kG, countsPerUnit;
    private double horizontal, unitsPerRadian = 1;
    private double ohms = Double.NaN;

    /**
     * {@code gravity} and the gains (kS, kV, kG zero or more for a mechanism whose positive direction is up or forward;
     * kA more than zero; kG must be 0 with {@link Gravity#NONE}), and {@code countsPerUnit} encoder counts per unit (more
     * than zero). Starts at position 0 with every encoder at zero.
     */
    public KvKaPlant(Gravity gravity, double kS, double kV, double kA, double kG, double countsPerUnit,
                     SimMotor... motors) {
        super(inertiaOf(gravity, kS, kV, kA, kG, countsPerUnit), motors);
        this.gravity = gravity;
        this.kS = kS;
        this.kV = kV;
        this.kA = kA;
        this.kG = kG;
        this.countsPerUnit = countsPerUnit;
        coulomb(kS);
        place(0);
    }

    /** Validates every parameter before the motors are claimed; returns kA (the inertia in volts units). */
    private static double inertiaOf(Gravity gravity, double kS, double kV, double kA, double kG, double countsPerUnit) {
        if (gravity == null) throw new IllegalArgumentException("Choose the gravity type: NONE, STATIC, or COSINE.");
        gain(kS, "kS");
        gain(kV, "kV");
        gain(kG, "kG");
        if (gravity == Gravity.NONE && kG != 0) {
            throw new IllegalArgumentException("kG must be 0 when the gravity type is NONE, got " + kG
                    + " V. Use STATIC for a lift or COSINE for an arm.");
        }
        if (!(countsPerUnit > 0) || Double.isInfinite(countsPerUnit)) {
            throw new IllegalArgumentException("Encoder counts per unit must be more than zero, got " + countsPerUnit + ".");
        }
        if (!(kA > 0) || Double.isInfinite(kA)) {
            throw new IllegalArgumentException("kA must be more than zero volts per (unit/s²), got " + kA
                    + ". A mechanism with no inertia cannot be simulated.");
        }
        return kA;
    }

    private static void gain(double v, String name) {
        if (!(v >= 0) || Double.isInfinite(v)) {
            throw new IllegalArgumentException(name + " must be zero or more volts, got " + v + ".");
        }
    }

    /**
     * For {@link Gravity#COSINE}: the position that reads horizontal-forward and the units per radian (more than zero),
     * as {@code KineticGains.cosineZero}. Until this is called, horizontal is position 0 and positions are radians.
     */
    public KvKaPlant cosine(double horizontalPosition, double unitsPerRadian) {
        if (Double.isNaN(horizontalPosition) || Double.isInfinite(horizontalPosition)) {
            throw new IllegalArgumentException("The horizontal position must be a number, got " + horizontalPosition + ".");
        }
        if (!(unitsPerRadian > 0) || Double.isInfinite(unitsPerRadian)) {
            throw new IllegalArgumentException("Units per radian must be more than zero, got " + unitsPerRadian + ".");
        }
        this.horizontal = horizontalPosition;
        this.unitsPerRadian = unitsPerRadian;
        return this;
    }

    /** Resistance per motor for the current draw (ohm, more than zero). */
    public KvKaPlant ohms(double value) {
        if (!(value > 0) || Double.isInfinite(value)) {
            throw new IllegalArgumentException("The motor resistance must be more than zero ohms, got " + value + ".");
        }
        ohms = value;
        return this;
    }

    public Gravity gravity() {
        return gravity;
    }

    public double kS() {
        return kS;
    }

    public double kV() {
        return kV;
    }

    public double kA() {
        return kA;
    }

    public double kG() {
        return kG;
    }

    @Override
    public String units() {
        return "units";
    }

    /** The gravity factor g(x): 0, 1, or the cosine of the angle from horizontal. */
    public double gravityFactor(double position) {
        switch (gravity) {
            case STATIC:
                return 1;
            case COSINE:
                return Math.cos((position - horizontal) / unitsPerRadian);
            default:
                return 0;
        }
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return -kG * gravityFactor(position);
    }

    @Override
    protected double driveTorque(int j, double volts, double motorSpeed) {
        return (volts - kV * motorSpeed) / motorCount();
    }

    @Override
    protected double motorCurrent(int j, double volts, double motorSpeed) {
        double r = Double.isNaN(ohms) ? motor(j).motor().resistanceOhm : ohms;
        return (volts - kV * motorSpeed) / r;
    }

    @Override
    protected double gearboxFriction(int j) {
        return 0; // kS is the whole mechanism's friction
    }

    @Override
    protected double stallTorque(int j) {
        return motor(j).motor().nominalVolts / motorCount();
    }

    @Override
    protected double encoderRadPerUnit(int j) {
        return countsPerUnit * 2 * Math.PI / motor(j).countsPerRev();
    }
}
