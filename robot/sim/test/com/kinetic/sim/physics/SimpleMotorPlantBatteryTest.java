// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * The battery solve inside {@link SimpleMotorPlant#advanceAll} (plan item 7a S3): one voltage for every motor, found
 * with {@link BatteryModel#solve(BatteryModel.Load, double)}'s Newton step, and the load it sets is the current drawn at
 * that voltage. At a high {@code batterySag} the battery's resistance times the motors' current slope passes 1, where a
 * plain fixed point swings between zero and the open-circuit volts; the answer must still match the Newton solve.
 */
public class SimpleMotorPlantBatteryTest {
    static final double SAG_OHMS = 1.0;

    static MotorModel m312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    /** Two motors on one shaft, with the batterySag fault at {@code sagOhms}. */
    static SimpleMotorPlant twoMotors(double sagOhms) {
        SimFaults f = new SimFaults();
        if (sagOhms > 0) f.set(SimFaults.BATTERY_SAG, true, sagOhms);
        return new SimpleMotorPlant(0.002, new SimMotor("a", m312()), new SimMotor("b", m312())).viscous(1e-3)
                .limits(0, 50).faults(f);
    }

    /** The reference: the same battery and motors solved by BatteryModel's own Newton solve. */
    static double reference(double sagOhms, double power, double shaftRadPerSec) {
        BatteryModel ref = new BatteryModel();
        ref.setExtraOhms(sagOhms);
        MotorModel m = m312();
        return ref.solve(new MotorModel[]{m, m}, new double[]{power, power}, new double[]{shaftRadPerSec, shaftRadPerSec},
                0);
    }

    @Test
    public void aStalledPairAtHighSagGetsTheNewtonAnswerAndItsOwnLoad() {
        SimpleMotorPlant p = twoMotors(SAG_OHMS);
        BatteryModel b = new BatteryModel();
        p.motor(0).setPower(-1);
        p.motor(1).setPower(-1); // into the lower stop: the shaft stays still
        p.advance(0.05, b);
        assertEquals(0, p.position(), 0);
        double total = BatteryModel.DEFAULT_INTERNAL_OHMS + SAG_OHMS;
        // the slope that breaks a fixed point: R times dI/dV of two stalled motors
        assertTrue(total * 2 / m312().resistanceOhm > 1);
        double v = b.volts();
        assertEquals(reference(SAG_OHMS, -1, 0), v, 1e-6);
        assertTrue("between zero and the open-circuit volts: " + v, v > 0.5 && v < BatteryModel.DEFAULT_OPEN_CIRCUIT_VOLTS);
        // the load is the current drawn at that voltage (power times each motor's current, as the H-bridge draws it)
        double each = -1 * m312().currentA(MotorModel.volts(-1, v), 0);
        assertEquals(2 * each, b.loadA(), 1e-6);
        assertEquals(b.terminalVolts(b.loadA()), v, 1e-9);
    }

    @Test
    public void everySubstepOfASpinUpAtHighSagMatchesTheNewtonSolve() {
        for (double sag : new double[]{0, 0.15, SAG_OHMS, 3}) {
            SimpleMotorPlant p = twoMotors(sag);
            BatteryModel b = new BatteryModel();
            p.motor(0).setPower(1);
            p.motor(1).setPower(1);
            double last = Double.NaN;
            for (int i = 0; i < 400; i++) {
                double w = p.velocity(); // the speed the next substep's solve sees
                p.advance(SimpleMotorPlant.SUBSTEP_S, b);
                double v = b.volts();
                assertEquals("sag " + sag + " step " + i, reference(sag, 1, w), v, 1e-6);
                assertTrue(v > 0 && v <= BatteryModel.DEFAULT_OPEN_CIRCUIT_VOLTS);
                // the motors speed up, draw less, and the voltage only recovers (a swinging solve would jump about)
                if (!Double.isNaN(last)) assertTrue("sag " + sag + " step " + i + ": " + last + " to " + v, v >= last - 1e-9);
                last = v;
            }
            assertTrue(p.velocity() > 1);
        }
    }

    @Test
    public void otherLoadIsPartOfTheSolve() {
        SimpleMotorPlant p = twoMotors(SAG_OHMS);
        BatteryModel b = new BatteryModel();
        p.motor(0).setPower(-1);
        p.motor(1).setPower(-1);
        SimpleMotorPlant.advanceAll(0.01, b, 2.0, p);
        BatteryModel ref = new BatteryModel();
        ref.setExtraOhms(SAG_OHMS);
        MotorModel m = m312();
        double v = ref.solve(new MotorModel[]{m, m}, new double[]{-1, -1}, new double[]{0, 0}, 2.0);
        assertEquals(v, b.volts(), 1e-6);
        assertEquals(ref.loadA(), b.loadA(), 1e-6);
    }
}
