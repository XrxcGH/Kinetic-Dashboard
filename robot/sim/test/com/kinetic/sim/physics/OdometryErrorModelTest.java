// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulated odometry error model (K12-23): its presets (Off first, the rest labeled as estimates), the localizer
 * math with no error, a pod scale error that shows along the drive, an IMU scale error that shows in turns, error that
 * grows with driving rather than time, slip only on a measured acceleration, snapping to the truth on a placed pose,
 * and its own seeded generator. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class OdometryErrorModelTest {
    static final double DT = 0.02;

    /** A preset with only the given errors (every other value 0, no quantization). */
    static OdometryErrorModel.Preset only(double podScale, double imuScale) {
        return new OdometryErrorModel.Preset("test", "Test", podScale, 0, 0, 0, 0, 0, imuScale, 0, 0, 0);
    }

    /** A smooth drive with turns: the true pose at step k. */
    static double[] curvy(int k) {
        double t = k * DT;
        return new double[]{72 + 40 * Math.sin(t * 0.4), 72 + 30 * Math.sin(t * 0.7 + 1), 1.5 * Math.sin(t * 0.3)};
    }

    static double positionError(OdometryErrorModel m, double[] truth) {
        return Math.hypot(m.x() - truth[0], m.y() - truth[1]);
    }

    @Test
    public void presetsAreOffFirstAndLabeledAsEstimates() {
        assertSame(OdometryErrorModel.OFF, OdometryErrorModel.PRESETS[0]);
        assertTrue(OdometryErrorModel.OFF.isOff());
        assertEquals("off, calibrated, typical, or rough", OdometryErrorModel.ids());
        for (int i = 1; i < OdometryErrorModel.PRESETS.length; i++) {
            OdometryErrorModel.Preset p = OdometryErrorModel.PRESETS[i];
            assertTrue(p.label, p.label.endsWith("(estimate)"));
            assertTrue(p.id, !p.isOff());
        }
        assertSame(OdometryErrorModel.TYPICAL, OdometryErrorModel.preset(" Typical "));
        assertNull(OdometryErrorModel.preset("perfect"));
        assertNull(OdometryErrorModel.preset(null));
        // the presets grow in pod scale error (pinned: 0.1%, 0.5%, 1.5%) and IMU scale error (0.02%, 0.1%, 0.5%)
        assertEquals(0.001, OdometryErrorModel.CALIBRATED.podScale, 0);
        assertEquals(0.005, OdometryErrorModel.TYPICAL.podScale, 0);
        assertEquals(0.015, OdometryErrorModel.ROUGH.podScale, 0);
        assertEquals(0.0002, OdometryErrorModel.CALIBRATED.imuScale, 0);
        assertEquals(0.001, OdometryErrorModel.TYPICAL.imuScale, 0);
        assertEquals(0.005, OdometryErrorModel.ROUGH.imuScale, 0);
        assertEquals(505.3, OdometryErrorModel.POD_COUNTS_PER_IN, 0.05);
    }

    @Test
    public void badPresetValuesAreRefused() {
        try {
            new OdometryErrorModel.Preset("x", "X", -0.01, 0, 0, 0, 0, 0, 0, 0, 0, 0);
            fail("a negative scale error");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("pod scale error"));
        }
        try {
            new OdometryErrorModel.Preset("x", "X", 0, 0, 0, 0, 1.5, 0, 0, 0, 0, 0);
            fail("a slip fraction over 1");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("slip fraction"));
        }
    }

    @Test
    public void withNoErrorTheEstimateIsTheTruth() {
        OdometryErrorModel m = new OdometryErrorModel(only(0, 0), 1);
        double worst = 0, worstH = 0;
        for (int k = 0; k < 3000; k++) {
            double[] p = curvy(k);
            m.step(p[0], p[1], p[2], DT);
            worst = Math.max(worst, positionError(m, p));
            worstH = Math.max(worstH, Math.abs(OdometryErrorModel.wrap(m.heading() - p[2])));
        }
        assertEquals(0, worst, 1e-9);
        assertEquals(0, worstH, 1e-9);
    }

    @Test
    public void aPodScaleErrorShowsAlongTheDrive() {
        OdometryErrorModel m = new OdometryErrorModel(only(0.01, 0), 3);
        double k = m.forwardPodScale();
        assertTrue("drawn " + k, Math.abs(k) > 1e-4);
        // 100 in straight ahead along +x with heading 0: the forward pod reads 100 (1 + k)
        for (int i = 0; i <= 250; i++) m.step(20 + i * 0.4, 50, 0, DT);
        assertEquals(20 + 100 * (1 + k), m.x(), 1e-9);
        assertEquals(50, m.y(), 1e-9);
    }

    @Test
    public void anImuScaleErrorShowsInTurns() {
        OdometryErrorModel m = new OdometryErrorModel(only(0, 0.005), 5);
        double e = m.imuScaleError();
        // three full turns in place, 0.05 rad a step
        double h = 0;
        int steps = (int) Math.round(3 * 2 * Math.PI / 0.05);
        m.step(72, 72, 0, DT);
        for (int i = 1; i <= steps; i++) {
            h = OdometryErrorModel.wrap(i * 0.05);
            m.step(72, 72, h, DT);
        }
        assertEquals(steps * 0.05 * e, OdometryErrorModel.wrap(m.heading() - h), 1e-9);
    }

    @Test
    public void errorGrowsWithDrivingNotTime() {
        OdometryErrorModel still = new OdometryErrorModel(OdometryErrorModel.TYPICAL, 11);
        for (int k = 0; k < 3000; k++) still.step(72, 72, 0.5, DT); // 60 s parked
        double parked = positionError(still, new double[]{72, 72});
        OdometryErrorModel driving = new OdometryErrorModel(OdometryErrorModel.TYPICAL, 11);
        double[] p = null;
        for (int k = 0; k < 3000; k++) {
            p = curvy(k);
            driving.step(p[0], p[1], p[2], DT);
        }
        double driven = positionError(driving, p);
        assertTrue("parked " + parked, parked < 0.05);
        assertTrue("driven " + driven + " vs parked " + parked, driven > 10 * parked && driven > 0.3);
        // a rougher robot drifts further on the same drive and seed
        OdometryErrorModel rough = new OdometryErrorModel(OdometryErrorModel.ROUGH, 11);
        for (int k = 0; k < 3000; k++) {
            p = curvy(k);
            rough.step(p[0], p[1], p[2], DT);
        }
        assertTrue("rough " + positionError(rough, p) + " vs typical " + driven, positionError(rough, p) > driven);
    }

    @Test
    public void aPlacedPoseOrResetSnapsToTheTruth() {
        OdometryErrorModel m = new OdometryErrorModel(OdometryErrorModel.ROUGH, 2);
        for (int k = 0; k < 1500; k++) {
            double[] p = curvy(k);
            m.step(p[0], p[1], p[2], DT);
        }
        assertTrue(positionError(m, curvy(1499)) > 0.1);
        m.step(10, 10, 2.0, DT); // a jump no robot drives in one step
        assertEquals(10, m.x(), 0);
        assertEquals(10, m.y(), 0);
        assertEquals(2.0, m.heading(), 0);
        m.step(10.3, 10, 2.0, DT);
        assertNotEquals(10.3, m.x(), 0); // motion again carries error
        m.reset();
        m.step(10.4, 10.1, 2.01, DT);
        assertEquals(10.4, m.x(), 0);
        assertEquals(10.1, m.y(), 0);
        assertEquals(2.01, m.heading(), 0);
    }

    @Test
    public void slipNeedsAMeasuredAccelerationNotASnap() {
        // only slip: above 100 in/s² the pods miss half of the step
        OdometryErrorModel m = new OdometryErrorModel(
                new OdometryErrorModel.Preset("test", "Test", 0, 0, 0, 100, 0.5, 0, 0, 0, 0, 0), 9);
        m.step(10, 10, 0, DT);
        for (int i = 1; i <= 10; i++) m.step(10 + 0.8 * i, 10, 0, DT); // already at 40 in/s on the first step
        assertEquals(18, m.x(), 1e-9);
        m.step(100, 100, 0, DT); // placed while moving: snaps, and the next step is not a 2000 in/s² start
        for (int i = 1; i <= 10; i++) m.step(100 + 0.8 * i, 100, 0, DT);
        assertEquals(108, m.x(), 1e-9);
        m.step(108 + 1.6, 100, 0, DT); // 40 to 80 in/s in one step: the pods miss half of it
        assertEquals(108.8, m.x(), 1e-9);
    }

    @Test
    public void theSameSeedGivesTheSameEstimateAndAnotherSeedDoesNot() {
        OdometryErrorModel a = new OdometryErrorModel(OdometryErrorModel.TYPICAL, 42);
        OdometryErrorModel b = new OdometryErrorModel(OdometryErrorModel.TYPICAL, 42);
        OdometryErrorModel c = new OdometryErrorModel(OdometryErrorModel.TYPICAL, 43);
        boolean differs = false;
        for (int k = 0; k < 1000; k++) {
            double[] p = curvy(k);
            a.step(p[0], p[1], p[2], DT);
            b.step(p[0], p[1], p[2], DT);
            c.step(p[0], p[1], p[2], DT);
            assertEquals(a.x(), b.x(), 0);
            assertEquals(a.y(), b.y(), 0);
            assertEquals(a.heading(), b.heading(), 0);
            if (a.x() != c.x()) differs = true;
        }
        assertTrue(differs);
        assertEquals(a.summary(), b.summary());
        assertTrue(a.summary(), a.summary().startsWith("Typical (estimate): pod scale "));
    }
}
