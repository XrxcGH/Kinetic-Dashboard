// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** BatteryModel: terminal volts, extra sag, the DIAGNOSTICS-SPEC §5 hub input, and coupling to motors. */
public class BatteryModelTest {
    @Test
    public void terminalVoltsDropWithCurrent() {
        BatteryModel b = new BatteryModel(13, 0.03);
        assertEquals(13, b.terminalVolts(0), 1e-12);
        assertEquals(13 - 0.3, b.terminalVolts(10), 1e-12);
        assertEquals(13 + 0.03, b.terminalVolts(-1), 1e-12); // regeneration lifts it
        assertEquals(0, b.terminalVolts(1e6), 0);
        b.setExtraOhms(0.1);
        assertEquals(13 - 1.3, b.terminalVolts(10), 1e-12);
    }

    @Test
    public void hubInputFollowsTheDiagnosticsModel() {
        BatteryModel b = new BatteryModel();
        b.setLoad(20);
        double terminal = BatteryModel.DEFAULT_OPEN_CIRCUIT_VOLTS - BatteryModel.DEFAULT_INTERNAL_OHMS * 20;
        assertEquals(terminal, b.volts(), 1e-12);
        assertEquals(terminal - 0.02 * 8, b.hubInputVolts(8), 1e-12);
        b.setLoad(Double.NaN);
        assertEquals(0, b.loadA(), 0);
    }

    @Test
    public void idleMotorsDrawNothingAndReversePowerStillDraws() {
        MotorModel m = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        BatteryModel b = new BatteryModel(13, 0.05);
        assertEquals(13, b.solve(new MotorModel[]{m}, new double[]{0}, new double[]{0}, 0), 1e-12);
        double fwd = b.solve(new MotorModel[]{m}, new double[]{1}, new double[]{0}, 0);
        double rev = b.solve(new MotorModel[]{m}, new double[]{-1}, new double[]{0}, 0);
        assertEquals(fwd, rev, 1e-9);
        assertTrue(fwd < 13);
        double withHubs = b.solve(new MotorModel[]{m}, new double[]{1}, new double[]{0}, 2);
        assertTrue(withHubs < fwd);
    }

    /** BatteryModel.solve before the Newton fix: eight undamped passes of v <- terminalVolts(I(v)). */
    private static double oldFixedPoint(BatteryModel b, MotorModel[] ms, double[] ps, double[] ws, double other) {
        double v = b.terminalVolts(other);
        for (int pass = 0; pass < 8; pass++) {
            double total = other;
            for (int i = 0; i < ms.length; i++) total += ps[i] * ms[i].currentA(MotorModel.volts(ps[i], v), ws[i]);
            v = b.terminalVolts(total);
        }
        return v;
    }

    /** The exact answer for motors (current linear in volts): v = (Voc - R * (other + sum b_i)) / (1 + R * sum a_i). */
    private static double exact(BatteryModel b, MotorModel[] ms, double[] ps, double[] ws, double other) {
        double a = 0, c = 0;
        for (int i = 0; i < ms.length; i++) {
            double i0 = ps[i] * ms[i].currentA(MotorModel.volts(ps[i], 0), ws[i]);
            double i1 = ps[i] * ms[i].currentA(MotorModel.volts(ps[i], 1), ws[i]);
            a += i1 - i0;
            c += i0;
        }
        return (b.openCircuitVolts() - b.totalOhms() * (other + c)) / (1 + b.totalOhms() * a);
    }

    /**
     * Four motors near stall on a tired battery: the old fixed-point passes oscillated past about 0.3 ohm (and read above
     * the open-circuit volts); the Newton solve lands on the one answer, inside zero..open-circuit, consistent with the
     * load it sets.
     */
    @Test
    public void fourMotorsNearStallOnAHighResistanceBatterySolveWithoutOscillating() {
        MotorModel m = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        MotorModel[] ms = {m, m, m, m};
        double[] ps = {1, 1, -1, 1};
        double[] ws = {0.2, 0.1, -0.15, 0}; // shaft rad/s: barely turning
        for (double ohms : new double[]{0.3, 0.5}) {
            BatteryModel b = new BatteryModel(13, 0.03);
            b.setExtraOhms(ohms - 0.03);
            assertEquals(ohms, b.totalOhms(), 1e-12);
            double v = b.solve(ms, ps, ws, 0.5);
            // what the old eight undamped fixed-point passes gave: volts off by more than 1 V
            double old = oldFixedPoint(b, ms, ps, ws, 0.5);
            assertTrue(ohms + " ohm: old " + old + " V, now " + v + " V", Math.abs(old - v) > 1);
            assertTrue(ohms + " ohm: " + v + " V", v > 0 && v < 13);
            assertEquals(exact(b, ms, ps, ws, 0.5), v, 1e-6);
            assertEquals("the load it set gives the same volts", v, b.volts(), 1e-6);
            assertEquals(13 - b.totalOhms() * b.loadA(), v, 1e-6);
            // a second solve from the same state gives the same answer (no ringing from pass to pass)
            assertEquals(v, b.solve(ms, ps, ws, 0.5), 1e-9);
        }
        // more resistance, more sag
        BatteryModel lo = new BatteryModel(13, 0.3), hi = new BatteryModel(13, 0.5);
        assertTrue(hi.solve(ms, ps, ws, 0) < lo.solve(ms, ps, ws, 0));
    }

    @Test
    public void aLowResistanceSolveMatchesTheExactAnswerAndAGeneralLoadWorks() {
        MotorModel m = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        BatteryModel b = new BatteryModel(13, 0.03);
        double v = b.solve(new MotorModel[]{m, m}, new double[]{0.6, -0.4}, new double[]{5, -2}, 1);
        assertEquals(exact(b, new MotorModel[]{m, m}, new double[]{0.6, -0.4}, new double[]{5, -2}, 1), v, 1e-9);
        // a nonlinear load (a lamp-like square law) still converges and stays consistent
        BatteryModel.Load lamp = new BatteryModel.Load() {
            @Override
            public double currentA(double volts) {
                return 0.05 * volts * volts;
            }
        };
        BatteryModel tired = new BatteryModel(13, 0.5);
        double lv = tired.solve(lamp, 0);
        assertEquals(13 - 0.5 * 0.05 * lv * lv, lv, 1e-6);
        // a load that throws or gives NaN counts as zero; a huge other load stops at zero volts
        BatteryModel.Load bad = new BatteryModel.Load() {
            @Override
            public double currentA(double volts) {
                return Double.NaN;
            }
        };
        assertEquals(13, new BatteryModel(13, 0.5).solve(bad, 0), 1e-12);
        BatteryModel.Load throwing = new BatteryModel.Load() {
            @Override
            public double currentA(double volts) {
                throw new IllegalStateException("broken load");
            }
        };
        assertEquals(13 - 0.5 * 2, new BatteryModel(13, 0.5).solve(throwing, 2), 1e-12);
        assertEquals(0, new BatteryModel(13, 0.5).solve((BatteryModel.Load) null, 1000), 0);
    }

    @Test
    public void validationGivesPlainReasons() {
        try {
            new BatteryModel(0, 0.03);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("open-circuit voltage"));
        }
        try {
            new BatteryModel().setExtraOhms(-1);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("zero or more"));
        }
    }
}
