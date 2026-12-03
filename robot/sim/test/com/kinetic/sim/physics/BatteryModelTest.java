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
