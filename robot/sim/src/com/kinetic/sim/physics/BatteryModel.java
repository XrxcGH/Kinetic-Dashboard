// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * The robot battery (MECHANISM-TOOLS-SPEC §5.1): open-circuit voltage minus internal resistance times the total current
 * drawn, coupled to every motor's available volts. Hub input voltage follows DIAGNOSTICS-SPEC §5: the battery terminal
 * voltage minus {@link #HUB_WIRE_OHMS} times that hub's current, so the sim's hub readings and these plants agree.
 *
 * <p>The default resistances are estimates (UNVERIFIED against a measured FTC battery): {@link #DEFAULT_INTERNAL_OHMS}
 * covers the pack, the main fuse, and the power switch together. Extra sag (a tired battery, the {@code batterySag} fault)
 * is {@link #setExtraOhms}. Java 8, SDK-free; not thread-safe (one physics thread owns it).
 */
public final class BatteryModel {
    /** Pack, fuse, and switch together (ohm). An estimate. */
    public static final double DEFAULT_INTERNAL_OHMS = 0.03;
    /** Wiring from the battery to one hub (ohm), DIAGNOSTICS-SPEC §5's hub input model. */
    public static final double HUB_WIRE_OHMS = 0.02;
    /** Default open-circuit voltage of a charged 12 V NiMH pack (V). An estimate. */
    public static final double DEFAULT_OPEN_CIRCUIT_VOLTS = 13.0;

    private final double openCircuitVolts, internalOhms;
    private double extraOhms;
    private double loadA;

    public BatteryModel() {
        this(DEFAULT_OPEN_CIRCUIT_VOLTS, DEFAULT_INTERNAL_OHMS);
    }

    public BatteryModel(double openCircuitVolts, double internalOhms) {
        if (!(openCircuitVolts > 0) || Double.isInfinite(openCircuitVolts)) {
            throw new IllegalArgumentException("The battery's open-circuit voltage must be more than zero, got "
                    + openCircuitVolts + " V.");
        }
        if (!(internalOhms >= 0) || Double.isInfinite(internalOhms)) {
            throw new IllegalArgumentException("The battery's internal resistance must be zero or more, got "
                    + internalOhms + " ohm.");
        }
        this.openCircuitVolts = openCircuitVolts;
        this.internalOhms = internalOhms;
    }

    public double openCircuitVolts() {
        return openCircuitVolts;
    }

    /** Internal plus extra resistance (ohm). */
    public double totalOhms() {
        return internalOhms + extraOhms;
    }

    /** Extra series resistance for a sagging battery (ohm, zero or more). */
    public void setExtraOhms(double ohms) {
        if (!(ohms >= 0) || Double.isInfinite(ohms)) {
            throw new IllegalArgumentException("Extra battery resistance must be zero or more, got " + ohms + " ohm.");
        }
        extraOhms = ohms;
    }

    public double extraOhms() {
        return extraOhms;
    }

    /** Terminal voltage at {@code totalCurrentA} (negative current = regeneration); never below zero. */
    public double terminalVolts(double totalCurrentA) {
        return Math.max(0, openCircuitVolts - totalOhms() * totalCurrentA);
    }

    /** The last load set with {@link #setLoad} or found by {@link #solve} (A). */
    public double loadA() {
        return loadA;
    }

    public void setLoad(double totalCurrentA) {
        loadA = Double.isNaN(totalCurrentA) ? 0 : totalCurrentA;
    }

    /** Terminal voltage at the current load. */
    public double volts() {
        return terminalVolts(loadA);
    }

    /** One hub's input voltage: terminal volts minus {@link #HUB_WIRE_OHMS} times that hub's current. */
    public double hubInputVolts(double hubCurrentA) {
        return Math.max(0, volts() - HUB_WIRE_OHMS * hubCurrentA);
    }

    /**
     * Solves the battery voltage for motors driven at {@code powers} (each -1..1) while their mechanism shafts turn at
     * {@code shaftRadPerSec}: each motor sees power times the battery volts, and the battery supplies power times each
     * motor's current (the H-bridge duty), so the voltage and the currents depend on each other. Solved with Newton
     * steps ({@link #solve(Load, double)}), which stay between zero and the open-circuit voltage at any resistance.
     * Sets the load and returns the terminal volts. {@code otherA} is current drawn by everything else (hubs, servos).
     */
    public double solve(final MotorModel[] motors, final double[] powers, final double[] shaftRadPerSec, double otherA) {
        return solve(new Load() {
            @Override
            public double currentA(double batteryVolts) {
                double total = 0;
                for (int i = 0; i < motors.length; i++) {
                    double p = Double.isNaN(powers[i]) ? 0 : Math.max(-1, Math.min(1, powers[i]));
                    if (p == 0) continue;
                    total += p * motors[i].currentA(MotorModel.volts(p, batteryVolts), shaftRadPerSec[i]);
                }
                return total;
            }
        }, otherA);
    }

    /** What the battery feeds: the current it supplies (A; negative = regeneration) at a terminal voltage. */
    public interface Load {
        double currentA(double batteryVolts);
    }

    /** Newton passes at most (a motor load is linear in the volts, so the first pass lands on the answer). */
    static final int SOLVE_PASSES = 8;

    /**
     * Solves {@code v = Voc - R * (otherA + load(v))} for the terminal voltage {@code v}, sets the load, and returns
     * {@code v}. A fixed-point pass ({@code v <- terminalVolts(I(v))}) oscillates once the battery resistance times the
     * motors' current slope passes 1 (about 0.3 ohm in all with four motors near stall) and can read above the
     * open-circuit volts. A Newton step on {@code f(v) = v - Voc + R * I(v)} cannot: its slope {@code 1 + R * dI/dv} is
     * at least 1 (a driven motor draws more current at more volts), so it lands on the one root, which lies between zero
     * and the open-circuit volts unless the motors regenerate. The answer is never below zero. Never throws; a NaN or
     * infinite current counts as zero.
     */
    public double solve(Load load, double otherA) {
        double other = Double.isNaN(otherA) || Double.isInfinite(otherA) ? 0 : otherA;
        double r = totalOhms();
        double v = terminalVolts(other);
        for (int pass = 0; pass < SOLVE_PASSES; pass++) {
            double i0 = current(load, v);
            double f = v - openCircuitVolts + r * (other + i0);
            // the load's slope over one volt: exact for motors (linear in volts), a secant for anything else
            double slope = current(load, v + 1) - i0;
            double next = v - f / (1 + r * Math.max(0, slope));
            if (Double.isNaN(next) || Double.isInfinite(next)) break;
            next = Math.max(0, next);
            boolean done = Math.abs(next - v) < 1e-9;
            v = next;
            if (done) break;
        }
        setLoad(other + current(load, v));
        return v;
    }

    private static double current(Load load, double volts) {
        double i;
        try {
            i = load == null ? 0 : load.currentA(volts);
        } catch (RuntimeException e) {
            i = 0;
        }
        return Double.isNaN(i) || Double.isInfinite(i) ? 0 : i;
    }
}
